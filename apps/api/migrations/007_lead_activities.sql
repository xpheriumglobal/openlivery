CREATE TABLE IF NOT EXISTS lyra.lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id INTEGER NOT NULL REFERENCES lyra.leads(id) ON DELETE CASCADE,
  agency_id TEXT NOT NULL,
  type TEXT NOT NULL,
  text TEXT NULL,
  created_by TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lead_activities_lead_id ON lyra.lead_activities(lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_activities_agency_id ON lyra.lead_activities(agency_id);
