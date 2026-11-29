from typing import Optional
import csv
import io
import json
import os
import re
import hashlib
import hmac
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, Header, Request, Cookie
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..services.automations import send_welcome, on_stage_change, send_review_request
from ..services.outbound_dispatcher import dispatch_lead_event

router = APIRouter(prefix="/leads", tags=["Leads"])

STAGES = ["New", "Contacted", "Replied", "In Conversation", "Proposal", "Won", "Lost"]
AGENCY = "default"
DEFAULT_CLIENT = "quiet-blade"
SOURCE_OPTIONS = ["WEB", "INSTA", "FB", "WHATSAPP", "MANUAL", "OTHER"]

# 2.6 - Webhook secrets from env, never hardcoded
META_WEBHOOK_SECRET = os.getenv("META_WEBHOOK_SECRET") or os.getenv("WHATSAPP_WEBHOOK_SECRET") or ""
DIFY_WEBHOOK_SECRET = os.getenv("DIFY_WEBHOOK_SECRET") or os.getenv("LYRA_WEBHOOK_SECRET") or ""

# ---------- 2.2 Tenant helpers ----------

def get_optional_user(request: Request):
    # API key requests have no cookie - let tenant logic handle auth
    if request.headers.get("x-lyra-api-key") or request.headers.get("authorization"):
        return {"api_key_auth": True}
    try:
        return get_current_user(request)
    except TypeError:
        try:
            return get_current_user()
        except Exception:
            return None
    except Exception:
        return None

def _tenant_from_key_str(db: Session, token: str) -> str:
    token = (token or "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing API key")
    h = hashlib.sha256(token.encode()).hexdigest()
    row = db.execute(
        text("SELECT client_id, token_hash FROM lyra.gateway_tokens WHERE token_hash = :h AND revoked = false AND (expires_at IS NULL OR expires_at > NOW())"),
        {"h": h},
    ).mappings().first()
    if not row or not hmac.compare_digest(row["token_hash"], h):
        raise HTTPException(status_code=401, detail="Invalid API key")
    db.execute(text("UPDATE lyra.gateway_tokens SET last_used_at = NOW() WHERE token_hash = :h"), {"h": h})
    db.commit()
    return row["client_id"]

def get_tenant_from_api_key(
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> str:
    token = (x_lyra_api_key or "").strip()
    if not token and authorization:
        token = authorization.replace("Bearer ", "").strip()
    return _tenant_from_key_str(db, token)

def _resolve_agency(
    db: Session,
    x_lyra_api_key: str | None = None,
    authorization: str | None = None,
    user: object | None = None,
    require_auth: bool = False,
) -> str:
    # 2.2 - Key wins, never body. No key -> UI cookie -> AGENCY default
    # AUDIT FIX: default False - all UI endpoints (GET, POST, PATCH, DELETE, export/import, saved-views)
    # must work like GET did. Webhooks stay locked via signature / API-key check before this call.
    token = (x_lyra_api_key or "").strip()
    if not token and authorization and authorization.startswith("Bearer "):
        token = authorization.replace("Bearer ", "", 1).strip()
    if token:
        return _tenant_from_key_str(db, token)
    if user is not None: return DEFAULT_CLIENT
    if require_auth:
        raise HTTPException(status_code=401, detail="Missing auth - API key or login required")
    return DEFAULT_CLIENT

# ---------- 2.6 Webhook signature ----------

def _verify_signature(body: bytes, signature: str | None, secret: str) -> bool:
    if not secret or not signature:
        return False
    sig = signature.strip()
    if sig.startswith("sha256="):
        sig = sig[7:]
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig)

# ---------- 2.7 Idempotency via lyra.requests ----------

def _get_idempotency(db: Session, agency: str, key: str):
    if not key:
        return None
    try:
        row = db.execute(
            text("SELECT response_body FROM lyra.lead_idempotency WHERE agency_id = :a AND idempotency_key = :k LIMIT 1"),
            {"a": agency, "k": key},
        ).fetchone()
        if row and row[0]:
            return json.loads(row[0]) if isinstance(row[0], str) else row[0]
    except Exception:
        db.rollback()
    return None

def _save_idempotency(db: Session, agency: str, key: str, payload: dict):
    if not key:
        return
    try:
        db.execute(
            text("INSERT INTO lyra.lead_idempotency (agency_id, idempotency_key, response_body) VALUES (:a, :k, :r) ON CONFLICT (agency_id, idempotency_key) DO NOTHING"),
            {"a": agency, "k": key, "r": json.dumps(payload)},
        )
        db.commit()
    except Exception:
        db.rollback()

ALLOWED_COLUMNS = {
    "contact_name", "name", "full_name",
    "phone", "contact_details", "email", "source",
    "client_id", "agent_id", "conversation_id", "assigned_to",
    "follow_up_date", "follow_up_status",
    "inq_status", "inquiry_date", "problem_snapshot",
    "next_follow_up_date", "estimated_value", "notes", "preferred_slot",
    "stage", "status", "opt_in", "opt_out",
}
DATE_FIELDS = {"inquiry_date", "follow_up_date", "next_follow_up_date"}
_COL_RE = re.compile(r"^[a-z_][a-z0-9_]*$")

def _row_to_dict(r) -> dict:
    d = dict(r._mapping) if hasattr(r, "_mapping") else dict(r)
    for k, v in list(d.items()):
        if isinstance(v, (datetime, date)):
            d[k] = v.isoformat()
        elif isinstance(v, Decimal):
            d[k] = float(v)
    name_val = d.get("name") or d.get("full_name") or d.get("contact_name") or ""
    if name_val:
        d["name"] = name_val
        d["full_name"] = name_val
        d["contact_name"] = name_val
    phone_val = d.get("phone") or d.get("contact_details") or ""
    if phone_val:
        d["phone"] = phone_val
        d["contact_details"] = phone_val
    if d.get("stage") and not d.get("status"):
        d["status"] = d["stage"]
    if d.get("status") and not d.get("stage"):
        d["stage"] = d["status"]
    notes_val = d.get("notes") if d.get("notes") is not None else d.get("remark")
    if notes_val is not None:
        d["notes"] = notes_val
        d["remark"] = notes_val
    inq_val = d.get("inq_status") or d.get("enq_status") or "Open"
    d["inq_status"] = inq_val
    d["enq_status"] = inq_val
    if d.get("source") and isinstance(d.get("source"), str):
        d["source"] = d["source"].upper()
    return d

def _normalize_source(source: Optional[str], conversation_id: Optional[str] = None) -> str:
    _src = (source or "MANUAL").strip().upper()
    if _src in ("", "MANUAL"):
        _cid = (conversation_id or "").lower()
        if "whatsapp" in _cid or "wa-" in _cid:
            _src = "WHATSAPP"
        elif "insta" in _cid:
            _src = "INSTA"
        elif "facebook" in _cid or "fb-" in _cid or "messenger" in _cid:
            _src = "FB"
        elif "web" in _cid or "portal" in _cid or "form" in _cid:
            _src = "WEB"
        else:
            _src = "MANUAL"
    if _src not in SOURCE_OPTIONS:
        _src = "OTHER"
    return _src

def _normalize_phone(raw) -> str:
    if not raw:
        return ""
    s = str(raw).strip()
    s = re.sub(r"[\s\-\(\)\.]", "", s)
    if s.startswith("+91") and len(s) == 13:
        return s
    if s.startswith("91") and len(s) == 12 and s.isdigit():
        return "+" + s
    if s.startswith("0") and len(s) == 11 and s.isdigit():
        return "+91" + s[1:]
    if len(s) == 10 and s.isdigit():
        return "+91" + s
    if s.startswith("+"):
        return s
    return s

def _clean_date(v):
    if v is None:
        return None
    if isinstance(v, (datetime, date)):
        return v.isoformat() if isinstance(v, date) else v.date().isoformat()
    s = str(v).strip()
    return s if s else None

def _sync_patch(data: dict) -> dict:
    if "enq_status" in data:
        if data.get("inq_status") is None:
            data["inq_status"] = data.pop("enq_status")
        else:
            data.pop("enq_status")
    if "remark" in data:
        data["notes"] = data.pop("remark")
    if data.get("stage") in STAGES:
        data["status"] = data["stage"]
    elif data.get("status") in STAGES and "stage" not in data:
        data["stage"] = data["status"]
    name_val = data.get("contact_name") or data.get("full_name") or data.get("name")
    if name_val is not None:
        data["name"] = name_val
        data["full_name"] = name_val
        data["contact_name"] = name_val
    phone_val = data.get("contact_details") if data.get("contact_details") is not None else data.get("phone")
    if phone_val is not None:
        phone_val = _normalize_phone(phone_val)
        data["phone"] = phone_val
        data["contact_details"] = phone_val
    follow_val = data.get("follow_up_date")
    next_val = data.get("next_follow_up_date")
    if next_val is not None and follow_val is None:
        data["follow_up_date"] = next_val
    if follow_val is not None and next_val is None:
        data["next_follow_up_date"] = follow_val
    if data.get("source"):
        data["source"] = _normalize_source(str(data["source"]), data.get("conversation_id"))
    if "estimated_value" in data and data["estimated_value"] is not None and not isinstance(data["estimated_value"], (int, float)):
        try:
            data["estimated_value"] = float(str(data["estimated_value"]).strip() or 0)
        except:
            data["estimated_value"] = 0
    for f in DATE_FIELDS:
        if f in data:
            data[f] = _clean_date(data[f])
    if data.get("client_id") == "default":
        data["client_id"] = DEFAULT_CLIENT
    out = {}
    for k, v in data.items():
        if k not in ALLOWED_COLUMNS:
            continue
        if not _COL_RE.match(k):
            continue
        out[k] = v
    return out

def _apply_filters(q: str, params: dict, stage=None, search=None, overdue=False, enq_status=None, follow_up_status=None, month=None, phone=None):
    if stage:
        q += " AND (stage = :stage OR status = :stage)"
        params["stage"] = stage
    if search:
        q += " AND (COALESCE(contact_name,'') ILIKE :s OR COALESCE(name,'') ILIKE :s OR COALESCE(full_name,'') ILIKE :s OR COALESCE(phone,'') ILIKE :s OR COALESCE(contact_details,'') ILIKE :s OR COALESCE(email,'') ILIKE :s OR COALESCE(problem_snapshot,'') ILIKE :s OR COALESCE(enq_number,'') ILIKE :s)"
        params["s"] = f"%{search}%"
    if phone:
        q += " AND (phone = :phone OR contact_details = :phone)"
        params["phone"] = _normalize_phone(phone)
    if overdue:
        q += " AND follow_up_date < CURRENT_DATE AND COALESCE(stage,'New') NOT IN ('Won','Lost')"
    if enq_status:
        q += " AND inq_status = :enq"
        params["enq"] = enq_status
    if follow_up_status:
        q += " AND follow_up_status = :follow"
        params["follow"] = follow_up_status
    if month:
        q += " AND TO_CHAR(inquiry_date, 'YYYY-MM') = :month"
        params["month"] = month
    return q, params

class LeadCreate(BaseModel):
    contact_name: Optional[str] = None
    name: Optional[str] = None
    full_name: Optional[str] = None
    phone: Optional[str] = ""
    contact_details: Optional[str] = None
    email: Optional[str] = None
    source: Optional[str] = "MANUAL"
    client_id: Optional[str] = DEFAULT_CLIENT
    agent_id: Optional[str] = None
    conversation_id: Optional[str] = None
    assigned_to: Optional[str] = None
    follow_up_date: Optional[str] = None
    follow_up_status: Optional[str] = "Pending"
    inq_status: Optional[str] = "Open"
    enq_status: Optional[str] = None
    inquiry_date: Optional[str] = None
    problem_snapshot: Optional[str] = None
    next_follow_up_date: Optional[str] = None
    estimated_value: Optional[float] = 0
    notes: Optional[str] = None
    remark: Optional[str] = None
    preferred_slot: Optional[str] = None
    stage: Optional[str] = "New"
    opt_in: Optional[bool] = None
    opt_out: Optional[bool] = None

class LeadUpdate(BaseModel):
    contact_name: Optional[str] = None
    name: Optional[str] = None
    full_name: Optional[str] = None
    phone: Optional[str] = None
    contact_details: Optional[str] = None
    email: Optional[str] = None
    source: Optional[str] = None
    client_id: Optional[str] = None
    agent_id: Optional[str] = None
    conversation_id: Optional[str] = None
    assigned_to: Optional[str] = None
    follow_up_date: Optional[str] = None
    follow_up_status: Optional[str] = None
    inq_status: Optional[str] = None
    enq_status: Optional[str] = None
    inquiry_date: Optional[str] = None
    problem_snapshot: Optional[str] = None
    next_follow_up_date: Optional[str] = None
    estimated_value: Optional[float] = None
    notes: Optional[str] = None
    remark: Optional[str] = None
    preferred_slot: Optional[str] = None
    loss_reason: Optional[str] = None
    stage: Optional[str] = None
    status: Optional[str] = None
    opt_in: Optional[bool] = None
    opt_out: Optional[bool] = None

class LeadNote(BaseModel):
    text: str = Field(..., min_length=1)
    created_by: Optional[str] = None

class StageMove(BaseModel):
    stage: str
    created_by: Optional[str] = None

# ---------- Shared upsert - used by POST /leads, /inbound, /webhook ----------

# ---------- Shared upsert - used by POST /leads, /inbound, /webhook ----------

def _upsert_lead(db: Session, agency: str, payload: LeadCreate, via: str = "api"):
    stage = payload.stage or "New"
    if stage not in STAGES:
        raise HTTPException(400, f"stage must be one of {STAGES}")
    full_name = payload.full_name or payload.contact_name or payload.name or ""
    contact_details = _normalize_phone(payload.contact_details or payload.phone or "")
    # P1 universal: phone NOT required if conversation_id present.
    # WhatsApp has phone, web may not.
    if not contact_details and not payload.conversation_id:
        raise HTTPException(400, "phone or conversation_id is required")
    notes = payload.remark if payload.remark is not None else payload.notes
    client_id = agency  # 2.2 - tenant is agency_id, body client_id ignored
    source = _normalize_source(payload.source, payload.conversation_id)
    # Unregistered default: no name = Unregistered
    is_unregistered = not full_name
    if is_unregistered:
        full_name = "Unregistered"
        inq_status = "Unregistered"
    else:
        inq_status = payload.enq_status or payload.inq_status or "Open"
    inquiry_date = _clean_date(payload.inquiry_date) or date.today().isoformat()
    follow_date = _clean_date(payload.follow_up_date)
    next_date = _clean_date(payload.next_follow_up_date) or follow_date
    if next_date and not follow_date:
        follow_date = next_date

    # Dedup: conversation_id first (covers phone-less web), then phone
    existing = None
    if payload.conversation_id:
        existing = db.execute(
            text("SELECT * FROM lyra.leads WHERE agency_id = :agency AND conversation_id = :cid"),
            {"agency": agency, "cid": payload.conversation_id},
        ).fetchone()
    if not existing and contact_details:
        existing = db.execute(
            text("SELECT * FROM lyra.leads WHERE agency_id = :agency AND phone = :phone"),
            {"agency": agency, "phone": contact_details},
        ).fetchone()
    if existing:
        d = _row_to_dict(existing)
        upd = {}
        # Only overwrite name if real name, never overwrite real name with Unregistered
        if full_name and full_name != "Unregistered":
            upd["full_name"] = full_name
            upd["contact_name"] = full_name
            upd["name"] = full_name
        if payload.email:
            upd["email"] = payload.email
        if payload.problem_snapshot:
            upd["problem_snapshot"] = payload.problem_snapshot
        if payload.notes or payload.remark:
            upd["notes"] = notes
        if payload.source:
            upd["source"] = source
        if payload.assigned_to:
            upd["assigned_to"] = payload.assigned_to
        if payload.conversation_id:
            upd["conversation_id"] = payload.conversation_id
        if payload.agent_id:
            upd["agent_id"] = payload.agent_id
        # Was Unregistered, now real name given -> move to Open
        if d.get("inq_status") == "Unregistered" and full_name != "Unregistered":
            upd["inq_status"] = "Open"
        if upd:
            sets = ", ".join(f"{k} = :{k}" for k in upd.keys())
            upd["id"] = d["id"]
            upd["agency"] = agency
            row = db.execute(text(f"UPDATE lyra.leads SET {sets}, updated_at = NOW() WHERE id = :id AND agency_id = :agency RETURNING *"), upd).fetchone()
            db.commit()
            out = _row_to_dict(row)
            out["deduped"] = True
            return out
        out = d
        out["deduped"] = True
        return out

    # Insert new - phone = "" is allowed, unique index excludes '' so no clash
    try:
        row = db.execute(
            text("""
            INSERT INTO lyra.leads
              (agency_id, client_id, agent_id, conversation_id, contact_name, name, full_name,
               phone, contact_details, email, source, stage, status, assigned_to,
               follow_up_date, follow_up_status, inq_status, inquiry_date, problem_snapshot,
               next_follow_up_date, estimated_value, notes, preferred_slot)
            VALUES
              (:agency, :client_id, :agent_id, :conversation_id, :contact_name, :name, :full_name,
               :phone, :contact_details, :email, :source, :stage, :stage, :assigned_to,
               :follow_up_date, :follow_up_status, :inq_status, :inquiry_date, :problem_snapshot,
               :next_follow_up_date, :estimated_value, :notes, :preferred_slot)
            RETURNING *
            """),
            {
                "agency": agency, "client_id": client_id,
                "agent_id": payload.agent_id, "conversation_id": payload.conversation_id,
                "contact_name": full_name, "name": full_name, "full_name": full_name,
                "phone": contact_details, "contact_details": contact_details,
                "email": payload.email, "source": source,
                "stage": stage, "assigned_to": payload.assigned_to,
                "follow_up_date": follow_date,
                "follow_up_status": payload.follow_up_status or "Pending",
                "inq_status": inq_status,
                "inquiry_date": inquiry_date,
                "problem_snapshot": payload.problem_snapshot,
                "next_follow_up_date": next_date,
                "estimated_value": payload.estimated_value or 0,
                "notes": notes, "preferred_slot": payload.preferred_slot,
            },
        ).fetchone()
        new_id = row._mapping["id"]
        row = db.execute(
            text("UPDATE lyra.leads SET enq_number = :enq WHERE id = :id RETURNING *"),
            {"enq": f"ENQ{new_id:05d}", "id": new_id},
        ).fetchone()
        db.execute(
            text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text, created_by) VALUES (:lead_id, :agency, 'system', :t, 'api')"),
            {"lead_id": new_id, "agency": agency, "t": f"Lead created via {via}"},
        )
        db.commit()
        out = _row_to_dict(row)
        out["deduped"] = False
        try:
            send_welcome(db, out)
        except Exception:
            pass
        return out
    except IntegrityError:
        db.rollback()
        existing2 = None
        if payload.conversation_id:
            existing2 = db.execute(
                text("SELECT * FROM lyra.leads WHERE agency_id = :agency AND conversation_id = :cid"),
                {"agency": agency, "cid": payload.conversation_id},
            ).fetchone()
        if not existing2 and contact_details:
            existing2 = db.execute(
                text("SELECT * FROM lyra.leads WHERE agency_id = :agency AND phone = :phone"),
                {"agency": agency, "phone": contact_details},
            ).fetchone()
        if existing2:
            out = _row_to_dict(existing2)
            out["deduped"] = True
            return out
        raise HTTPException(500, "lead create failed")

@router.get("")
def list_leads(
    stage: Optional[str] = None,
    search: Optional[str] = None,
    phone: Optional[str] = None,
    overdue: bool = False,
    enq_status: Optional[str] = None,
    follow_up_status: Optional[str] = None,
    month: Optional[str] = None,
    limit: int = Query(100, le=500),
    offset: int = 0,
    response: Response = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    # 2.2 + 2.3 + 2.4 - GET ?phone= , tenant from key else UI
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    q = "SELECT * FROM lyra.leads WHERE agency_id = :agency"
    params: dict = {"agency": agency, "limit": limit, "offset": offset}
    q, params = _apply_filters(q, params, stage=stage, search=search, overdue=overdue, enq_status=enq_status, follow_up_status=follow_up_status, month=month, phone=phone)
    q += " ORDER BY updated_at DESC LIMIT :limit OFFSET :offset"
    rows = db.execute(text(q), params).fetchall()
    count_q = "SELECT COUNT(*) FROM lyra.leads WHERE agency_id = :agency"
    count_params: dict = {"agency": agency}
    count_q, count_params = _apply_filters(count_q, count_params, stage=stage, search=search, overdue=overdue, enq_status=enq_status, follow_up_status=follow_up_status, month=month, phone=phone)
    total = db.execute(text(count_q), count_params).scalar() or 0
    if response is not None:
        response.headers["X-Total-Count"] = str(total)
    return [_row_to_dict(r) for r in rows]

@router.post("", status_code=201)
def create_lead(
    payload: LeadCreate,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    x_idempotency_key: str | None = Header(default=None, alias="X-Idempotency-Key"),
    _user=Depends(get_optional_user),
):
    # 2.4 - POST /api/leads = upsert by (agency_id, phone)
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    key = idempotency_key or x_idempotency_key or ""
    if key:
        cached = _get_idempotency(db, agency, key)
        if cached:
            return cached
    out = _upsert_lead(db, agency, payload, via="api")
    if key:
        _save_idempotency(db, agency, key, out)
    return out

@router.post("/inbound", status_code=201)
def create_lead_inbound(
    payload: LeadCreate,
    db: Session = Depends(get_db),
    tenant: str = Depends(get_tenant_from_api_key),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    x_idempotency_key: str | None = Header(default=None, alias="X-Idempotency-Key"),
):
    # Same API as POST /leads, kept for backward compat. Tenant from key only.
    key = idempotency_key or x_idempotency_key or ""
    if key:
        cached = _get_idempotency(db, tenant, key)
        if cached:
            return cached
    out = _upsert_lead(db, tenant, payload, via="inbound")
    if key:
        _save_idempotency(db, tenant, key, out)
    return out

@router.post("/webhook", status_code=201)
async def webhook_leads(
    request: Request,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    # 2.6 - Webhook signature check for Meta + Dify
    body = await request.body()
    meta_sig = request.headers.get("X-Hub-Signature-256") or request.headers.get("x-hub-signature-256")
    dify_sig = request.headers.get("X-Dify-Signature") or request.headers.get("X-Lyra-Signature") or request.headers.get("x-dify-signature")
    agency = None
    # If signature present, verify it. If no signature, require API key.
    if meta_sig:
        if not _verify_signature(body, meta_sig, META_WEBHOOK_SECRET):
            raise HTTPException(401, "Invalid Meta webhook signature")
        # Meta payload does not carry tenant - need client from query or header
        agency = request.query_params.get("agency_id") or request.headers.get("X-Client-Id") or request.headers.get("x-client-id")
        if not agency:
            # Fallback to API key if provided
            if x_lyra_api_key or authorization:
                agency = _resolve_agency(db, x_lyra_api_key, authorization, user={"api_key_auth": True})
            else:
                raise HTTPException(400, "agency_id required for Meta webhook")
        # Validate agency exists in gateway_tokens (fail closed)
        chk = db.execute(text("SELECT client_id FROM lyra.gateway_tokens WHERE client_id = :c AND revoked = false LIMIT 1"), {"c": agency}).fetchone()
        if not chk:
            raise HTTPException(401, "Unknown agency for webhook")
    elif dify_sig:
        if not _verify_signature(body, dify_sig, DIFY_WEBHOOK_SECRET):
            raise HTTPException(401, "Invalid Dify webhook signature")
        agency = request.query_params.get("agency_id") or request.headers.get("X-Client-Id")
        if not agency and (x_lyra_api_key or authorization):
            agency = _resolve_agency(db, x_lyra_api_key, authorization, user={"api_key_auth": True})
        if not agency:
            raise HTTPException(400, "agency_id required for Dify webhook")
    else:
        # No signature -> must use API key (fail closed)
        if not (x_lyra_api_key or authorization):
            raise HTTPException(401, "Missing webhook signature or API key")
        agency = _resolve_agency(db, x_lyra_api_key, authorization, user={"api_key_auth": True})

    key = idempotency_key or request.headers.get("X-Idempotency-Key") or ""
    if key:
        cached = _get_idempotency(db, agency, key)
        if cached:
            return cached
    try:
        data = json.loads(body.decode() or "{}")
    except:
        raise HTTPException(400, "Invalid JSON")
    # Dify / Meta payloads vary - normalize to LeadCreate
    # Dify: {phone, full_name, name, email, source, ...} or {inputs: {...}} or {data: {...}}
    inner = data.get("inputs") or data.get("data") or data
    if isinstance(inner, dict) and "entry" in inner:
        inner = inner.get("entry", [{}])[0] if isinstance(inner.get("entry"), list) else inner.get("entry", {})
    payload = LeadCreate(
        phone=inner.get("phone") or inner.get("contact_details") or inner.get("from") or "",
        full_name=inner.get("full_name") or inner.get("name") or inner.get("contact_name") or "",
        email=inner.get("email"),
        source=inner.get("source") or "WEB",
        problem_snapshot=inner.get("problem_snapshot") or inner.get("message") or inner.get("text"),
        conversation_id=inner.get("conversation_id"),
        stage="New",
    )
    out = _upsert_lead(db, agency, payload, via="webhook")
    if key:
        _save_idempotency(db, agency, key, out)
    return out

@router.get("/export/csv")
def export_leads_csv(
    stage: Optional[str] = None,
    search: Optional[str] = None,
    phone: Optional[str] = None,
    enq_status: Optional[str] = None,
    follow_up_status: Optional[str] = None,
    month: Optional[str] = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    q = "SELECT * FROM lyra.leads WHERE agency_id = :agency"
    params: dict = {"agency": agency}
    q, params = _apply_filters(q, params, stage=stage, search=search, enq_status=enq_status, follow_up_status=follow_up_status, month=month, phone=phone)
    q += " ORDER BY updated_at DESC"
    rows = db.execute(text(q), params).fetchall()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Enq Number", "Inquiry Date", "Full Name", "Contact Details", "Email", "Problem Snapshot", "Source", "Stage", "Follow-Up Status", "Follow-Up Date", "Inq Status", "Next Follow-Up Date", "Estimated Value", "Remark"])
    for r in rows:
        d = _row_to_dict(r)
        writer.writerow([
            d.get("enq_number", ""), d.get("inquiry_date", ""), d.get("full_name", ""),
            d.get("contact_details", ""), d.get("email", ""), d.get("problem_snapshot", ""),
            d.get("source", ""), d.get("stage", ""), d.get("follow_up_status", ""),
            d.get("follow_up_date", ""), d.get("inq_status", ""), d.get("next_follow_up_date", ""),
            d.get("estimated_value", ""), d.get("notes", ""),
        ])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=leads.csv"},
    )

@router.post("/import/csv")
def import_leads_csv(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    content = file.file.read().decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(content))
    if reader.fieldnames is None:
        raise HTTPException(400, "empty CSV")
    field_map = { (fn or "").strip().lower(): fn for fn in reader.fieldnames }
    def _get(row: dict, *names: str) -> str:
        for n in names:
            key = field_map.get(n.lower())
            if key and row.get(key):
                return str(row.get(key)).strip()
        return ""
    def _parse_date(s: str):
        s = (s or "").strip()
        if not s:
            return None
        for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d", "%m-%d-%Y"):
            try:
                return datetime.strptime(s, fmt).date().isoformat()
            except:
                continue
        return None
    imported = 0
    updated = 0
    errors = []
    for idx, row in enumerate(reader, start=2):
        try:
            full_name = _get(row, "Full Name", "full_name", "name", "contact_name")
            contact_details = _normalize_phone(_get(row, "Contact Details", "contact_details", "phone", "contact no", "contact"))
            if not full_name and not contact_details:
                continue
            stage = _get(row, "Stage") or "New"
            if stage not in STAGES:
                stage = "New"
            source = _normalize_source(_get(row, "Source") or "MANUAL", None)
            try:
                est = float(_get(row, "Estimated Value", "estimated_value", "amount") or 0)
            except:
                est = 0
            follow_d = _parse_date(_get(row, "Follow-Up Date", "follow_up_date", "Follow-UP Date (Auto Read)", "follow-up date (auto read)"))
            next_d = _parse_date(_get(row, "Next Follow-Up Date", "next_follow_up_date"))
            if next_d and not follow_d:
                follow_d = next_d
            # 8.1.3 Dedup: same normalized phone + agency_id = update, not new row
            existing = db.execute(text("SELECT id FROM lyra.leads WHERE agency_id = :a AND phone = :p"), {"a": agency, "p": contact_details}).fetchone() if contact_details else None
            if existing:
                db.execute(
                    text("""
                    UPDATE lyra.leads SET
                      contact_name = CASE WHEN :full_name != '' THEN :full_name ELSE contact_name END,
                      name = CASE WHEN :full_name != '' THEN :full_name ELSE name END,
                      full_name = CASE WHEN :full_name != '' THEN :full_name ELSE full_name END,
                      email = COALESCE(NULLIF(:email, ''), email),
                      problem_snapshot = COALESCE(NULLIF(:problem_snapshot, ''), problem_snapshot),
                      notes = COALESCE(NULLIF(:notes, ''), notes),
                      follow_up_date = COALESCE(:follow_up_date, follow_up_date),
                      next_follow_up_date = COALESCE(:next_follow_up_date, next_follow_up_date),
                      estimated_value = CASE WHEN :estimated_value != 0 THEN :estimated_value ELSE estimated_value END
                    WHERE id = :id
                    """),
                    {
                        "id": existing._mapping["id"],
                        "full_name": full_name,
                        "email": _get(row, "Email") or "",
                        "problem_snapshot": _get(row, "Problem Snapshot", "problem_snapshot") or "",
                        "notes": _get(row, "Remark", "remark", "notes", "note", "Remark / Note", "remark / note") or "",
                        "follow_up_date": follow_d,
                        "next_follow_up_date": next_d or follow_d,
                        "estimated_value": est,
                    },
                )
                db.commit()
                updated += 1
                continue
            new_row = db.execute(
                text("""
                INSERT INTO lyra.leads
                  (agency_id, client_id, contact_name, name, full_name,
                   phone, contact_details, email, source, stage, status,
                   follow_up_date, follow_up_status, inq_status, inquiry_date, problem_snapshot,
                   next_follow_up_date, estimated_value, notes)
                VALUES
                  (:agency, :client_id, :contact_name, :name, :full_name,
                   :phone, :contact_details, :email, :source, :stage, :stage,
                   :follow_up_date, :follow_up_status, :inq_status, :inquiry_date, :problem_snapshot,
                   :next_follow_up_date, :estimated_value, :notes)
                RETURNING id
                """),
                {
                    "agency": agency, "client_id": agency,
                    "contact_name": full_name, "name": full_name, "full_name": full_name,
                    "phone": contact_details, "contact_details": contact_details,
                    "email": _get(row, "Email") or None,
                    "source": source, "stage": stage,
                    "follow_up_date": follow_d,
                    "follow_up_status": _get(row, "Follow-Up Status", "follow_up_status") or "Pending",
                    "inq_status": _get(row, "Inq Status", "inq_status", "Enq Status") or "Open",
                    "inquiry_date": _parse_date(_get(row, "Inquiry Date", "inquiry_date")) or date.today().isoformat(),
                    "problem_snapshot": _get(row, "Problem Snapshot", "problem_snapshot") or None,
                    "next_follow_up_date": next_d or follow_d,
                    "estimated_value": est,
                    "notes": _get(row, "Remark", "remark", "notes", "note", "Remark / Note", "remark / note") or None,
                },
            ).fetchone()
            new_id = new_row._mapping["id"]
            db.execute(
                text("UPDATE lyra.leads SET enq_number = :enq WHERE id = :id"),
                {"enq": f"ENQ{new_id:05d}", "id": new_id},
            )
            db.commit()
            imported += 1
        except IntegrityError:
            db.rollback()
            continue
        except Exception as e:
            db.rollback()
            errors.append(f"Row {idx}: {str(e)}")
    return {"imported": imported, "updated": updated, "errors": errors}

@router.get("/saved-views")
def list_saved_views(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    # Saved views are per client_id = agency for API, DEFAULT_CLIENT for UI legacy
    client = agency if agency != AGENCY else DEFAULT_CLIENT
    rows = db.execute(text("SELECT id, name, filters FROM lyra.saved_views WHERE client_id = :c ORDER BY id DESC"), {"c": client}).mappings().all()
    out = []
    for r in rows:
        f = r["filters"]
        if isinstance(f, str):
            try:
                f = json.loads(f)
            except:
                f = {}
        out.append({"id": r["id"], "name": r["name"], "filters": f})
    return out

@router.post("/saved-views")
def create_saved_view(
    payload: dict,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    client = agency if agency != AGENCY else DEFAULT_CLIENT
    name = (payload.get("name") or "View").strip() or "View"
    filters = payload.get("filters") or {}
    db.execute(text("DELETE FROM lyra.saved_views WHERE client_id = :c AND name = :n"), {"c": client, "n": name})
    row = db.execute(text("INSERT INTO lyra.saved_views (agency_id, client_id, name, filters) VALUES (:a, :c, :n, :f) RETURNING id"), {"a": agency, "c": client, "n": name, "f": json.dumps(filters)}).fetchone()
    db.commit()
    return {"id": row._mapping["id"], "name": name, "filters": filters}

@router.delete("/saved-views/{name}")
def delete_saved_view(
    name: str,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    client = agency if agency != AGENCY else DEFAULT_CLIENT
    r = db.execute(text("DELETE FROM lyra.saved_views WHERE client_id = :c AND name = :n"), {"c": client, "n": name})
    db.commit()
    if r.rowcount == 0:
        raise HTTPException(404, "view not found")
    return {"ok": True, "deleted": name}

@router.get("/{lead_id}")
def get_lead(
    lead_id: int,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    row = db.execute(
        text("SELECT * FROM lyra.leads WHERE id = :id AND agency_id = :agency"),
        {"id": lead_id, "agency": agency},
    ).fetchone()
    if not row:
        raise HTTPException(404, "lead not found")
    acts = db.execute(
        text("SELECT * FROM lyra.lead_activities WHERE lead_id = :id ORDER BY created_at DESC"),
        {"id": lead_id},
    ).fetchall()
    out = _row_to_dict(row)
    out["activities"] = [dict(a._mapping) for a in acts]
    return out

@router.post("/batch-patch")
def batch_patch_leads(
    payload: dict,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    items = payload.get("items") or []
    updated = 0
    for it in items:
        lid = it.get("id")
        raw_patch = it.get("patch") or {}
        if not lid or not raw_patch:
            continue
        patch = _sync_patch(dict(raw_patch))
        if not patch:
            continue
        sets = ", ".join(f"{k} = :{k}" for k in patch.keys())
        params = dict(patch)
        params["id"] = lid
        params["agency"] = agency
        r = db.execute(text(f"UPDATE lyra.leads SET {sets}, updated_at = NOW() WHERE id = :id AND agency_id = :agency"), params)
        if r.rowcount:
            updated += 1
    db.commit()
    return {"updated": updated}

@router.patch("/{lead_id}")
def update_lead(
    lead_id: int,
    payload: LeadUpdate,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(400, "nothing to update")
    if "stage" in data and data["stage"] not in STAGES:
        raise HTTPException(400, f"stage must be one of {STAGES}")
    data = _sync_patch(data)
    if not data:
        raise HTTPException(400, "nothing to update")
    old = db.execute(
        text("SELECT stage, status FROM lyra.leads WHERE id = :id AND agency_id = :agency"),
        {"id": lead_id, "agency": agency},
    ).fetchone()
    if not old:
        raise HTTPException(404, "lead not found")
    sets = ", ".join(f"{k} = :{k}" for k in data.keys())
    params = dict(data)
    params["id"] = lead_id
    params["agency"] = agency
    row = db.execute(
        text(f"UPDATE lyra.leads SET {sets}, updated_at = NOW() WHERE id = :id AND agency_id = :agency RETURNING *"),
        params,
    ).fetchone()
    if "stage" in data and data["stage"] != (old._mapping.get("stage") or old._mapping.get("status")):
        db.execute(
            text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text, created_by) VALUES (:lead_id, :agency, 'stage_change', :t, 'api')"),
            {"lead_id": lead_id, "agency": agency, "t": f"Stage: {old._mapping.get('stage') or old._mapping.get('status')} -> {data['stage']}"},
        )
    db.commit()
    if "stage" in data:
        try:
            old_stage = old._mapping.get("stage") or old._mapping.get("status")
            on_stage_change(db, lead_id, agency, old_stage, data["stage"])
            if data["stage"] == "Won":
                send_review_request(db, _row_to_dict(row))
        except Exception:
            pass
        # Part 13.1: stage change -> 1 outbound webhook to n8n of correct tenant
        try:
            dispatch_lead_event(db, agency_id=str(agency), client_id=str(agency), event="lead.stage_changed", payload={"lead_id": str(lead_id), "old_stage": old._mapping.get("stage") or old._mapping.get("status"), "new_stage": data["stage"], "stage": data["stage"]})
        except Exception:
            pass
        fresh = db.execute(text("SELECT * FROM lyra.leads WHERE id = :id AND agency_id = :agency"), {"id": lead_id, "agency": agency}).fetchone()
        if fresh is not None:
            row = fresh
    return _row_to_dict(row)

@router.post("/{lead_id}/notes", status_code=201)
def add_note(
    lead_id: int,
    payload: LeadNote,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    exists = db.execute(
        text("SELECT id FROM lyra.leads WHERE id = :id AND agency_id = :agency"),
        {"id": lead_id, "agency": agency},
    ).fetchone()
    if not exists:
        raise HTTPException(404, "lead not found")
    row = db.execute(
        text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text, created_by) VALUES (:lead_id, :agency, 'note', :t, :by) RETURNING *"),
        {"lead_id": lead_id, "agency": agency, "t": payload.text, "by": payload.created_by or "api"},
    ).fetchone()
    db.execute(
        text("UPDATE lyra.leads SET updated_at = NOW() WHERE id = :id"),
        {"id": lead_id},
    )
    db.commit()
    return dict(row._mapping)

@router.post("/{lead_id}/stage")
def move_stage(
    lead_id: int,
    payload: StageMove,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    if payload.stage not in STAGES:
        raise HTTPException(400, f"stage must be one of {STAGES}")
    old = db.execute(
        text("SELECT stage, status FROM lyra.leads WHERE id = :id AND agency_id = :agency"),
        {"id": lead_id, "agency": agency},
    ).fetchone()
    if not old:
        raise HTTPException(404, "lead not found")
    row = db.execute(
        text("UPDATE lyra.leads SET stage = :stage, status = :stage, updated_at = NOW() WHERE id = :id AND agency_id = :agency RETURNING *"),
        {"stage": payload.stage, "id": lead_id, "agency": agency},
    ).fetchone()
    db.execute(
        text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text, created_by) VALUES (:lead_id, :agency, 'stage_change', :t, :by)"),
        {"lead_id": lead_id, "agency": agency,
         "t": f"Stage: {old._mapping.get('stage') or old._mapping.get('status')} -> {payload.stage}",
         "by": payload.created_by or "api"},
    )
    db.commit()
    try:
        old_stage = old._mapping.get("stage") or old._mapping.get("status")
        on_stage_change(db, lead_id, agency, old_stage, payload.stage)
        if payload.stage == "Won":
            send_review_request(db, _row_to_dict(row))
    except Exception:
        pass
    # Part 13.1: stage change -> 1 outbound webhook to n8n of correct tenant
    try:
        dispatch_lead_event(db, agency_id=str(agency), client_id=str(agency), event="lead.stage_changed", payload={"lead_id": str(lead_id), "old_stage": old._mapping.get("stage") or old._mapping.get("status"), "new_stage": payload.stage, "stage": payload.stage})
    except Exception:
        pass
    return _row_to_dict(row)

@router.delete("/{lead_id}")
def delete_lead(
    lead_id: int,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    # Check exists in tenant first - 2.8 fail closed
    exists = db.execute(text("SELECT id FROM lyra.leads WHERE id = :id AND agency_id = :agency"), {"id": lead_id, "agency": agency}).fetchone()
    if not exists:
        raise HTTPException(404, "lead not found")
    db.execute(text("DELETE FROM lyra.lead_activities WHERE lead_id = :id"), {"id": lead_id})
    r = db.execute(
        text("DELETE FROM lyra.leads WHERE id = :id AND agency_id = :agency"),
        {"id": lead_id, "agency": agency},
    )
    db.commit()
    if r.rowcount == 0:
        raise HTTPException(404, "lead not found")
    return {"ok": True, "deleted": lead_id}