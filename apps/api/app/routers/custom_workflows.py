from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
import httpx
import uuid

from ..database import get_db

router = APIRouter(prefix="/automations", tags=["automations"])

def _ensure_table(db: Session):
    db.execute(text("""
        CREATE TABLE IF NOT EXISTS lyra.custom_workflows (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            client_id TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            webhook_url TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            last_delivery TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """))
    db.commit()

@router.get("")
def list_automations(client_id: str, db: Session = Depends(get_db)):
    _ensure_table(db)
    rows = db.execute(text("""
        SELECT id, client_id, name, webhook_url, status, last_delivery
        FROM lyra.custom_workflows WHERE client_id = :cid ORDER BY created_at ASC
    """), {"cid": client_id}).mappings().all()
    return {"automations": [
        {"id": str(r["id"]), "name": r["name"], "webhook_url": r["webhook_url"],
         "status": r["status"], "last_delivery": r["last_delivery"]} for r in rows
    ]}

@router.post("")
def create_automation(payload: dict, db: Session = Depends(get_db)):
    _ensure_table(db)
    if not payload.get("name") or not payload.get("webhook_url") or not payload.get("client_id"):
        raise HTTPException(400, "name + webhook_url + client_id required")
    new_id = str(uuid.uuid4())
    db.execute(text("""
        INSERT INTO lyra.custom_workflows (id, client_id, name, webhook_url, status)
        VALUES (:id, :cid, :name, :url, :status)
    """), {"id": new_id, "cid": payload["client_id"], "name": payload["name"],
          "url": payload["webhook_url"], "status": payload.get("status", "active")})
    db.commit()
    return {"id": new_id, "name": payload["name"], "webhook_url": payload["webhook_url"],
            "status": payload.get("status", "active"), "last_delivery": None}

@router.patch("/{automation_id}")
def update_automation(automation_id: str, payload: dict, db: Session = Depends(get_db)):
    _ensure_table(db)
    db.execute(text("""
        UPDATE lyra.custom_workflows SET name = :name, webhook_url = :url,
        status = :status, updated_at = now() WHERE id = :id
    """), {"id": automation_id, "name": payload.get("name", ""),
          "url": payload.get("webhook_url", ""), "status": payload.get("status", "active")})
    db.commit()
    return {"id": automation_id, "name": payload.get("name", ""),
            "webhook_url": payload.get("webhook_url", ""), "status": payload.get("status", "active")}

@router.post("/{automation_id}/test")
def test_automation(automation_id: str, db: Session = Depends(get_db)):
    _ensure_table(db)
    row = db.execute(text("""
        SELECT client_id, webhook_url FROM lyra.custom_workflows WHERE id = :id
    """), {"id": automation_id}).mappings().first()
    if not row:
        raise HTTPException(404, "automation not found")
    ok = False
    try:
        r = httpx.post(row["webhook_url"], json={
            "test": True, "client_id": row["client_id"], "event": "test_connection"
        }, timeout=10)
        ok = r.status_code < 400
    except Exception:
        ok = False
    db.execute(text("""
        UPDATE lyra.custom_workflows SET last_delivery = :ld, updated_at = now() WHERE id = :id
    """), {"ld": "Successful" if ok else "Failed", "id": automation_id})
    db.commit()
    return {"ok": ok}