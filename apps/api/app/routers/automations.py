# Part 7.2 - No-reply follow-up runner
# Called by cron / n8n / manual test: POST /automations/run-followups
# Uses same DB, same tenant logic as leads.py

from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

from ..database import get_db
from ..routers.leads import _resolve_agency, get_optional_user
from ..services.automations import run_no_reply_followups
from sqlalchemy import text

router = APIRouter(prefix="/automations", tags=["Automations"])

@router.post("/run-followups")
def run_followups(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    # P1: no real WhatsApp send_fn, logs + records only. Plug real send_fn later.
    result = run_no_reply_followups(db, agency, send_fn=None)
    return {"agency": agency, **result}

@router.get("/failed")
def list_failed(
    db: Session = Depends(get_db),
    x_lyra_api_key: str | None = Header(default=None, alias="X-Lyra-Api-Key"),
    authorization: str | None = Header(default=None),
    _user=Depends(get_optional_user),
):
    agency = _resolve_agency(db, x_lyra_api_key, authorization, _user, require_auth=False)
    rows = db.execute(
        text("SELECT * FROM lyra.failed_messages WHERE client_id = :c ORDER BY created_at DESC LIMIT 50"),
        {"c": agency},
    ).mappings().all()
    out = []
    for r in rows:
        d = dict(r)
        # Convert datetime to iso for JSON
        for k, v in list(d.items()):
            if hasattr(v, "isoformat"):
                d[k] = v.isoformat()
        out.append(d)
    return out