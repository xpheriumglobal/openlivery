// create-token.js - usage: node create-token.js quiet-blade
import { Pool } from "pg";
import crypto from "node:crypto";

const clientId = process.argv[2];
if (!clientId) { console.log("Usage: node create-token.js <client_id>"); process.exit(1); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Token format: lyra_live_<32 random chars>
const raw = "lyra_live_" + crypto.randomBytes(24).toString("hex");
const hash = crypto.createHash("sha256").update(raw).digest("hex");
const prefix = raw.slice(0, 15); // lyra_live_ab12 - display only

const res = await pool.query(
  `INSERT INTO lyra.gateway_tokens (client_id, token_hash, token_prefix, label) VALUES ($1,$2,$3,$4) RETURNING id, created_at`,
  [clientId, hash, prefix, "default"]
);

console.log("--- COPY THIS ONCE - WILL NOT SHOW AGAIN ---");
console.log(raw);
console.log("---");
console.log("client:", clientId);
console.log("token_id:", res.rows[0].id);
console.log("prefix:", prefix);
console.log("Stored: HASH ONLY in DB");
await pool.end();