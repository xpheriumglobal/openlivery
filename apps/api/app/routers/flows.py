# Flows: per-client Active / Paused, Needs attention derived from failed_messages.
# Tenant: agency user via get_current_user, Client.agency_id == user.agency_id.
# No row in flow_states = Active (default). Paused is stored. Needs attention
# overrides Active when there are pending / needs_review failures in last 7 days.
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session
from uuid import UUID

from ..database import get_db
from ..deps import get_current_user
from ..models import Client, User

router = APIRouter(prefix="/flows", tags=["Flows"])

FLOWS = [
    {"flow_key": "welcome", "name": "Welcome flow", "trigger": "New lead created", "action": "Send approved welcome template", "description": "Automatically welcome newly captured leads."},
    {"flow_key": "no_reply", "name": "No-reply follow-up", "trigger": "No reply within configured period", "action": "Send approved follow-up template", "description": "Re-engage leads who haven't responded."},
    {"flow_key": "review", "name": "Review request", "trigger": "Lead marked as Won", "action": "Send approved review request", "description": "Request feedback after a successful conversion."},
    {"flow_key": "stage_change", "name": "Stage change", "trigger": "Lead stage changes", "action": "Trigger the configured next step", "description": "Connect pipeline movement with follow-up actions."},
]

def _get_client(db: Session, user: User, client_id: UUID) -> Client:
    client = db.get(Client, client_id)
    if not client or client.agency_id != user.agency_id:
        raise HTTPException(status_code=404, detail="Client not found")
    return client

def _failed_keys(db: Session, client: Client) -> set:
    # Returns set of flow_keys with pending/needs_review failures in last 7 days.
    # Empty set = no attention. Never crashes list_flows if table/column missing.
    # Try client.id (UUID) first, then portal_slug (Lyra id like quiet-blade).
    candidates = [str(client.id)]
    slug = getattr(client, "portal_slug", None)
    if slug and slug != str(client.id):
        candidates.append(slug)
    for cid in candidates:
        try:
            # Per-flow if failed_messages has flow_key
            rows = db.execute(
                text("SELECT flow_key, COUNT(*) AS c FROM lyra.failed_messages WHERE client_id = :c AND status IN ('pending','needs_review') AND created_at > NOW() - INTERVAL '7 days' GROUP BY flow_key"),
                {"c": cid},
            ).mappings().all()
            return {r["flow_key"] for r in rows if r["c"] > 0}
        except Exception:
            db.rollback()
            continue
    # Fallback: global check (no flow_key column / different schema) — mark all if any failure
    for cid in candidates:
        try:
            n = db.execute(
                text("SELECT COUNT(*) FROM lyra.failed_messages WHERE client_id = :c AND status IN ('pending','needs_review') AND created_at > NOW() - INTERVAL '7 days'"),
                {"c": cid},
            ).scalar()
            if n and n > 0:
                return {f["flow_key"] for f in FLOWS}
            return set()
        except Exception:
            db.rollback()
            continue
    return set()

def _flow_statuses(db: Session, client: Client) -> dict:
    rows = db.execute(
        text("SELECT flow_key, status FROM lyra.flow_states WHERE client_id = :c"),
        {"c": str(client.id)},
    ).mappings().all()
    stored = {r["flow_key"]: r["status"] for r in rows}
    needs_keys = _failed_keys(db, client)
    out = {}
    for f in FLOWS:
        s = stored.get(f["flow_key"], "active")
        if s == "paused":
            out[f["flow_key"]] = "paused"
        elif f["flow_key"] in needs_keys:
            out[f["flow_key"]] = "needs_attention"
        else:
            out[f["flow_key"]] = "active"
    return out

@router.get("")
def list_flows(client_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    client = _get_client(db, user, client_id)
    statuses = _flow_statuses(db, client)
    return {
        "client_id": str(client.id),
        "client_name": client.name,
        "flows": [{**f, "status": statuses[f["flow_key"]]} for f in FLOWS],
    }

class FlowPatch(BaseModel):
    status: str  # active | paused

@router.patch("/{client_id}/{flow_key}")
def patch_flow(client_id: UUID, flow_key: str, payload: FlowPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if flow_key not in {f["flow_key"] for f in FLOWS}:
        raise HTTPException(status_code=404, detail="Flow not found")
    if payload.status not in ("active", "paused"):
        raise HTTPException(status_code=422, detail="status must be active or paused")
    client = _get_client(db, user, client_id)
    db.execute(
        text("""
            INSERT INTO lyra.flow_states (client_id, agency_id, flow_key, status, created_at, updated_at)
            VALUES (:c, :a, :f, :s, NOW(), NOW())
            ON CONFLICT (client_id, flow_key) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
        """),
        {"c": str(client.id), "a": str(user.agency_id), "f": flow_key, "s": payload.status},
    )
    db.commit()
    return {"client_id": str(client.id), "flow_key": flow_key, "status": payload.status}