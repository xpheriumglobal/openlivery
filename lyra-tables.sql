CREATE SCHEMA IF NOT EXISTS lyra;

CREATE TABLE IF NOT EXISTS lyra.client_brains (
  client_id TEXT PRIMARY KEY,
  agent_name TEXT NOT NULL,
  dify_api_key TEXT NOT NULL,
  dify_base_url TEXT NOT NULL DEFAULT 'https://api.xpheriumglobal.com',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lyra.leads (
  id SERIAL PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES lyra.client_brains(client_id),
  name TEXT,
  phone TEXT NOT NULL,
  source TEXT DEFAULT 'whatsapp',
  status TEXT NOT NULL DEFAULT 'New',
  last_chat TEXT,
  notes TEXT,
  tags TEXT[],
  conversation_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(client_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_leads_client_status ON lyra.leads(client_id, status);
