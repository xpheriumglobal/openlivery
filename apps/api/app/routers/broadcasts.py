import re

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Agency, Client, WhatsAppCloudChannel
from ..services.template_webhooks import approved_template
from ..services.whatsapp_templates import list_templates, send_components, send_template, template_credentials
from .leads import _resolve_agency, get_optional_user

router = APIRouter(prefix="/broadcasts", tags=["Broadcasts"])

def _norm_phone(raw: str | None) -> str | None:
    if not raw:
        return None
    d = re.sub(r"\D", "", str(raw))
    if d.startswith("00"):
        d = d[2:]
    if d.startswith("0"):
        d = d[1:]
    if len(d) == 10:
        d = "91" + d
    if len(d) < 8 or len(d) > 15 or d.startswith("0"):
        return None
    return d or None

def _find_client(db: Session, agency: str):
    client = db.scalar(select(Client).where(or_(Client.portal_slug == agency, Client.name == agency)))
    if client:
        return client
    ag = db.scalar(select(Agency).where(Agency.slug == agency))
    if ag:
        client = db.scalar(select(Client).where(Client.agency_id == ag.id).order_by(Client.created_at))
        if client:
            return client
    client = db.scalar(select(Client).where(Client.portal_slug.ilike(f"%{agency}%")).order_by(Client.created_at.desc()))
    return client

class DirectRecipient(BaseModel):
    phone: str
    name: str | None = None

class BroadcastSend(BaseModel):
    template_name: str
    template_language: str = "en_US"
    lead_ids: list[int] | None = None
    recipients: list[DirectRecipient] | None = None
    idempotency_key: str | None = None
    client_id: str | None = None
    limit: int = 20

class AgentChannelSet(BaseModel):
    agent_reply_channel: str

def _new_db():
    gen = get_db()
    db = next(gen)
    return db, gen

def _close_db(gen):
    try:
        next(gen)
    except StopIteration:
        pass
    except Exception:
        pass

async def _run_broadcast_send(broadcast_id: int, agency: str, template_name: str, template_language: str):
    db, gen = _new_db()
    try:
        client = _find_client(db, agency)
        if not client:
            return
        channel = db.scalar(
            select(WhatsAppCloudChannel).where(
                WhatsAppCloudChannel.client_id == client.id,
                WhatsAppCloudChannel.is_enabled.is_(True),
            )
        )
        if not channel or not channel.phone_number_id:
            db.execute(text("UPDATE lyra.broadcasts SET status='failed' WHERE id=:bid"), {"bid": broadcast_id})
            db.commit()
            return
        template, access_token = await approved_template(db, client, channel, template_name, template_language)
        rows = db.execute(
            text("SELECT id, phone, name, stage FROM lyra.broadcast_recipients WHERE broadcast_id=:bid AND status='pending' ORDER BY id"),
            {"bid": broadcast_id},
        ).mappings().all()
        for r in rows:
            # Part 5: Map template variables from lead fields by name/position, not hard-coded 2.
            # template["parameters"] = e.g. ["1","2"] or ["name","order_id"]
            param_names = template.get("parameters") or []
            field_map = {
                "1": r["name"] or "Customer",
                "name": r["name"] or "Customer",
                "customer_name": r["name"] or "Customer",
                "full_name": r["name"] or "Customer",
                "2": r["stage"] or "New",
                "stage": r["stage"] or "New",
                "status": r["stage"] or "New",
                "3": r["phone"],
                "phone": r["phone"],
            }
            body_values: list[str] = []
            for idx, pname in enumerate(param_names):
                v = field_map.get(pname)
                if v is None:
                    fallbacks = [r["name"] or "Customer", r["stage"] or "New", r["phone"]]
                    v = fallbacks[idx] if idx < 3 else "—"
                body_values.append(str(v or "—"))
            header_val = (r["name"] or "Customer") if (template.get("header") or {}).get("parameters") else ""
            components = send_components(template, body_values=body_values, header_value=header_val)
            try:
                mid = await send_template(
                    access_token, channel.phone_number_id, r["phone"],
                    name=template_name, language=template_language, components=components,
                )
                db.execute(
                    text("UPDATE lyra.broadcast_recipients SET status='sent', whatsapp_message_id=:mid, sent_at=now(), updated_at=now() WHERE id=:rid"),
                    {"mid": mid, "rid": r["id"]},
                )
            except Exception as e:
                db.execute(
                    text("UPDATE lyra.broadcast_recipients SET status='failed', error=:err, failed_at=now(), updated_at=now() WHERE id=:rid"),
                    {"err": str(e)[:400], "rid": r["id"]},
                )
            db.commit()
        db.execute(text("UPDATE lyra.broadcasts SET status='completed' WHERE id=:bid"), {"bid": broadcast_id})
        db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        try:
            db.execute(text("UPDATE lyra.broadcasts SET status='failed' WHERE id=:bid"), {"bid": broadcast_id})
            db.commit()
        except Exception:
            pass
    finally:
        _close_db(gen)

@router.get("")
def list_broadcasts(
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    if client_id:
        agency = client_id
    rows = db.execute(
        text("""
            SELECT b.id, b.template_name, b.template_language, b.status, b.total_count, b.created_at,
                COALESCE(SUM(CASE WHEN r.status='sent' THEN 1 ELSE 0 END), 0) AS sent_count,
                COALESCE(SUM(CASE WHEN r.status='delivered' THEN 1 ELSE 0 END), 0) AS delivered_count,
                COALESCE(SUM(CASE WHEN r.status='read' THEN 1 ELSE 0 END), 0) AS read_count,
                COALESCE(SUM(CASE WHEN r.status='failed' THEN 1 ELSE 0 END), 0) AS failed_count,
                COALESCE(COUNT(r.id), 0) AS recipient_count
            FROM lyra.broadcasts b
            LEFT JOIN lyra.broadcast_recipients r ON r.broadcast_id = b.id
            WHERE b.agency_id = :a OR b.client_id = :a
            GROUP BY b.id
            ORDER BY b.created_at DESC
            LIMIT 50
        """),
        {"a": agency},
    ).mappings().all()
    return {"broadcasts": [dict(r) for r in rows]}

@router.get("/suppression")
def list_suppression(
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    if client_id:
        agency = client_id
    rows = db.execute(
        text("SELECT id, agency_id, client_id, phone, reason, source, opted_out_at FROM lyra.suppression_list WHERE agency_id = :a ORDER BY opted_out_at DESC LIMIT 500"),
        {"a": agency},
    ).mappings().all()
    return {"suppression": [dict(r) for r in rows]}

class SuppressionAdd(BaseModel):
    phone: str
    reason: str | None = None

@router.post("/suppression")
def add_suppression(
    payload: SuppressionAdd,
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    try:
        u = get_optional_user(db, x_lyra_api_key, authorization) if callable(get_optional_user) else None
        is_super = bool(u and (getattr(u, "is_super_admin", False) or getattr(u, "role", "") in ("super_admin", "admin")))
    except Exception:
        is_super = False
    if is_super and not client_id:
        raise HTTPException(status_code=400, detail="client_id required for Super Admin")
    if client_id:
        agency = client_id
    p = _norm_phone(payload.phone)
    digits = "".join(ch for ch in (p or "") if ch.isdigit())
    if not p or not (10 <= len(digits) <= 15):
        raise HTTPException(status_code=422, detail="Invalid phone — 10 to 15 digits")
    existing = db.execute(
        text("SELECT id FROM lyra.suppression_list WHERE agency_id = :a AND phone = :p LIMIT 1"),
        {"a": agency, "p": p},
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="Already in DND")
    db.execute(
        text("INSERT INTO lyra.suppression_list (agency_id, client_id, phone, reason, source, opted_out_at) VALUES (:a, :a, :p, :r, 'manual', now())"),
        {"a": agency, "p": p, "r": (payload.reason or "Manual DND").strip() or "Manual DND"},
    )
    db.commit()
    return {"ok": True, "phone": p, "already": False}

@router.delete("/suppression/{suppression_id}")
def remove_suppression(
    suppression_id: int,
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    # Removing from DND does NOT grant consent. Only clear opt_out, never set opt_in = true.
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    try:
        u = get_optional_user(db, x_lyra_api_key, authorization) if callable(get_optional_user) else None
        is_super = bool(u and (getattr(u, "is_super_admin", False) or getattr(u, "role", "") in ("super_admin", "admin")))
    except Exception:
        is_super = False
    if is_super and not client_id:
        raise HTTPException(status_code=400, detail="client_id required for Super Admin")
    if client_id:
        agency = client_id
    row = db.execute(
        text("SELECT phone FROM lyra.suppression_list WHERE id = :id AND agency_id = :a"),
        {"id": suppression_id, "a": agency},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=404, detail="Suppression not found")
    db.execute(text("DELETE FROM lyra.suppression_list WHERE id = :id AND agency_id = :a"), {"id": suppression_id, "a": agency})
    db.commit()
    return {"ok": True}

@router.get("/clients")
def list_broadcast_clients(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    rows = db.execute(
        text("SELECT id::text AS client_id, name, portal_slug FROM public.clients ORDER BY created_at DESC")
    ).mappings().all()
    return {"clients": [dict(r) for r in rows]}

@router.get("/templates")
async def list_broadcast_templates(
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    if client_id:
        agency = client_id
    client = _find_client(db, agency)
    if not client:
        raise HTTPException(status_code=409, detail=f"No client found for {agency}")
    channel = db.scalar(
        select(WhatsAppCloudChannel).where(
            WhatsAppCloudChannel.client_id == client.id,
            WhatsAppCloudChannel.is_enabled.is_(True),
        )
    )
    if not channel or not channel.phone_number_id:
        raise HTTPException(status_code=409, detail=f"No enabled WhatsApp Cloud channel for {agency}")
    token, waba_id = template_credentials(db, client, channel)
    templates = await list_templates(token, waba_id)
    return {"templates": templates}

@router.get("/agent-channel")
def get_agent_channel(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    client = _find_client(db, agency)
    if not client:
        raise HTTPException(status_code=409, detail=f"No client found for {agency}")
    return {"agent_reply_channel": client.agent_reply_channel or "cloud"}

@router.post("/agent-channel")
def set_agent_channel(
    payload: AgentChannelSet,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    if payload.agent_reply_channel not in ("cloud", "whatsmeow"):
        raise HTTPException(status_code=422, detail="agent_reply_channel must be 'cloud' or 'whatsmeow'")
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    client = _find_client(db, agency)
    if not client:
        raise HTTPException(status_code=409, detail=f"No client found for {agency}")
    client.agent_reply_channel = payload.agent_reply_channel
    db.commit()
    return {"agent_reply_channel": client.agent_reply_channel}

@router.post("/send")
async def send_broadcast(
    payload: BroadcastSend,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    if payload.client_id:
        agency = payload.client_id
    client = _find_client(db, agency)
    if not client:
        raise HTTPException(status_code=409, detail=f"No client found for {agency}")
    channel = db.scalar(
        select(WhatsAppCloudChannel).where(
            WhatsAppCloudChannel.client_id == client.id,
            WhatsAppCloudChannel.is_enabled.is_(True),
        )
    )
    if not channel or not channel.phone_number_id:
        raise HTTPException(status_code=409, detail=f"No enabled WhatsApp Cloud channel for {agency}")
    template, access_token = await approved_template(
        db, client, channel, payload.template_name, payload.template_language
    )
    if payload.idempotency_key:
        try:
            existing = db.execute(
                text("SELECT id, status, total_count FROM lyra.broadcasts WHERE idempotency_key=:k AND agency_id=:a"),
                {"k": payload.idempotency_key, "a": agency},
            ).mappings().first()
            if existing:
                counts = db.execute(
                    text("SELECT COALESCE(SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END),0) AS sent, COALESCE(SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END),0) AS failed FROM lyra.broadcast_recipients WHERE broadcast_id=:bid"),
                    {"bid": existing["id"]},
                ).mappings().first()
                return {
                    "broadcast_id": existing["id"],
                    "total": existing["total_count"] or 0,
                    "queued": 0,
                    "sent": int(counts["sent"] or 0) if counts else 0,
                    "failed": int(counts["failed"] or 0) if counts else 0,
                    "status": existing["status"] or "queued",
                    "template": payload.template_name,
                }
        except Exception:
            db.rollback()
    seen: dict[str, dict] = {}
    if payload.lead_ids:
        leads = db.execute(
            text("""
                SELECT id, COALESCE(NULLIF(contact_name,''), NULLIF(name,''), NULLIF(full_name,''), 'Customer') AS name,
                    COALESCE(NULLIF(stage,''), 'New') AS stage, phone
                FROM lyra.leads
                WHERE id = ANY(:ids) AND (agency_id = :a OR client_id = :a)
                    AND COALESCE(opt_out, false) = false AND COALESCE(opt_in, true) = true
            """),
            {"ids": payload.lead_ids, "a": agency},
        ).mappings().all()
        for l in leads:
            p = _norm_phone(l["phone"])
            if not p or p in seen:
                continue
            seen[p] = {"lead_id": l["id"], "name": l["name"], "stage": l["stage"], "phone": p}
    elif payload.recipients:
        pass
    else:
        leads = db.execute(
            text("""
                SELECT id, COALESCE(NULLIF(contact_name,''), NULLIF(name,''), NULLIF(full_name,''), 'Customer') AS name,
                    COALESCE(NULLIF(stage,''), 'New') AS stage, phone
                FROM lyra.leads
                WHERE (agency_id = :a OR client_id = :a)
                    AND COALESCE(opt_out, false) = false AND COALESCE(opt_in, true) = true
                ORDER BY created_at DESC LIMIT :lim
            """),
            {"a": agency, "lim": payload.limit},
        ).mappings().all()
        for l in leads:
            p = _norm_phone(l["phone"])
            if not p or p in seen:
                continue
            seen[p] = {"lead_id": l["id"], "name": l["name"], "stage": l["stage"], "phone": p}
    opted_out_phones: set[str] = set()
    if payload.recipients:
        opt_rows = db.execute(
            text("SELECT phone FROM lyra.leads WHERE (agency_id = :a OR client_id = :a) AND (COALESCE(opt_out, false) = true OR COALESCE(opt_in, true) = false)"),
            {"a": agency},
        ).mappings().all()
        for o in opt_rows:
            op = _norm_phone(o["phone"])
            if op:
                opted_out_phones.add(op)
    if payload.recipients:
        for r in payload.recipients:
            p = _norm_phone(r.phone)
            if not p or p in seen or p in opted_out_phones:
                continue
            seen[p] = {"lead_id": None, "name": (r.name or "Customer").strip() or "Customer", "stage": "New", "phone": p}
    uniq = list(seen.values())
    if not uniq:
        raise HTTPException(status_code=409, detail="No leads with a valid phone to send to")
    try:
        bid = db.execute(
            text("""
                INSERT INTO lyra.broadcasts (agency_id, client_id, template_name, template_language, status, total_count, idempotency_key)
                VALUES (:a, :a, :t, :l, 'queued', :total, :ikey) RETURNING id
            """),
            {"a": agency, "t": payload.template_name, "l": payload.template_language, "total": len(uniq), "ikey": payload.idempotency_key},
        ).scalar_one()
    except Exception:
        db.rollback()
        bid = db.execute(
            text("""
                INSERT INTO lyra.broadcasts (agency_id, client_id, template_name, template_language, status, total_count)
                VALUES (:a, :a, :t, :l, 'queued', :total) RETURNING id
            """),
            {"a": agency, "t": payload.template_name, "l": payload.template_language, "total": len(uniq)},
        ).scalar_one()
    db.commit()
    for u in uniq:
        db.execute(
            text("""
                INSERT INTO lyra.broadcast_recipients (broadcast_id, lead_id, phone, name, stage, status)
                VALUES (:bid, :lid, :phone, :name, :stage, 'pending')
                ON CONFLICT (broadcast_id, phone) DO NOTHING
            """),
            {"bid": bid, "lid": u["lead_id"], "phone": u["phone"], "name": u["name"], "stage": u["stage"]},
        )
    db.commit()
    background_tasks.add_task(_run_broadcast_send, bid, agency, payload.template_name, payload.template_language)
    return {"broadcast_id": bid, "total": len(uniq), "queued": len(uniq), "sent": 0, "failed": 0, "status": "queued", "template": payload.template_name}