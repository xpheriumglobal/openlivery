import hashlib
import hmac
import json
import logging
import os
import httpx
from sqlalchemy import text
from sqlalchemy.orm import Session

log = logging.getLogger("outbound")

def _signature(secret: str, body: str) -> str:
    return hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()

def dispatch_lead_event(db: Session, *, agency_id: str, client_id: str, event: str, payload: dict):
    try:
        # custom_workflows has NO agency_id column — use client_id only
        try:
            row = db.execute(
                text("SELECT webhook_url FROM lyra.custom_workflows WHERE client_id = :c LIMIT 1"),
                {"c": client_id},
            ).first()
        except Exception as e:
            db.rollback()  # CRITICAL: never leave session aborted
            log.warning("Outbound lookup failed: %s", e)
            return
        if not row or not row[0]:
            return
        url = row[0]
        body = json.dumps({"event": event, "agency_id": agency_id, "client_id": client_id, **payload}, default=str)
        secret = os.getenv("OUTBOUND_WEBHOOK_SECRET", "lyra-outbound")
        headers = {"Content-Type": "application/json", "X-Lyra-Signature": _signature(secret, body), "X-Lyra-Event": event}
        for attempt in range(2):
            try:
                r = httpx.post(url, content=body, headers=headers, timeout=10)
                if r.status_code < 400:
                    return
            except Exception as e:
                log.warning("Outbound %s attempt %s error: %s", event, attempt + 1, e)
        log.warning("Outbound %s failed after 2 attempts for client %s", event, client_id)
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        log.warning("Outbound dispatch skipped: %s", e)