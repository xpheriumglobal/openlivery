ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS brand_color text DEFAULT '#c9a227';
ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS avatar_url text DEFAULT '';
ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS knowledge text DEFAULT '';
ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS leads_routing text DEFAULT 'leads';
ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS whatsapp_number text DEFAULT '';
ALTER TABLE lyra.client_brains ADD COLUMN IF NOT EXISTS google_review_link text DEFAULT '';
