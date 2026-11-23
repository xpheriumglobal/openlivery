-- 001_foundation.sql - LYRA Gateway Foundation - Step 5.1
-- Additive only. Never drops existing client_brains data.

CREATE SCHEMA IF NOT EXISTS lyra;

-- client_brains - add version + encrypted key, keep old key for now
ALTER TABLE lyra.client_brains
  ADD COLUMN IF NOT EXISTS config_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS dify_api_key_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- LISTEN/NOTIFY - instant cache invalidation, TTL is fallback
CREATE OR REPLACE FUNCTION lyra.notify_config_change() RETURNS TRIGGER AS $$
BEGIN
  NEW.config_version := COALESCE(OLD.config_version, 0) + 1;
  NEW.updated_at := NOW();
  PERFORM pg_notify('lyra_config_changed', NEW.client_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS client_brains_config_changed ON lyra.client_brains;
CREATE TRIGGER client_brains_config_changed
  BEFORE UPDATE ON lyra.client_brains
  FOR EACH ROW EXECUTE FUNCTION lyra.notify_config_change();

CREATE OR REPLACE FUNCTION lyra.notify_config_insert() RETURNS TRIGGER AS $$
BEGIN
  PERFORM pg_notify('lyra_config_changed', NEW.client_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS client_brains_config_insert ON lyra.client_brains;
CREATE TRIGGER client_brains_config_insert
  AFTER INSERT ON lyra.client_brains
  FOR EACH ROW EXECUTE FUNCTION lyra.notify_config_insert();

-- gateway_tokens - store HASH only, never raw token
CREATE TABLE IF NOT EXISTS lyra.gateway_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL REFERENCES lyra.client_brains(client_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  label TEXT DEFAULT 'default',
  rate_limit_per_min INT NOT NULL DEFAULT 60,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ,
  replaced_by UUID REFERENCES lyra.gateway_tokens(id),
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_gateway_tokens_client ON lyra.gateway_tokens(client_id);
CREATE INDEX IF NOT EXISTS idx_gateway_tokens_hash ON lyra.gateway_tokens(token_hash);

-- conversations - Dify memory per OpenLivery conversation
CREATE TABLE IF NOT EXISTS lyra.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL,
  openlivery_conversation_id TEXT NOT NULL,
  dify_conversation_id TEXT,
  contact_id TEXT,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(client_id, openlivery_conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_conversations_client ON lyra.conversations(client_id);

-- requests - idempotency: pending -> processing -> completed/failed/ambiguous
CREATE TABLE IF NOT EXISTS lyra.requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL,
  openlivery_message_id TEXT NOT NULL,
  openlivery_conversation_id TEXT NOT NULL,
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','ambiguous')),
  lease_expires_at TIMESTAMPTZ,
  dify_conversation_id TEXT,
  response_text TEXT,
  error_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(client_id, openlivery_message_id)
);
CREATE INDEX IF NOT EXISTS idx_requests_status ON lyra.requests(status, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_requests_client ON lyra.requests(client_id, created_at);

-- failed_messages - preserved for recovery, never lost
CREATE TABLE IF NOT EXISTS lyra.failed_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL,
  openlivery_conversation_id TEXT NOT NULL,
  openlivery_message_id TEXT NOT NULL,
  message_text TEXT NOT NULL,
  error_text TEXT,
  retry_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','retrying','recovered','needs_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_failed_client ON lyra.failed_messages(client_id, status);