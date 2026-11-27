CREATE TABLE IF NOT EXISTS lyra.saved_views (
  id SERIAL PRIMARY KEY,
  agency_id TEXT NOT NULL DEFAULT 'default',
  client_id TEXT NOT NULL DEFAULT 'quiet-blade',
  name TEXT NOT NULL,
  filters JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saved_views_client ON lyra.saved_views(client_id);
