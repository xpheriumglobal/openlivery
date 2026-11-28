import re
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Agency, Client, WhatsAppCloudChannel
from ..services.template_webhooks import approved_template
from ..services.whatsapp_templates import send_components, send_template
from .leads import _resolve_agency, get_optional_user

router = APIRouter(prefix="/broadcasts", tags=["Broadcasts"])

def _norm_phone(raw: str | None) -> str | None:
    if not raw:
        return None
    d = re.sub(r"\D", "", str(raw))
    if len(d) == 10:
        return "91" + d
    if len(d) == 11 and d.startswith("0"):
        return "91" + d[1:]
    if len(d) == 12 and d.startswith("91"):
        return d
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

class BroadcastSend(BaseModel):
    template_name: str
    template_language: str = "en_US"
    lead_ids: list[int] | None = None
    limit: int = 20

class AgentChannelSet(BaseModel):
    agent_reply_channel: str

@router.get("")
def list_broadcasts(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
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
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, get_optional_user)
    # 8.4: Campaigns force Cloud API only, never whatsmeow.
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
    # 8.3: Approval check once before loop, no send, no partial send.
    template, access_token = await approved_template(
        db, client, channel, payload.template_name, payload.template_language
    )
    # 8.1: Leads, dedup by normalized phone.
    if payload.lead_ids:
        leads = db.execute(
            text("""
                SELECT id, COALESCE(NULLIF(contact_name,''), NULLIF(name,''), NULLIF(full_name,''), 'Customer') AS name,
                    COALESCE(NULLIF(stage,''), 'New') AS stage, phone
                FROM lyra.leads
                WHERE id = ANY(:ids) AND (agency_id = :a OR client_id = :a)
            """),
            {"ids": payload.lead_ids, "a": agency},
        ).mappings().all()
    else:
        leads = db.execute(
            text("""
                SELECT id, COALESCE(NULLIF(contact_name,''), NULLIF(name,''), NULLIF(full_name,''), 'Customer') AS name,
                    COALESCE(NULLIF(stage,''), 'New') AS stage, phone
                FROM lyra.leads
                WHERE agency_id = :a OR client_id = :a
                ORDER BY created_at DESC LIMIT :lim
            """),
            {"a": agency, "lim": payload.limit},
        ).mappings().all()
    seen: dict[str, dict] = {}
    for l in leads:
        p = _norm_phone(l["phone"])
        if not p or p in seen:
            continue
        seen[p] = {"lead_id": l["id"], "name": l["name"], "stage": l["stage"], "phone": p}
    uniq = list(seen.values())
    if not uniq:
        raise HTTPException(status_code=409, detail="No leads with a valid phone to send to")
    bid = db.execute(
        text("""
            INSERT INTO lyra.broadcasts (agency_id, client_id, template_name, template_language, status, total_count)
            VALUES (:a, :a, :t, :l, 'sending', :total) RETURNING id
        """),
        {"a": agency, "t": payload.template_name, "l": payload.template_language, "total": len(uniq)},
    ).scalar_one()
    db.commit()
    rec_ids: dict[str, int] = {}
    for u in uniq:
        rid = db.execute(
            text("""
                INSERT INTO lyra.broadcast_recipients (broadcast_id, lead_id, phone, name, stage, status)
                VALUES (:bid, :lid, :phone, :name, :stage, 'pending')
                ON CONFLICT (broadcast_id, phone) DO NOTHING RETURNING id
            """),
            {"bid": bid, "lid": u["lead_id"], "phone": u["phone"], "name": u["name"], "stage": u["stage"]},
        ).scalar_one_or_none()
        if rid:
            rec_ids[u["phone"]] = rid
    db.commit()
    sent = failed = 0
    for u in uniq:
        rid = rec_ids.get(u["phone"])
        if not rid:
            continue
        # 8.2: Variables only {{1}}=name, {{2}}=stage.
        components = send_components(template, body_values=[u["name"], u["stage"]])
        try:
            mid = await send_template(
                access_token, channel.phone_number_id, u["phone"],
                name=payload.template_name, language=payload.template_language, components=components,
            )
            db.execute(
                text("UPDATE lyra.broadcast_recipients SET status='sent', whatsapp_message_id=:mid, sent_at=now(), updated_at=now() WHERE id=:rid"),
                {"mid": mid, "rid": rid},
            )
            sent += 1
        except Exception as e:
            db.execute(
                text("UPDATE lyra.broadcast_recipients SET status='failed', error=:err, failed_at=now(), updated_at=now() WHERE id=:rid"),
                {"err": str(e)[:400], "rid": rid},
            )
            failed += 1
        db.commit()
    db.execute(text("UPDATE lyra.broadcasts SET status='completed' WHERE id=:bid"), {"bid": bid})
    db.commit()
    return {"broadcast_id": bid, "total": len(uniq), "sent": sent, "failed": failed, "template": payload.template_name}