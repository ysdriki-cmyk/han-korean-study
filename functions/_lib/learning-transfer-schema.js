/** Fixed additive schema only; no client-provided SQL is accepted. */
export const TRANSFER_SCHEMA_STATEMENTS = Object.freeze([
  "CREATE TABLE IF NOT EXISTS learning_transfers (\n  lookup_hash TEXT PRIMARY KEY CHECK(length(lookup_hash) = 64),\n  payload_version INTEGER NOT NULL CHECK(payload_version = 1),\n  iv TEXT NOT NULL,\n  payload_chars INTEGER NOT NULL CHECK(payload_chars >= 0),\n  created_at INTEGER NOT NULL,\n  expires_at INTEGER NOT NULL,\n  creation_nonce TEXT NOT NULL,\n  receiver_hash TEXT,\n  completed_at INTEGER\n)",
  "CREATE INDEX IF NOT EXISTS learning_transfers_expiry ON learning_transfers(expires_at)",
  "CREATE TABLE IF NOT EXISTS learning_transfer_chunks (\n  lookup_hash TEXT NOT NULL REFERENCES learning_transfers(lookup_hash) ON DELETE CASCADE,\n  chunk_index INTEGER NOT NULL,\n  ciphertext TEXT NOT NULL,\n  PRIMARY KEY (lookup_hash, chunk_index)\n)",
  "CREATE TABLE IF NOT EXISTS learning_transfer_rate_limits (\n  bucket_key TEXT PRIMARY KEY,\n  hits INTEGER NOT NULL,\n  reset_at INTEGER NOT NULL\n)",
  "CREATE INDEX IF NOT EXISTS learning_transfer_rate_expiry ON learning_transfer_rate_limits(reset_at)"
]);
