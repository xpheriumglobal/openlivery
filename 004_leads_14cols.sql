-- 004: Align lyra.leads to 14-column Leads UI
ALTER TABLE lyra.leads
  ADD COLUMN IF NOT EXISTS inquiry_date DATE DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS problem_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS follow_up_status TEXT DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS inq_status TEXT DEFAULT 'Open',
  ADD COLUMN IF NOT EXISTS next_follow_up_date DATE,
  ADD COLUMN IF NOT EXISTS estimated_value NUMERIC(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contact_details TEXT,
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS enq_number TEXT;

-- Backfill from existing columns, keep old data
UPDATE lyra.leads SET
  inquiry_date = COALESCE(inquiry_date, created_at::date, CURRENT_DATE),
  full_name = COALESCE(NULLIF(full_name,''), NULLIF(contact_name,''), NULLIF(name,''), 'Unknown'),
  contact_details = COALESCE(NULLIF(contact_details,''), phone),
  enq_number = COALESCE(NULLIF(enq_number,''), 'ENQ' || LPAD(id::text, 5, '0'))
WHERE inquiry_date IS NULL OR full_name IS NULL OR contact_details IS NULL OR enq_number IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_enq_number ON lyra.leads(enq_number);
CREATE INDEX IF NOT EXISTS idx_leads_inquiry_date ON lyra.leads(agency_id, inquiry_date);
CREATE INDEX IF NOT EXISTS idx_leads_inq_status ON lyra.leads(agency_id, inq_status);
CREATE INDEX IF NOT EXISTS idx_leads_next_followup ON lyra.leads(agency_id, next_follow_up_date);
