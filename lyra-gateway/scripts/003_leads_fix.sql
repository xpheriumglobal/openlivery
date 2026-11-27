-- LYRA LEADS v1 - Step A1 fix
-- Creates the 2 tables that failed before. lead_id is INTEGER to match lyra.leads.id

CREATE TABLE IF NOT EXISTS lyra.lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id INTEGER NOT NULL REFERENCES lyra.leads(id) ON DELETE CASCADE,
  agency_id TEXT NOT NULL DEFAULT 'default',
  type TEXT NOT NULL DEFAULT 'note',
  text TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_lead ON lyra.lead_activities (lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_agency ON lyra.lead_activities (agency_id);

CREATE TABLE IF NOT EXISTS lyra.message_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id TEXT NOT NULL DEFAULT 'default',
  whatsapp_number TEXT NOT NULL,
  lead_id INTEGER REFERENCES lyra.leads(id) ON DELETE SET NULL,
  send_date DATE NOT NULL DEFAULT CURRENT_DATE,
  message_type TEXT NOT NULL DEFAULT 'follow_up',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sends_number_date ON lyra.message_sends (whatsapp_number, send_date);
CREATE INDEX IF NOT EXISTS idx_sends_lead ON lyra.message_sends (lead_id);