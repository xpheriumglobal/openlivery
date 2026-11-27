-- LYRA LEADS v1 - Step A1
-- Leads + Activities + Sends. Idempotent: safe to re-run.
-- Existing lyra.leads (if any) is kept, missing columns are added.

CREATE SCHEMA IF NOT EXISTS lyra;

-- ================= LEADS =================
CREATE TABLE IF NOT EXISTS lyra.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id TEXT NOT NULL DEFAULT 'default',
  client_id TEXT,
  agent_id TEXT,
  conversation_id TEXT,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  stage TEXT NOT NULL DEFAULT 'New',
  loss_reason TEXT,
  assigned_to TEXT,
  preferred_slot TEXT,
  opt_in BOOLEAN NOT NULL DEFAULT TRUE,
  opt_out BOOLEAN NOT NULL DEFAULT FALSE,
  follow_up_date DATE,
  last_message_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- If lyra.leads already existed with fewer columns, add the missing ones:
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS agency_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS client_id TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS agent_id TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS conversation_id TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS contact_name TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'New';
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS loss_reason TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS assigned_to TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS preferred_slot TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS opt_in BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS opt_out BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS follow_up_date DATE;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE lyra.leads ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Stage guard: only these 7 stages allowed
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lyra_leads_stage_check') THEN
    ALTER TABLE lyra.leads ADD CONSTRAINT lyra_leads_stage_check
      CHECK (stage IN ('New','Contacted','Replied','In Conversation','Proposal','Won','Lost'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_leads_agency ON lyra.leads (agency_id);
CREATE INDEX IF NOT EXISTS idx_leads_stage ON lyra.leads (agency_id, stage);
CREATE INDEX IF NOT EXISTS idx_leads_followup ON lyra.leads (agency_id, follow_up_date);
CREATE INDEX IF NOT EXISTS idx_leads_conversation ON lyra.leads (conversation_id);
CREATE INDEX IF NOT EXISTS idx_leads_assigned ON lyra.leads (agency_id, assigned_to);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON lyra.leads (phone);

-- ================= ACTIVITIES =================
CREATE TABLE IF NOT EXISTS lyra.lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES lyra.leads(id) ON DELETE CASCADE,
  agency_id TEXT NOT NULL DEFAULT 'default',
  type TEXT NOT NULL DEFAULT 'note',
  text TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_lead ON lyra.lead_activities (lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_agency ON lyra.lead_activities (agency_id);

-- ================= MESSAGE SENDS (anti-ban caps) =================
-- One row per send. Cap = COUNT(*) WHERE whatsapp_number = X AND send_date = TODAY
CREATE TABLE IF NOT EXISTS lyra.message_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id TEXT NOT NULL DEFAULT 'default',
  whatsapp_number TEXT NOT NULL,
  lead_id UUID REFERENCES lyra.leads(id) ON DELETE SET NULL,
  send_date DATE NOT NULL DEFAULT CURRENT_DATE,
  message_type TEXT NOT NULL DEFAULT 'follow_up',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sends_number_date ON lyra.message_sends (whatsapp_number, send_date);
CREATE INDEX IF NOT EXISTS idx_sends_lead ON lyra.message_sends (lead_id);