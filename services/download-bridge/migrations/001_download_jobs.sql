CREATE TABLE IF NOT EXISTS vivid_download_jobs (
  id UUID PRIMARY KEY,
  owner_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  info_hash TEXT NOT NULL,
  gopeed_task_id TEXT UNIQUE,
  selected_file_index INTEGER NOT NULL CHECK (selected_file_index >= 0),
  media_kind TEXT NOT NULL CHECK (media_kind IN ('movie', 'episode')),
  file_name TEXT NOT NULL,
  file_relative_path TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size > 0),
  output_dir TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN (
    'resolving', 'queued', 'downloading', 'verifying', 'ready',
    'failed', 'cancelled', 'expired'
  )),
  downloaded_bytes BIGINT NOT NULL DEFAULT 0 CHECK (downloaded_bytes >= 0),
  download_speed BIGINT NOT NULL DEFAULT 0 CHECK (download_speed >= 0),
  error_code TEXT,
  error_message TEXT,
  delivery_token_hash TEXT,
  delivery_token_expires_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS vivid_download_jobs_owner_created
  ON vivid_download_jobs (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vivid_download_jobs_owner_kind_created
  ON vivid_download_jobs (owner_id, media_kind, created_at DESC);
CREATE INDEX IF NOT EXISTS vivid_download_jobs_delivery_token
  ON vivid_download_jobs (delivery_token_hash)
  WHERE delivery_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS vivid_download_jobs_state_updated
  ON vivid_download_jobs (state, updated_at);
CREATE INDEX IF NOT EXISTS vivid_download_jobs_expiry
  ON vivid_download_jobs (expires_at)
  WHERE state NOT IN ('cancelled', 'expired');

CREATE TABLE IF NOT EXISTS vivid_download_identity_nonces (
  nonce TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS vivid_download_identity_nonces_expiry
  ON vivid_download_identity_nonces (expires_at);

CREATE TABLE IF NOT EXISTS vivid_download_rate_limits (
  owner_id TEXT NOT NULL,
  action TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (owner_id, action, window_start)
);
CREATE INDEX IF NOT EXISTS vivid_download_rate_limits_window
  ON vivid_download_rate_limits (window_start);

CREATE TABLE IF NOT EXISTS vivid_download_rights_nonces (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vivid_download_rights_nonces_expiry
  ON vivid_download_rights_nonces (expires_at);

-- Remove the obsolete nonce store used only by the retired rights-grant gate.
DROP TABLE IF EXISTS vivid_download_rights_nonces;
