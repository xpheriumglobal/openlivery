import { NextResponse } from "next/server";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

type DbRow = {
  client_id: string;
  agent_name: string;
  dify_api_key: string;
  dify_base_url: string;
  status: string;
  leads_routing?: string;
  google_review_link?: string;
};

export async function GET() {
  const res = await pool.query("SELECT client_id, agent_name, dify_api_key, dify_base_url, status, leads_routing, google_review_link FROM lyra.client_brains ORDER BY client_id");
  const clients = (res.rows as DbRow[]).map((r) => ({
    client_id: r.client_id,
    agent_name: r.agent_name,
    dify_api_key: r.dify_api_key ? r.dify_api_key.slice(0, 7) + "****" + r.dify_api_key.slice(-4) : "",
    dify_api_key_full: r.dify_api_key || "",
    dify_base_url: r.dify_base_url,
    status: r.status,
    leads_routing: r.leads_routing || "leads",
    google_review_link: r.google_review_link || "",
  }));
  return NextResponse.json({ clients });
}

export async function POST(req: Request) {
  const body = (await req.json()) as Record<string, string>;
  const clientId = (body.client_id || "").trim();
  if (!clientId) return NextResponse.json({ message: "Missing client_id" }, { status: 400 });
  const status = body.status || "active";
  let difyKey = body.dify_api_key || "";
  if (!difyKey || difyKey.includes("****")) {
    const existing = await pool.query("SELECT dify_api_key FROM lyra.client_brains WHERE client_id=$1", [clientId]);
    if (existing.rows.length > 0) difyKey = (existing.rows[0] as DbRow).dify_api_key;
  }
  if (!difyKey) return NextResponse.json({ message: "Missing Dify Key" }, { status: 400 });

  await pool.query(
    `INSERT INTO lyra.client_brains (client_id, agent_name, dify_api_key, dify_base_url, status, leads_routing, google_review_link, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7, NOW())
     ON CONFLICT (client_id) DO UPDATE SET agent_name=EXCLUDED.agent_name, dify_api_key=EXCLUDED.dify_api_key, dify_base_url=EXCLUDED.dify_base_url, status=EXCLUDED.status, leads_routing=EXCLUDED.leads_routing, google_review_link=EXCLUDED.google_review_link, updated_at=NOW()`,
    [clientId, body.agent_name || clientId, difyKey, body.dify_base_url || "https://api.xpheriumglobal.com", status, body.leads_routing || "leads", body.google_review_link || ""]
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