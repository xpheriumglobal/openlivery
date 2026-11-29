# Part 7 - 3 Automations Only
# 7.1 Welcome, 7.2 No-reply 24h, 7.3 Stage -> Task, 7.4 Failure recovery, 7.5 Google Review
# Uses only existing tables: leads, lead_activities, message_sends, failed_messages
# No WhatsApp API call here - caller passes send_fn, or we log + record only.
# This keeps it testable and never silently drops.

import os
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import text

WELCOME_TEMPLATE = "Hi {name}, thanks for reaching out to us. How can we help you today?"
FOLLOWUP_TEMPLATE = "Hi {name}, just checking in - did you still need help with {problem}? Reply here and we will assist."
REVIEW_TEMPLATE = "Hi {name}, glad we could help. If you have a minute, please leave us a Google review: {link} Thanks!"

GOOGLE_REVIEW_LINK = os.getenv("GOOGLE_REVIEW_LINK") or os.getenv("GOOGLE_REVIEW_URL") or ""

def _now():
    return datetime.now(timezone.utc)

def _log_activity(db, lead_id: int, agency: str, type_: str, text_: str):
    try:
        db.execute(
            text("INSERT INTO lyra.lead_activities (lead_id, agency_id, type, text, created_by) VALUES (:lead_id, :agency, :type, :t, 'automation')"),
            {"lead_id": lead_id, "agency": agency, "type": type_, "t": text_},
        )
        db.commit()
    except Exception:
        db.rollback()

def _already_sent(db, lead_id: int, message_type: str) -> bool:
    row = db.execute(
        text("SELECT id FROM lyra.message_sends WHERE lead_id = :lid AND message_type = :mt LIMIT 1"),
        {"lid": lead_id, "mt": message_type},
    ).fetchone()
    return row is not None

def _is_flow_paused(db, agency: str, flow_key: str) -> bool:
    """Flow States gate: Paused flows never send. Fail-open (False) if table/client missing."""
    try:
        row = db.execute(
            text("SELECT id FROM clients WHERE lyra_client_id = :a OR portal_slug = :a LIMIT 1"),
            {"a": agency},
        ).mappings().first()
        if not row:
            return False
        s = db.execute(
            text("SELECT status FROM lyra.flow_states WHERE client_id = :c AND flow_key = :f"),
            {"c": str(row["id"]), "f": flow_key},
        ).scalar()
        return s == "paused"
    except Exception:
        return False

def _record_send(db, lead_id: int, agency: str, whatsapp_number: str, message_type: str):
    db.execute(
        text("INSERT INTO lyra.message_sends (agency_id, whatsapp_number, lead_id, send_date, message_type) VALUES (:agency, :num, :lid, CURRENT_DATE, :mt)"),
        {"agency": agency, "num": whatsapp_number or "", "lid": lead_id, "mt": message_type},
    )
    db.commit()

def _log_failure(db, agency: str, conversation_id: str, message_id: str, message_text: str, error_text: str):
    # 7.4 - Never silently drop. Insert as pending, caller retries once.
    try:
        db.execute(
            text("""
            INSERT INTO lyra.failed_messages (client_id, openlivery_conversation_id, openlivery_message_id, message_text, error_text, retry_count, status)
            VALUES (:client_id, :conv, :mid, :msg, :err, 0, 'pending')
            """),
            {"client_id": agency, "conv": conversation_id or "unknown", "mid": message_id, "msg": message_text or "", "err": (error_text or "")[:500]},
        )
        db.commit()
    except Exception:
        db.rollback()

def _try_send_with_retry(db, agency: str, lead: dict, message_text: str, message_type: str, send_fn):
    """Try send_fn once, on fail log to failed_messages, retry once, if still fail mark needs_review. Returns True if sent/logged."""
    lead_id = lead.get("id")
    conv_id = lead.get("conversation_id") or f"lead-{lead_id}"
    msg_id = f"auto-{message_type}-{lead_id}-{int(_now().timestamp())}"
    whatsapp_number = lead.get("phone") or lead.get("contact_details") or ""

    # If no send_fn, P1 mode = log + record only (no real WhatsApp call). Still counts as sent, never drops.
    if send_fn is None:
        _record_send(db, lead_id, agency, whatsapp_number, message_type)
        _log_activity(db, lead_id, agency, "automation", f"{message_type} queued/logged: {message_text[:120]}")
        return True

    try:
        send_fn(whatsapp_number, message_text)
        _record_send(db, lead_id, agency, whatsapp_number, message_type)
        _log_activity(db, lead_id, agency, "automation", f"{message_type} sent: {message_text[:120]}")
        return True
    except Exception as e:
        _log_failure(db, agency, conv_id, msg_id, message_text, str(e))
        # Retry once
        try:
            send_fn(whatsapp_number, message_text)
            _record_send(db, lead_id, agency, whatsapp_number, message_type)
            _log_activity(db, lead_id, agency, "automation", f"{message_type} sent on retry: {message_text[:120]}")
            # Mark failure as recovered
            try:
                db.execute(text("UPDATE lyra.failed_messages SET status = 'recovered', retry_count = 1 WHERE openlivery_message_id = :mid"), {"mid": msg_id})
                db.commit()
            except Exception:
                db.rollback()
            return True
        except Exception as e2:
            try:
                db.execute(text("UPDATE lyra.failed_messages SET status = 'needs_review', retry_count = 1, error_text = :err WHERE openlivery_message_id = :mid"), {"mid": msg_id, "err": str(e2)[:500]})
                db.commit()
            except Exception:
                db.rollback()
            _log_activity(db, lead_id, agency, "automation", f"{message_type} FAILED, logged to failed_messages: {str(e2)[:120]}")
            return False

def send_welcome(db, lead: dict, send_fn=None) -> dict:
    """7.1 - Welcome on new lead. Once only, skip if opted out."""
    lead_id = lead.get("id")
    agency = lead.get("agency_id") or lead.get("client_id") or "quiet-blade"
    if not lead_id:
        return {"skipped": True, "reason": "no lead_id"}
    if lead.get("opt_out"):
        return {"skipped": True, "reason": "opted_out"}
    if _is_flow_paused(db, agency, "welcome"):
        return {"skipped": True, "reason": "flow_paused"}
    if _already_sent(db, lead_id, "welcome"):
        return {"skipped": True, "reason": "already_sent"}
    name = lead.get("full_name") or lead.get("name") or lead.get("contact_name") or "there"
    if name == "Unregistered":
        name = "there"
    msg = WELCOME_TEMPLATE.format(name=name)
    ok = _try_send_with_retry(db, agency, lead, msg, "welcome", send_fn)
    return {"sent": ok, "message": msg}

def on_stage_change(db, lead_id: int, agency: str, old_stage: str, new_stage: str) -> dict:
    """7.3 - Stage change creates follow-up task with due date."""
    if old_stage == new_stage:
        return {"skipped": True, "reason": "same_stage"}
    if _is_flow_paused(db, agency, "stage_change"):
        return {"skipped": True, "reason": "flow_paused"}
    # Due date map - P1 simple
    days_map = {"Contacted": 1, "Replied": 1, "In Conversation": 2, "Proposal": 2, "Won": 7, "Lost": 0, "New": 2}
    days = days_map.get(new_stage, 2)
    if new_stage == "Lost":
        due = None
    else:
        due = (date.today() + timedelta(days=days)).isoformat()
    try:
        if due:
            db.execute(
                text("UPDATE lyra.leads SET follow_up_date = :due, next_follow_up_date = :due, follow_up_status = 'Pending', updated_at = NOW() WHERE id = :id AND agency_id = :agency"),
                {"due": due, "id": lead_id, "agency": agency},
            )
        db.commit()
    except Exception:
        db.rollback()
    _log_activity(db, lead_id, agency, "task", f"Stage: {old_stage} -> {new_stage}. Follow-up task due {due or 'none'}.")
    return {"created": True, "due": due, "stage": new_stage}

def run_no_reply_followups(db, agency: str, send_fn=None) -> dict:
    """7.2 - No-reply after 24h, only if no reply, only if not opted out, only once."""
    if _is_flow_paused(db, agency, "no_reply"):
        return {"checked": 0, "sent": 0, "skipped": 0, "paused": True}
    cutoff = _now() - timedelta(hours=24)
    rows = db.execute(
        text("""
        SELECT * FROM lyra.leads
        WHERE agency_id = :agency
          AND COALESCE(opt_out, false) = false
          AND stage = 'New'
          AND COALESCE(follow_up_status, 'Pending') = 'Pending'
          AND created_at < :cutoff
        ORDER BY created_at ASC LIMIT 50
        """),
        {"agency": agency, "cutoff": cutoff},
    ).mappings().all()
    sent = 0
    skipped = 0
    for r in rows:
        lead = dict(r)
        lead_id = lead.get("id")
        # Already sent follow-up? Skip - no duplicates
        if _already_sent(db, lead_id, "follow_up"):
            skipped += 1
            continue
        # If lead already replied (stage moved or activity says replied) - skip. Stage=New check above covers most.
        # Also skip if any activity with 'Replied' exists
        has_reply = db.execute(
            text("SELECT 1 FROM lyra.lead_activities WHERE lead_id = :lid AND (text ILIKE '%replied%' OR type = 'reply') LIMIT 1"),
            {"lid": lead_id},
        ).fetchone()
        if has_reply:
            skipped += 1
            continue
        name = lead.get("full_name") or lead.get("name") or "there"
        if name == "Unregistered":
            name = "there"
        problem = lead.get("problem_snapshot") or "your enquiry"
        msg = FOLLOWUP_TEMPLATE.format(name=name, problem=problem)
        ok = _try_send_with_retry(db, agency, lead, msg, "follow_up", send_fn)
        if ok:
            sent += 1
            try:
                db.execute(text("UPDATE lyra.leads SET follow_up_status = 'Sent', updated_at = NOW() WHERE id = :id"), {"id": lead_id})
                db.commit()
            except Exception:
                db.rollback()
        else:
            skipped += 1
    return {"checked": len(rows), "sent": sent, "skipped": skipped}

def send_review_request(db, lead: dict, send_fn=None) -> dict:
    """7.5 - When lead Won, send Google review link once only."""
    lead_id = lead.get("id")
    agency = lead.get("agency_id") or lead.get("client_id") or "quiet-blade"
    if not lead_id:
        return {"skipped": True, "reason": "no lead_id"}
    if lead.get("opt_out"):
        return {"skipped": True, "reason": "opted_out"}
    if _is_flow_paused(db, agency, "review"):
        return {"skipped": True, "reason": "flow_paused"}
    if _already_sent(db, lead_id, "review"):
        return {"skipped": True, "reason": "already_sent"}
    # 12.2 - Per-client link from Lyra Admin (lyra.client_brains.google_review_link). No fake link.
    link = ""
    try:
        row = db.execute(text("SELECT google_review_link FROM lyra.client_brains WHERE client_id = :cid LIMIT 1"), {"cid": agency}).fetchone()
        if row and row[0]:
            link = row[0].strip()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
    if not link:
        link = GOOGLE_REVIEW_LINK.strip() if GOOGLE_REVIEW_LINK else ""
    if not link:
        return {"skipped": True, "reason": "no_review_link"}
    name = lead.get("full_name") or lead.get("name") or "there"
    if name == "Unregistered":
        name = "there"
    msg = REVIEW_TEMPLATE.format(name=name, link=link)
    ok = _try_send_with_retry(db, agency, lead, msg, "review", send_fn)
    return {"sent": ok, "message": msg}

REVIEW_DEFAULTS = {
  "initial_delay_days": 1,
  "reminder_delay_days": 3,
  "max_requests": 2,
  "stop_after_response": True,
  "quiet_hours_start": 21,
  "quiet_hours_end": 9,
}

REVIEW_REMIND_TEMPLATE = "Hi {name}, quick reminder — could you share 1-min feedback on your experience? {link}"

def _get_review_settings(db, agency: str) -> dict:
    out = dict(REVIEW_DEFAULTS)
    try:
        row = db.execute(text("SELECT review_settings FROM lyra.client_brains WHERE client_id = :cid LIMIT 1"), {"cid": agency}).fetchone()
        if row and row[0]:
            out.update(row[0] if isinstance(row[0], dict) else {})
    except Exception:
        try: db.rollback()
        except Exception: pass
    return out

def _in_quiet_hours(s: dict) -> bool:
    h = _now().hour
    start, end = s["quiet_hours_start"], s["quiet_hours_end"]
    if start > end:  # 21 -> 9 crosses midnight
        return h >= start or h < end
    return start <= h < end

def _count_review_sent(db, lead_id) -> int:
    r = db.execute(text("SELECT COUNT(*) FROM lyra.lead_activities WHERE lead_id = :lid AND type IN ('review','review_remind')"), {"lid": lead_id}).fetchone()
    return int(r[0]) if r else 0

def _has_response(db, lead_id) -> bool:
    r = db.execute(text("SELECT 1 FROM lyra.lead_activities WHERE lead_id = :lid AND (type = 'reply' OR text ILIKE '%replied%' OR text ILIKE '%feedback%') LIMIT 1"), {"lid": lead_id}).fetchone()
    return r is not None

def run_review_requests(db, agency: str, send_fn=None) -> dict:
    """12.3 - Initial after 1d, Reminder after +3d, Max 2, Stop after response, Quiet 9PM-9AM."""
    s = _get_review_settings(db, agency)
    if _in_quiet_hours(s):
        return {"checked": 0, "sent": 0, "skipped": 0, "reason": "quiet_hours"}
    if _is_flow_paused(db, agency, "review"):
        return {"checked": 0, "sent": 0, "skipped": 0, "reason": "flow_paused"}
    # Won leads, not opted out
    rows = db.execute(text("SELECT * FROM lyra.leads WHERE agency_id = :agency AND stage = 'Won' AND COALESCE(opt_out, false) = false ORDER BY updated_at ASC LIMIT 50"), {"agency": agency}).mappings().all()
    sent = skipped = 0
    for r in rows:
        lead = dict(r); lead_id = lead.get("id")
        if s["stop_after_response"] and _has_response(db, lead_id):
            skipped += 1; continue
        cnt = _count_review_sent(db, lead_id)
        if cnt >= s["max_requests"]:
            skipped += 1; continue
        # Timing: Won time = updated_at
        won_at = lead.get("updated_at")
        if won_at is None:
            skipped += 1; continue
        if won_at.tzinfo is None:
            from datetime import timezone; won_at = won_at.replace(tzinfo=timezone.utc)
        days_since_won = (_now() - won_at).total_seconds() / 86400
        if cnt == 0 and days_since_won < s["initial_delay_days"]:
            skipped += 1; continue  # not yet 1 day
        if cnt == 1 and days_since_won < (s["initial_delay_days"] + s["reminder_delay_days"]):
            skipped += 1; continue  # not yet 1+3 = 4 days
        # Send
        if cnt == 0:
            out = send_review_request(db, lead, send_fn)
        else:
            # Reminder - same link logic, different template + type
            link_row = db.execute(text("SELECT google_review_link FROM lyra.client_brains WHERE client_id = :cid LIMIT 1"), {"cid": agency}).fetchone()
            link = (link_row[0] if link_row and link_row[0] else "") or GOOGLE_REVIEW_LINK or ""
            if not link:
                skipped += 1; continue
            name = lead.get("full_name") or lead.get("name") or "there"
            if name == "Unregistered": name = "there"
            msg = REVIEW_REMIND_TEMPLATE.format(name=name, link=link)
            ok = _try_send_with_retry(db, agency, lead, msg, "review_remind", send_fn)
            out = {"sent": ok}
        if out.get("sent"): sent += 1
        else: skipped += 1
    return {"checked": len(rows), "sent": sent, "skipped": skipped}