import { NextResponse } from "next/server";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

type DbRow = {
  client_id: string;
  agent_name: string;
  dify_api_key: string;
  dify_base_url: string;
  status: string;
};

export async function GET() {
  const res = await pool.query("SELECT client_id, agent_name, dify_api_key, dify_base_url, status FROM lyra.client_brains ORDER BY client_id");
  const clients = (res.rows as DbRow[]).map((r) => ({
    client_id: r.client_id,
    agent_name: r.agent_name,
    // short for display only: app-Kf5****TkUA
    dify_api_key: r.dify_api_key ? r.dify_api_key.slice(0, 7) + "****" + r.dify_api_key.slice(-4) : "",
    // full for EDIT - so Edit does not overwrite with masked value
    dify_api_key_full: r.dify_api_key || "",
    dify_base_url: r.dify_base_url,
    status: r.status,
  }));
  return NextResponse.json({ clients });
}

export async function POST(req: Request) {
  const body = (await req.json()) as Record<string, string>;
  const clientId = (body.client_id || "").trim();
  if (!clientId) return NextResponse.json({ message: "Missing client_id" }, { status: 400 });
  const status = body.status || "active";

  // If key is empty or masked (****), keep old key from DB - don't overwrite with empty/masked
  let difyKey = body.dify_api_key || "";
  if (!difyKey || difyKey.includes("****")) {
    const existing = await pool.query("SELECT dify_api_key FROM lyra.client_brains WHERE client_id=$1", [clientId]);
    if (existing.rows.length > 0) difyKey = (existing.rows[0] as DbRow).dify_api_key;
  }
  if (!difyKey) return NextResponse.json({ message: "Missing Dify Key" }, { status: 400 });

  await pool.query(
    `INSERT INTO lyra.client_brains (client_id, agent_name, dify_api_key, dify_base_url, status, updated_at) VALUES ($1,$2,$3,$4,$5, NOW())
     ON CONFLICT (client_id) DO UPDATE SET agent_name=EXCLUDED.agent_name, dify_api_key=EXCLUDED.dify_api_key, dify_base_url=EXCLUDED.dify_base_url, status=EXCLUDED.status, updated_at=NOW()`,
    [clientId, body.agent_name || clientId, difyKey, body.dify_base_url || "https://api.xpheriumglobal.com", status]
  );
  return NextResponse.json({ message: `Saved ${clientId} - ${status}` });
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const clientId = url.searchParams.get("client_id") || "";
  if (!clientId) return NextResponse.json({ message: "Missing client_id" }, { status: 400 });
  await pool.query("DELETE FROM lyra.client_brains WHERE client_id=$1", [clientId]);
  return NextResponse.json({ message: `Deleted ${clientId}` });
}