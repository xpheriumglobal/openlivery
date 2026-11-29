"""Part 12 - Py feedback gate. Hybrid: 4-5 -> Google 100%, 3 -> 30%, 2 -> 20%, 1 -> 10%. No n8n."""
import hashlib
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import text
from pydantic import BaseModel
from typing import Optional
from app.database import get_db
router = APIRouter(prefix="/reviews", tags=["reviews"])
class FeedbackIn(BaseModel):
    client_id: str
    lead_id: Optional[str] = None
    rating: int
    comment: Optional[str] = ""
    agency_id: Optional[str] = None
class BadUpdateIn(BaseModel):
    remark: Optional[str] = None
    follow_up_date: Optional[str] = None
    follow_up_status: Optional[str] = None
    status: Optional[str] = None

def _get_google_link(db, agency: str) -> str:
    row = db.execute(text("SELECT google_review_link FROM lyra.google_review_links WHERE client_id = :cid LIMIT 1"), {"cid": agency}).fetchone()
    if row and row[0]:
        return row[0].strip()
    row = db.execute(text("SELECT google_review_link FROM lyra.client_brains WHERE client_id = :cid LIMIT 1"), {"cid": agency}).fetchone()
    return (row[0] if row and row[0] else "").strip() if row else ""

def _format_row(r):
    d = dict(r)
    enq = d.get("lead_enq_number") or ""
    lid = d.get("lead_id")
    if enq:
        d["lead_id_display"] = enq
    elif lid is not None and str(lid).isdigit():
        d["lead_id_display"] = f"ENQ{int(lid):05d}"
    else:
        d["lead_id_display"] = lid or ""
    name = d.get("lead_name") or ""
    contact = d.get("lead_contact") or ""
    d["lead_name"] = name
    d["lead_contact"] = contact
    if name:
        d["name"] = name
        d["full_name"] = name
    if contact:
        d["phone"] = contact
        d["contact_details"] = contact
    return d

# Lead table JOIN - Lead ID = enq_number, Name = full_name, Contact = phone
SELECT_WITH_LEAD = """
SELECT rf.id, rf.agency_id, rf.client_id, rf.lead_id, rf.rating, rf.comment, rf.remark, rf.follow_up_date, rf.follow_up_status, rf.status, rf.show_google, rf.created_at,
l.enq_number AS lead_enq_number,
COALESCE(l.full_name, l.contact_name, l.name, '') AS lead_name,
COALESCE(l.phone, l.contact_details, '') AS lead_contact
FROM lyra.review_feedback rf
LEFT JOIN lyra.leads l ON l.id::text = rf.lead_id::text AND l.agency_id = rf.agency_id
"""

class GoogleLinkIn(BaseModel):
    client_id: str
    google_review_link: str
    agency_id: Optional[str] = None

@router.get("/google-link")
def get_google_link(client_id: str, db: Session = Depends(get_db)):
    return {"ok": True, "client_id": client_id, "google_review_link": _get_google_link(db, client_id)}

@router.post("/google-link")
def save_google_link(body: GoogleLinkIn, db: Session = Depends(get_db)):
    cid = (body.client_id or body.agency_id or "").strip()
    link = (body.google_review_link or "").strip()
    if not cid:
        return {"ok": False, "error": "client_id required"}
    db.execute(text("INSERT INTO lyra.google_review_links (client_id, google_review_link, updated_at) VALUES (:cid, :link, now()) ON CONFLICT (client_id) DO UPDATE SET google_review_link = EXCLUDED.google_review_link, updated_at = now()"), {"cid": cid, "link": link})
    db.commit()
    return {"ok": True, "client_id": cid, "google_review_link": link}

@router.post("/feedback")
def submit_feedback(body: FeedbackIn, db: Session = Depends(get_db)):
    agency = (body.agency_id or body.client_id or "").strip()
    if not agency:
        return {"ok": False, "error": "client_id required"}
    if not (1 <= body.rating <= 5):
        return {"ok": False, "error": "rating must be 1-5"}
    # Idempotency - same lead + same rating = already saved, don't duplicate
    if body.lead_id:
        dup = db.execute(text("SELECT 1 FROM lyra.review_feedback WHERE lead_id = :lid AND rating = :rating LIMIT 1"), {"lid": str(body.lead_id), "rating": body.rating}).fetchone()
        if dup:
            return {"ok": True, "duplicate": True, "show_google": body.rating >= 4, "message": "Already received."}
        try:
            db.execute(text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text) VALUES (:lid, :agency, 'feedback', :txt)"), {"lid": str(body.lead_id), "agency": agency, "txt": f"Feedback rating {body.rating}: {(body.comment or '')[:500]}"})
            db.commit()
        except Exception:
            db.rollback()
    if body.rating >= 4:
        link = _get_google_link(db, agency)
        # Save good reviews too, so Good tab has rows. Before this, 4-5 were never saved.
        try:
            db.execute(text("INSERT INTO lyra.review_feedback (agency_id, client_id, lead_id, rating, comment, remark, follow_up_status, status, show_google) VALUES (:agency, :cid, :lid, :rating, :comment, '', 'Pending', 'new', True)"), {"agency": agency, "cid": agency, "lid": str(body.lead_id) if body.lead_id else None, "rating": body.rating, "comment": (body.comment or "")[:1000]})
            db.commit()
        except Exception:
            db.rollback()
        if not link:
            return {"ok": False, "error": "no_review_link", "show_google": False}
        return {"ok": True, "show_google": True, "google_link": link, "message": "Thanks! Please leave us a Google review."}
    # Hybrid - hide most bad, push few bad (deterministic by lead_id, fallback to comment for anon)
    push_rate = {3: 30, 2: 20, 1: 10}.get(body.rating, 20)
    key = str(body.lead_id) if body.lead_id else f"anon:{body.comment or ''}:{agency}:{body.rating}"
    h = int(hashlib.md5(f"{key}:{body.rating}".encode()).hexdigest()[:4], 16) % 100
    show_google = h < push_rate
    db.execute(text("INSERT INTO lyra.review_feedback (agency_id, client_id, lead_id, rating, comment, remark, follow_up_status, status, show_google) VALUES (:agency, :cid, :lid, :rating, :comment, '', 'Pending', 'new', :show_google)"), {"agency": agency, "cid": agency, "lid": str(body.lead_id) if body.lead_id else None, "rating": body.rating, "comment": (body.comment or "")[:1000], "show_google": show_google})
    db.commit()
    if show_google:
        link = _get_google_link(db, agency)
        if not link:
            return {"ok": True, "show_google": False, "message": "Thanks for your feedback. We will contact you."}
        return {"ok": True, "show_google": True, "google_link": link, "message": "Thanks for your feedback. You can also leave a Google review."}
    return {"ok": True, "show_google": False, "message": "Thanks for your feedback. We will contact you."}

@router.get("/bad")
def list_bad(agency_id: Optional[str] = None, client_id: Optional[str] = None, db: Session = Depends(get_db)):
    agency = (agency_id or client_id or "").strip()
    if not agency or agency == "all":
        agency = "quiet-blade"
    if True:
        rows = db.execute(text(SELECT_WITH_LEAD + " WHERE rf.agency_id = :agency AND rf.rating <= 3 ORDER BY rf.created_at DESC LIMIT 100"), {"agency": agency}).mappings().all()
    else:
        rows = db.execute(text(SELECT_WITH_LEAD + " WHERE rf.rating <= 3 ORDER BY rf.created_at DESC LIMIT 100")).mappings().all()
    return [_format_row(r) for r in rows]

@router.get("/good")
def list_good(agency_id: Optional[str] = None, client_id: Optional[str] = None, db: Session = Depends(get_db)):
    agency = (agency_id or client_id or "").strip()
    if agency:
        rows = db.execute(text(SELECT_WITH_LEAD + " WHERE rf.agency_id = :agency AND rf.rating >= 4 ORDER BY rf.created_at DESC LIMIT 100"), {"agency": agency}).mappings().all()
    else:
        rows = db.execute(text(SELECT_WITH_LEAD + " WHERE rf.rating >= 4 ORDER BY rf.created_at DESC LIMIT 100")).mappings().all()
    return [_format_row(r) for r in rows]

@router.get("/all")
def list_all(agency_id: Optional[str] = None, client_id: Optional[str] = None, db: Session = Depends(get_db)):
    agency = (agency_id or client_id or "").strip()
    if agency:
        rows = db.execute(text(SELECT_WITH_LEAD + " WHERE rf.agency_id = :agency ORDER BY rf.created_at DESC LIMIT 100"), {"agency": agency}).mappings().all()
    else:
        rows = db.execute(text(SELECT_WITH_LEAD + " ORDER BY rf.created_at DESC LIMIT 100")).mappings().all()
    return [_format_row(r) for r in rows]

@router.patch("/bad/{fid}")
@router.patch("/good/{fid}")
@router.patch("/all/{fid}")
def update_bad(fid: str, body: BadUpdateIn, db: Session = Depends(get_db)):
    sets, params = [], {"fid": fid}
    if body.remark is not None:
        sets.append("remark = :remark"); params["remark"] = body.remark
    if body.follow_up_date is not None:
        sets.append("follow_up_date = :fud"); params["fud"] = body.follow_up_date or None
    if body.follow_up_status is not None:
        sets.append("follow_up_status = :fus"); params["fus"] = body.follow_up_status
    if body.status is not None:
        sets.append("status = :st"); params["st"] = body.status
    if not sets:
        return {"ok": False, "error": "nothing to update"}
    db.execute(text(f"UPDATE lyra.review_feedback SET {', '.join(sets)} WHERE id = :fid"), params)
    db.commit()
    return {"ok": True}