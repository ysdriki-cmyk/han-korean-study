-- The server stores encrypted envelopes only; decryption keys stay on devices.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS learning_transfers (
  lookup_hash TEXT PRIMARY KEY CHECK(length(lookup_hash) = 64),
  payload_version INTEGER NOT NULL CHECK(payload_version = 1),
  iv TEXT NOT NULL,
  payload_chars INTEGER NOT NULL CHECK(payload_chars >= 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  creation_nonce TEXT NOT NULL,
  receiver_hash TEXT,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS learning_transfers_expiry ON learning_transfers(expires_at);

CREATE TABLE IF NOT EXISTS learning_transfer_chunks (
  lookup_hash TEXT NOT NULL REFERENCES learning_transfers(lookup_hash) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  PRIMARY KEY (lookup_hash, chunk_index)
);

CREATE TABLE IF NOT EXISTS learning_transfer_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS learning_transfer_rate_expiry ON learning_transfer_rate_limits(reset_at);
