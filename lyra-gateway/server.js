// lyra-gateway/server.js - Gateway Core + Dify + Idempotency + Failure Recovery - Step 6
import http from "node:http";
import crypto from "node:crypto";
import { Pool } from "pg";

const PORT = Number(process.env.GATEWAY_PORT || 5001);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const cache = new Map();
const CACHE_TTL_MS = 60_000;
const rate = new Map();

function timingEqual(a, b) {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

async function startListener() {
  const client = await pool.connect();
  client.on("notification", (msg) => {
    if (msg.channel === "lyra_config_changed") { cache.delete(msg.payload); console.log(`[cache] invalidated ${msg.payload}`); }
  });
  await client.query("LISTEN lyra_config_changed");
  console.log("[cache] LISTEN lyra_config_changed");
}

async function getClientConfig(clientId) {
  const hit = cache.get(clientId);
  if (hit && hit.expiresAt > Date.now()) return hit.config;
  const res = await pool.query("SELECT client_id, agent_name, dify_api_key, dify_api_key_encrypted, dify_base_url, status, config_version FROM lyra.client_brains WHERE client_id=$1", [clientId]);
  if (res.rows.length === 0) return null;
  const cfg = res.rows[0];
  cache.set(clientId, { config: cfg, expiresAt: Date.now() + CACHE_TTL_MS });
  return cfg;
}

async function auth(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace("Bearer ", "").trim();
  if (!token) return null;
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const res = await pool.query("SELECT * FROM lyra.gateway_tokens WHERE token_hash=$1 AND revoked=false AND (expires_at IS NULL OR expires_at > NOW())", [hash]);
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (!timingEqual(row.token_hash, hash)) return null;
  const now = Date.now();
  const win = rate.get(hash) || { count: 0, windowStart: now };
  if (now - win.windowStart > 60_000) { win.count = 0; win.windowStart = now; }
  win.count++; rate.set(hash, win);
  if (win.count > (row.rate_limit_per_min || 60)) return { rateLimited: true, token: row };
  pool.query("UPDATE lyra.gateway_tokens SET last_used_at=NOW() WHERE id=$1", [row.id]).catch(() => {});
  return { token: row };
}

function send(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); }
function openAIResponse(model, answer) {
  return {
    id: `chatcmpl-${crypto.randomBytes(8).toString("hex")}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }]
  };
}

// --- Dify Adapter ---
async function getDifyConversationId(clientId, openliveryConvId) {
  const r = await pool.query("SELECT dify_conversation_id FROM lyra.conversations WHERE client_id=$1 AND openlivery_conversation_id=$2", [clientId, openliveryConvId]);
  return r.rows.length ? r.rows[0].dify_conversation_id : "";
}

async function saveDifyConversationId(clientId, openliveryConvId, difyConvId) {
  if (!difyConvId) return;
  await pool.query(
    `INSERT INTO lyra.conversations (client_id, openlivery_conversation_id, dify_conversation_id) VALUES ($1,$2,$3) ON CONFLICT (client_id, openlivery_conversation_id) DO UPDATE SET dify_conversation_id=EXCLUDED.dify_conversation_id, last_message_at=NOW()`,
    [clientId, openliveryConvId, difyConvId]
  );
}

async function callDify(cfg, clientId, openliveryConvId, lastMessage) {
  const difyKey = cfg.dify_api_key;
  const base = (cfg.dify_base_url || "https://api.xpheriumglobal.com").replace(/\/$/, "");
  const convId = await getDifyConversationId(clientId, openliveryConvId);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const resp = await fetch(`${base}/v1/chat-messages`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${difyKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        inputs: { text: lastMessage },
        query: lastMessage,
        response_mode: "blocking",
        conversation_id: convId || "",
        user: `${clientId}:${openliveryConvId}`
      }),
      signal: ctrl.signal
    });
    if (!resp.ok) {
      const txt = await resp.text();
      const err = new Error(`Dify ${resp.status}: ${txt.slice(0, 500)}`);
      err.isDifyError = true; err.status = resp.status;
      throw err;
    }
    const data = await resp.json();
    await saveDifyConversationId(clientId, openliveryConvId, data.conversation_id);
    let ans = data.answer || "";
    ans = ans.replace(/__LYRA_STATE__.*?__END_STATE__/gs, "").replace(/__LYRA_READY__.*?__END_READY__/gs, "").trim();
    return { answer: ans, difyConvId: data.conversation_id };
  } finally { clearTimeout(timer); }
}

// --- Failure Recovery ---
async function recordFailure(clientId, convId, msgId, msgText, errText) {
  await pool.query(
    `INSERT INTO lyra.failed_messages (client_id, openlivery_conversation_id, openlivery_message_id, message_text, error_text, status) VALUES ($1,$2,$3,$4,$5,'pending')`,
    [clientId, convId, msgId, msgText, errText.slice(0, 500)]
  );
  const c = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM lyra.failed_messages WHERE client_id=$1 AND created_at > NOW() - INTERVAL '5 minutes' AND status IN ('pending','retrying')`,
    [clientId]
  );
  const degraded = c.rows[0].cnt >= 3;
  if (degraded) console.log(`[degraded] ${clientId} - ${c.rows[0].cnt} fails in 5 min - human takeover`);
  return degraded;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { status: "ok", service: "lyra-gateway" });
    if (req.method === "GET" && req.url.startsWith("/admin/status")) {
  const authRes = await auth(req);
  if (!authRes) return send(res, 401, { error: "unauthorized" });
  const clientId = authRes.token.client_id;
  const reqStats = await pool.query(
    `SELECT status, COUNT(*)::int AS cnt FROM lyra.requests WHERE client_id=$1 AND created_at > NOW() - INTERVAL '24 hours' GROUP BY status`,
    [clientId]
  );
  const failStats = await pool.query(
    `SELECT COUNT(*)::int AS pending_failed FROM lyra.failed_messages WHERE client_id=$1 AND status IN ('pending','retrying')`,
    [clientId]
  );
  const fail5 = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM lyra.failed_messages WHERE client_id=$1 AND created_at > NOW() - INTERVAL '5 minutes' AND status IN ('pending','retrying')`,
    [clientId]
  );
  return send(res, 200, {
    client_id: clientId,
    degraded: fail5.rows[0].cnt >= 3,
    fails_last_5min: fail5.rows[0].cnt,
    pending_failed_messages: failStats.rows[0].pending_failed,
    requests_24h: reqStats.rows
  });
}
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(res, 404, { error: "not_found" });
    const authRes = await auth(req);
    if (!authRes) return send(res, 401, { error: "unauthorized" });
    if (authRes.rateLimited) return send(res, 429, { error: "rate_limited" });
    let body = ""; for await (const chunk of req) body += chunk;
    const json = JSON.parse(body || "{}");
    const model = json.model || "";
    const clientId = model.startsWith("lyra-") ? model.slice(5) : "";
    if (!clientId) return send(res, 400, { error: "invalid_model" });
    if (authRes.token.client_id !== clientId) return send(res, 403, { error: "tenant_mismatch" });
    const cfg = await getClientConfig(clientId);
    if (!cfg || cfg.status !== "active") return send(res, 403, { error: "client_inactive" });

    const messages = json.messages || [];
    const lastUser = [...messages].reverse().find(m => m.role === "user");
    if (!lastUser) return send(res, 400, { error: "no_user_message" });
    const openliveryConvId = json.user || json.metadata?.conversation_id || json.conversation_id || "default";
    const lastMessage = typeof lastUser.content === "string" ? lastUser.content : JSON.stringify(lastUser.content);

    const headerKey = req.headers["x-idempotency-key"] || req.headers["idempotency-key"];
    const bodyKey = json.idempotency_key || json.metadata?.openlivery_message_id || json.metadata?.message_id || json.id;
    const openliveryMessageId = String(headerKey || bodyKey || crypto.createHash("sha256").update(clientId + "|" + openliveryConvId + "|" + JSON.stringify(messages)).digest("hex").slice(0, 32));

    const claim = await pool.query(
      `INSERT INTO lyra.requests (client_id, openlivery_message_id, openlivery_conversation_id, message_text, status, lease_expires_at) VALUES ($1,$2,$3,$4,'processing', NOW() + INTERVAL '30 seconds') ON CONFLICT (client_id, openlivery_message_id) DO NOTHING RETURNING id`,
      [clientId, openliveryMessageId, openliveryConvId, lastMessage]
    );

    if (claim.rows.length === 0) {
      const existing = await pool.query("SELECT * FROM lyra.requests WHERE client_id=$1 AND openlivery_message_id=$2", [clientId, openliveryMessageId]);
      const row = existing.rows[0];
      if (!row) return send(res, 500, { error: "internal" });
      if (row.status === "completed" && row.response_text) {
        return send(res, 200, openAIResponse(model, row.response_text));
      }
      if (row.status === "ambiguous") {
        return send(res, 503, { error: "ambiguous", retryable: false, message: "Previous call timed out, result unknown. Do not blind retry. Check Dify / requests table." });
      }
      if (row.status === "processing" && row.lease_expires_at && new Date(row.lease_expires_at) > new Date()) {
        return send(res, 409, { error: "in_progress", retry_after_seconds: 5 });
      }
      if (row.status === "failed" || row.status === "pending" || (row.status === "processing" && row.lease_expires_at && new Date(row.lease_expires_at) <= new Date())) {
        const takeover = await pool.query(
          `UPDATE lyra.requests SET status='processing', lease_expires_at=NOW() + INTERVAL '30 seconds', updated_at=NOW() WHERE client_id=$1 AND openlivery_message_id=$2 AND status=$3 RETURNING id`,
          [clientId, openliveryMessageId, row.status]
        );
        if (takeover.rows.length === 0) return send(res, 409, { error: "in_progress", retry_after_seconds: 5 });
      } else {
        return send(res, 409, { error: "in_progress", retry_after_seconds: 5 });
      }
    }

    try {
      const { answer, difyConvId } = await callDify(cfg, clientId, openliveryConvId, lastMessage);
      await pool.query(
        `UPDATE lyra.requests SET status='completed', response_text=$3, dify_conversation_id=$4, lease_expires_at=NULL, updated_at=NOW() WHERE client_id=$1 AND openlivery_message_id=$2`,
        [clientId, openliveryMessageId, answer, difyConvId || null]
      );
      return send(res, 200, openAIResponse(model, answer));
    } catch (e) {
      const isTimeout = e.name === "AbortError" || String(e.message || "").includes("aborted") || String(e.message || "").includes("timeout");
      if (isTimeout) {
        await pool.query(`UPDATE lyra.requests SET status='ambiguous', error_text=$3, updated_at=NOW() WHERE client_id=$1 AND openlivery_message_id=$2`, [clientId, openliveryMessageId, "Dify timeout - result unknown"]);
        await recordFailure(clientId, openliveryConvId, openliveryMessageId, lastMessage, "Dify timeout - result unknown");
        return send(res, 503, { error: "ambiguous", retryable: false, message: "Dify timed out, result unknown. Do not blind retry." });
      }
      await pool.query(`UPDATE lyra.requests SET status='failed', error_text=$3, lease_expires_at=NULL, updated_at=NOW() WHERE client_id=$1 AND openlivery_message_id=$2`, [clientId, openliveryMessageId, String(e.message || e).slice(0, 500)]);
      console.error(e);
      const degraded = await recordFailure(clientId, openliveryConvId, openliveryMessageId, lastMessage, String(e.message || e));
      if (degraded) return send(res, 503, { error: "degraded", human_takeover: true, message: "3 fails in 5 min - route to human" });
      return send(res, 500, { error: "internal", detail: String(e.message || e).slice(0, 200) });
    }
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: "internal" });
  }
});

server.listen(PORT, async () => { console.log(`LYRA Gateway on :${PORT}`); await startListener(); });