"""Part 6 guardrails: opt-out / throttle / no-promise / confusion handoff."""
import re
from datetime import datetime, timezone
from sqlalchemy import select, func
from ..models import Conversation, Message, Contact, now_utc

MAX_OUTBOUND_PER_CONTACT_PER_DAY = 10
MIN_SECONDS_BETWEEN_OUTBOUND = 2
MAX_CONFUSION_BEFORE_HANDOFF = 2

STOP_PHRASES = {
    "stop", "pare", "basta", "unsubscribe", "opt out", "opt-out",
    "no mas mensajes", "no más mensajes", "no quiero mas mensajes",
    "no quiero más mensajes", "cancelar suscripcion", "cancelar suscripción",
    "dame de baja", "stop messages", "no me escribas", "no me escriban",
}
START_PHRASES = {"start", "inicio", "subscribe", "suscribir", "opt in", "opt-in", "quiero recibir mensajes"}

PROMISE_PATTERNS = [
    ("discount", re.compile(r"(descuento|discount)\s*(del?\s+)?\d+\s*%", re.I)),
    ("discount", re.compile(r"te\s+(doy|damos|ofrezco|ofrecemos).*?(descuento|oferta)", re.I)),
    ("price", re.compile(r"(precio|costo|price|cost)\s*(es|is|ser[aá]|will be)\s*\$?\s*\d+", re.I)),
    ("price", re.compile(r"te\s+(aseguro|garantizo|prometo).*?(precio|costo)", re.I)),
    ("delivery", re.compile(r"(entreg(a|amos|aremos)|delivery|deliver|llegar[aá]?)\s+.*?(mañana|tomorrow|el\s+\d+|on\s+\w+day|\d{1,2}/\d{1,2})", re.I)),
    ("delivery", re.compile(r"te\s+(aseguro|garantizo|prometo).*?(entrega|delivery|llega)", re.I)),
]

CONFUSION_PATTERNS = [
    re.compile(r"no\s+estoy\s+seguro", re.I),
    re.compile(r"no\s+(s[eé]|se)\b", re.I),
    re.compile(r"no\s+lo\s+s[eé]", re.I),
    re.compile(r"no\s+entiendo", re.I),
    re.compile(r"no\s+comprendo", re.I),
    re.compile(r"no\s+te\s+entiendo", re.I),
    re.compile(r"i('m|\s+am)\s+not\s+sure", re.I),
    re.compile(r"i\s+don'?t\s+know", re.I),
    re.compile(r"no\s+tengo\s+(esa\s+)?informaci[oó]n", re.I),
    re.compile(r"no\s+puedo\s+confirmar", re.I),
    re.compile(r"not\s+sure", re.I),
]

GUARDRAIL_PROMPT = (
    "GUARDRAILS (obligatorios):\n"
    "- Nunca prometas descuento, precio final ni fecha de entrega. Si no esta en el conocimiento verificado, di que no puedes confirmarlo y pasa con una persona.\n"
    "- Si no estas seguro, dilo una vez. Si vuelves a no estar seguro, usa escalate_to_human.\n"
    "- Si el contacto dijo STOP / PARE / BASTA, no le escribas."
)

def _norm(text: str) -> str:
    t = (text or "").strip().lower()
    t = re.sub(r"[.!?¡¿,;:\n]+", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t

def is_stop_message(text: str) -> bool:
    t = _norm(text)
    if not t:
        return False
    if t in STOP_PHRASES:
        return True
    for phrase in STOP_PHRASES:
        if re.search(r"\b" + re.escape(phrase) + r"\b", t):
            return True
    return False

def is_start_message(text: str) -> bool:
    t = _norm(text)
    if not t:
        return False
    if t in START_PHRASES:
        return True
    for phrase in START_PHRASES:
        if re.search(r"\b" + re.escape(phrase) + r"\b", t):
            return True
    return False

def is_opted_out(contact) -> bool:
    return bool(contact and getattr(contact, "opt_out_at", None) is not None)

def set_opt_out(db, contact):
    contact.opt_out_at = now_utc()
    db.flush()

def clear_opt_out(db, contact):
    contact.opt_out_at = None
    db.flush()

def check_throttle(db, conversation) -> tuple:
    if not conversation.contact_id:
        return True, ""
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    conv_ids = db.scalars(select(Conversation.id).where(Conversation.contact_id == conversation.contact_id)).all()
    if not conv_ids:
        return True, ""
    count = db.scalar(select(func.count(Message.id)).where(
        Message.conversation_id.in_(conv_ids),
        Message.role == "assistant",
        Message.created_at >= today,
    )) or 0
    if count >= MAX_OUTBOUND_PER_CONTACT_PER_DAY:
        return False, f"daily limit: {count}/{MAX_OUTBOUND_PER_CONTACT_PER_DAY} today"
    last = db.scalar(select(Message).where(
        Message.conversation_id.in_(conv_ids), Message.role == "assistant"
    ).order_by(Message.created_at.desc()).limit(1))
    if last and last.created_at:
        delta = (now_utc() - last.created_at).total_seconds()
        if delta < MIN_SECONDS_BETWEEN_OUTBOUND:
            return False, f"too fast: {delta:.1f}s < {MIN_SECONDS_BETWEEN_OUTBOUND}s"
    return True, ""

def contains_promise(text: str) -> tuple:
    for kind, pat in PROMISE_PATTERNS:
        if pat.search(text or ""):
            return True, kind
    return False, ""

def safe_rewrite_for_promise(kind: str) -> str:
    return "No puedo confirmar un descuento, precio final ni fecha de entrega desde aqui. Te paso con una persona del equipo para que te lo confirme. Un momento, por favor."

def is_confused(text: str) -> bool:
    return any(p.search(text or "") for p in CONFUSION_PATTERNS)

def record_confusion(db, conversation) -> int:
    conversation.unsure_count = (getattr(conversation, "unsure_count", 0) or 0) + 1
    db.flush()
    return conversation.unsure_count