# apps/api/app/routers/broadcast_reports.py
# Delivery Reports ONLY. Reads lyra.broadcasts + lyra.broadcast_recipients.
# No sending, no webhook rewrite, no Step 8 change.
# Counters are DERIVED from recipient rows. Sent/Delivered/Read overlap, never summed.
# MULTITENANCY (Reports only, broadcasts.py untouched):
# - Super Admin = User.role in ("super_admin", "admin") via direct cookie decode.
#   With client_id -> that client only. Without client_id -> agency=None -> sees EVERYTHING.
# - Non-Super Admin + client_id -> 403. Without client_id -> forced to own agency.
# - API-key (gateway token) users are NOT Super Admin -> cannot override client_id.
# NOTE: Do NOT use WHERE (:a IS NULL OR ...) - Postgres psycopg raises
# AmbiguousParameter for NULL param. Use two queries: None = no filter, else filter.
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session
import csv
import io
import uuid

from ..database import get_db
from ..models import User
from ..security import decode_access_token
from .leads import _resolve_agency

router = APIRouter(prefix="/broadcasts/reports", tags=["Broadcast Reports"])

SENT_STATUSES = ("sent", "delivered", "read")
DELIVERED_STATUSES = ("delivered", "read")
PENDING_STATUSES = ("pending", "queued")

def _get_user_from_cookie(request: Request, db):
    if request.headers.get("x-lyra-api-key") or request.headers.get("authorization"):
        return {"api_key_auth": True}
    token = request.cookies.get("access_token")
    if not token:
        return None
    try:
        user_id = decode_access_token(token)
        if not user_id:
            return None
        return db.get(User, uuid.UUID(user_id))
    except Exception:
        return None

def _agency(request: Request, db, client_id, x_lyra_api_key, authorization):
    try:
        u = _get_user_from_cookie(request, db)
    except Exception:
        u = None
    is_super = False
    if u is not None and not isinstance(u, dict):
        is_super = getattr(u, "role", "") in ("super_admin", "admin")
    if is_super:
        if client_id:
            return client_id.strip()
        return None  # Super Admin, no client -> see everything
    if client_id:
        raise HTTPException(status_code=403, detail="client_id not allowed for non-Super Admin")
    return _resolve_agency(db, x_lyra_api_key, authorization, u)

def _derive(total, sent, delivered, read, failed, pending):
    delivery_rate = round(delivered / sent * 100, 2) if sent > 0 else 0.0
    read_rate = round(read / delivered * 100, 2) if delivered > 0 else 0.0
    return {
        "total": total, "sent": sent, "delivered": delivered, "read": read,
        "failed": failed, "pending": pending,
        "delivery_rate": delivery_rate, "read_rate": read_rate,
    }

@router.get("/overview")
def reports_overview(
    request: Request,
    client_id: str | None = None,
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _agency(request, db, client_id, x_lyra_api_key, authorization)
    # Two queries - never pass NULL as :a (Postgres AmbiguousParameter).
    if agency is None:
        row = db.execute(text("""
            SELECT
              COUNT(r.id) AS total,
              COUNT(r.id) FILTER (WHERE r.status IN ('sent','delivered','read')) AS sent,
              COUNT(r.id) FILTER (WHERE r.status IN ('delivered','read')) AS delivered,
              COUNT(r.id) FILTER (WHERE r.status = 'read') AS read,
              COUNT(r.id) FILTER (WHERE r.status = 'failed') AS failed,
              COUNT(r.id) FILTER (WHERE r.status IN ('pending','queued')) AS pending
            FROM lyra.broadcast_recipients r
            JOIN lyra.broadcasts b ON b.id = r.broadcast_id
        """)).mappings().first()
    else:
        row = db.execute(text("""
            SELECT
              COUNT(r.id) AS total,
              COUNT(r.id) FILTER (WHERE r.status IN ('sent','delivered','read')) AS sent,
              COUNT(r.id) FILTER (WHERE r.status IN ('delivered','read')) AS delivered,
              COUNT(r.id) FILTER (WHERE r.status = 'read') AS read,
              COUNT(r.id) FILTER (WHERE r.status = 'failed') AS failed,
              COUNT(r.id) FILTER (WHERE r.status IN ('pending','queued')) AS pending
            FROM lyra.broadcast_recipients r
            JOIN lyra.broadcasts b ON b.id = r.broadcast_id
            WHERE b.agency_id = :a OR b.client_id = :a
        """), {"a": agency}).mappings().first()
    return _derive(int(row["total"] or 0), int(row["sent"] or 0), int(row["delivered"] or 0),
                   int(row["read"] or 0), int(row["failed"] or 0), int(row["pending"] or 0))

@router.get("/history")
def reports_history(
    request: Request,
    client_id: str | None = None,
    search: str = Query("", max_length=100),
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _agency(request, db, client_id, x_lyra_api_key, authorization)
    offset = (page - 1) * limit
    like = f"%{search.strip()}%"
    if agency is None:
        rows = db.execute(text("""
            SELECT b.id, b.template_name, b.template_language, b.status, b.created_at,
              COUNT(r.id) AS total,
              COUNT(r.id) FILTER (WHERE r.status IN ('sent','delivered','read')) AS sent,
              COUNT(r.id) FILTER (WHERE r.status IN ('delivered','read')) AS delivered,
              COUNT(r.id) FILTER (WHERE r.status = 'read') AS read,
              COUNT(r.id) FILTER (WHERE r.status = 'failed') AS failed,
              COUNT(r.id) FILTER (WHERE r.status IN ('pending','queued')) AS pending
            FROM lyra.broadcasts b
            LEFT JOIN lyra.broadcast_recipients r ON r.broadcast_id = b.id
            WHERE (:search = '' OR b.template_name ILIKE :like OR CAST(b.id AS TEXT) ILIKE :like)
            GROUP BY b.id, b.template_name, b.template_language, b.status, b.created_at
            ORDER BY b.created_at DESC
            LIMIT :limit OFFSET :offset
        """), {"search": search.strip(), "like": like, "limit": limit, "offset": offset}).mappings().all()
        total_rows = db.execute(text("""
            SELECT COUNT(*) AS c FROM lyra.broadcasts b
            WHERE (:search = '' OR b.template_name ILIKE :like OR CAST(b.id AS TEXT) ILIKE :like)
        """), {"search": search.strip(), "like": like}).mappings().first()
    else:
        rows = db.execute(text("""
            SELECT b.id, b.template_name, b.template_language, b.status, b.created_at,
              COUNT(r.id) AS total,
              COUNT(r.id) FILTER (WHERE r.status IN ('sent','delivered','read')) AS sent,
              COUNT(r.id) FILTER (WHERE r.status IN ('delivered','read')) AS delivered,
              COUNT(r.id) FILTER (WHERE r.status = 'read') AS read,
              COUNT(r.id) FILTER (WHERE r.status = 'failed') AS failed,
              COUNT(r.id) FILTER (WHERE r.status IN ('pending','queued')) AS pending
            FROM lyra.broadcasts b
            LEFT JOIN lyra.broadcast_recipients r ON r.broadcast_id = b.id
            WHERE (b.agency_id = :a OR b.client_id = :a)
              AND (:search = '' OR b.template_name ILIKE :like OR CAST(b.id AS TEXT) ILIKE :like)
            GROUP BY b.id, b.template_name, b.template_language, b.status, b.created_at
            ORDER BY b.created_at DESC
            LIMIT :limit OFFSET :offset
        """), {"a": agency, "search": search.strip(), "like": like, "limit": limit, "offset": offset}).mappings().all()
        total_rows = db.execute(text("""
            SELECT COUNT(*) AS c FROM lyra.broadcasts b
            WHERE (b.agency_id = :a OR b.client_id = :a)
              AND (:search = '' OR b.template_name ILIKE :like OR CAST(b.id AS TEXT) ILIKE :like)
        """), {"a": agency, "search": search.strip(), "like": like}).mappings().first()
    campaigns = []
    for r in rows:
        c = _derive(int(r["total"] or 0), int(r["sent"] or 0), int(r["delivered"] or 0),
                    int(r["read"] or 0), int(r["failed"] or 0), int(r["pending"] or 0))
        campaigns.append({
            "id": r["id"], "template_name": r["template_name"], "template_language": r["template_language"],
            "status": r["status"], "created_at": str(r["created_at"]) if r["created_at"] else None, **c,
        })
    return {"campaigns": campaigns, "page": page, "limit": limit, "total": int(total_rows["c"] or 0)}

def _check_campaign(db, broadcast_id: int, agency):
    if agency is None:
        row = db.execute(text("""
            SELECT id, template_name, template_language, status, created_at
            FROM lyra.broadcasts WHERE id = :bid
        """), {"bid": broadcast_id}).mappings().first()
    else:
        row = db.execute(text("""
            SELECT id, template_name, template_language, status, created_at
            FROM lyra.broadcasts WHERE id = :bid AND (agency_id = :a OR client_id = :a)
        """), {"bid": broadcast_id, "a": agency}).mappings().first()
    if not row:
        raise HTTPException(status_code=404, detail="Campaign not found")
    return row

@router.get("/{broadcast_id}")
def campaign_report(
    request: Request,
    broadcast_id: int,
    client_id: str | None = None,
    search: str = Query("", max_length=100),
    status: str = Query("", max_length=20),
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _agency(request, db, client_id, x_lyra_api_key, authorization)
    campaign = _check_campaign(db, broadcast_id, agency)
    offset = (page - 1) * limit
    like = f"%{search.strip()}%"
    s = status.strip()
    summary = db.execute(text("""
        SELECT COUNT(*) AS total,
          COUNT(*) FILTER (WHERE status IN ('sent','delivered','read')) AS sent,
          COUNT(*) FILTER (WHERE status IN ('delivered','read')) AS delivered,
          COUNT(*) FILTER (WHERE status = 'read') AS read,
          COUNT(*) FILTER (WHERE status = 'failed') AS failed,
          COUNT(*) FILTER (WHERE status IN ('pending','queued')) AS pending
        FROM lyra.broadcast_recipients
        WHERE broadcast_id = :bid
          AND (:search = '' OR name ILIKE :like OR phone ILIKE :like)
          AND (:status = '' OR status = :status)
    """), {"bid": broadcast_id, "search": search.strip(), "like": like, "status": s}).mappings().first()
    rows = db.execute(text("""
        SELECT id, name, phone, whatsapp_message_id, status, error, sent_at, delivered_at, read_at, failed_at
        FROM lyra.broadcast_recipients
        WHERE broadcast_id = :bid
          AND (:search = '' OR name ILIKE :like OR phone ILIKE :like)
          AND (:status = '' OR status = :status)
        ORDER BY id ASC LIMIT :limit OFFSET :offset
    """), {"bid": broadcast_id, "search": search.strip(), "like": like, "status": s, "limit": limit, "offset": offset}).mappings().all()
    total_rows = db.execute(text("""
        SELECT COUNT(*) AS c FROM lyra.broadcast_recipients
        WHERE broadcast_id = :bid AND (:search = '' OR name ILIKE :like OR phone ILIKE :like)
          AND (:status = '' OR status = :status)
    """), {"bid": broadcast_id, "search": search.strip(), "like": like, "status": s}).mappings().first()
    counts = _derive(int(summary["total"] or 0), int(summary["sent"] or 0), int(summary["delivered"] or 0),
                     int(summary["read"] or 0), int(summary["failed"] or 0), int(summary["pending"] or 0))
    recipients = [{
        "sn": offset + i + 1, "id": r["id"], "name": r["name"], "phone": r["phone"],
        "message_id": r["whatsapp_message_id"], "status": r["status"], "error": r["error"],
        "sent_at": str(r["sent_at"]) if r["sent_at"] else None,
        "delivered_at": str(r["delivered_at"]) if r["delivered_at"] else None,
        "read_at": str(r["read_at"]) if r["read_at"] else None,
        "failed_at": str(r["failed_at"]) if r["failed_at"] else None,
    } for i, r in enumerate(rows)]
    return {
        "campaign": {"id": campaign["id"], "template_name": campaign["template_name"],
                     "template_language": campaign["template_language"], "status": campaign["status"],
                     "created_at": str(campaign["created_at"]) if campaign["created_at"] else None},
        "summary": counts, "recipients": recipients, "page": page, "limit": limit, "total": int(total_rows["c"] or 0),
    }

@router.get("/{broadcast_id}/export")
def campaign_export(
    request: Request,
    broadcast_id: int,
    client_id: str | None = None,
    search: str = Query("", max_length=100),
    status: str = Query("", max_length=20),
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _agency(request, db, client_id, x_lyra_api_key, authorization)
    _check_campaign(db, broadcast_id, agency)
    like = f"%{search.strip()}%"
    s = status.strip()
    rows = db.execute(text("""
        SELECT name, phone, whatsapp_message_id, status, error, sent_at, delivered_at, read_at, failed_at
        FROM lyra.broadcast_recipients
        WHERE broadcast_id = :bid AND (:search = '' OR name ILIKE :like OR phone ILIKE :like)
          AND (:status = '' OR status = :status) ORDER BY id ASC
    """), {"bid": broadcast_id, "search": search.strip(), "like": like, "status": s}).mappings().all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["S.N.", "Name", "Phone", "Message ID", "Status", "Error", "Sent At", "Delivered At", "Read At", "Failed At"])
    for i, r in enumerate(rows, 1):
        w.writerow([i, r["name"] or "", r["phone"] or "", r["whatsapp_message_id"] or "", r["status"] or "",
                    r["error"] or "", r["sent_at"] or "", r["delivered_at"] or "", r["read_at"] or "", r["failed_at"] or ""])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f"attachment; filename=campaign-{broadcast_id}-report.csv"})