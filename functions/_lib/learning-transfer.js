/** Temporary, encrypted device transfers. No account or password data is accepted. */
import {TRANSFER_SCHEMA_STATEMENTS} from './learning-transfer-schema.js';
export const TRANSFER_TTL_MS = 30 * 60 * 1000;
export const MAX_CIPHER_BYTES = 10 * 1024 * 1024 + 16;
export const MAX_REQUEST_BYTES = Math.ceil(MAX_CIPHER_BYTES * 4 / 3) + 4096;
export const CIPHER_CHUNK_CHARS = 512 * 1024;
export const MAX_ACTIVE_TRANSFERS = 100;
export const MAX_ACTIVE_CIPHER_CHARS = 64 * 1024 * 1024;
const MAX_RATE_BUCKETS = 20000;
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
class TransferError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new TransferError(status, code, message); };
const json = (value, status = 200, extra = {}) => new Response(JSON.stringify(value), { status, headers: { ...HEADERS, ...extra } });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, allowed) => object(value) && Object.keys(value).length === allowed.length && Object.keys(value).every(key => allowed.includes(key));
const results = value => Array.isArray(value?.results) ? value.results : [];
const changed = value => Number(value?.meta?.changes || 0);
function validBase64(value, minBytes, maxBytes = minBytes) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(maxBytes * 4 / 3) || !/^[A-Za-z0-9_-]+$/u.test(value)) return false;
  const remainder = value.length % 4, length = Math.floor(value.length * 3 / 4), last = BASE64.indexOf(value.at(-1));
  return remainder !== 1 && length >= minBytes && length <= maxBytes && !(remainder === 2 && (last & 15)) && !(remainder === 3 && (last & 3));
}
async function digest(value, cryptoProvider) {
  const bytes = await cryptoProvider.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function validOrigin(request) {
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  return origin === new URL(request.url).origin && (!site || site === 'same-origin');
}
async function ensureSchema(db) {
  const check=()=>db.prepare('SELECT t.lookup_hash, c.chunk_index, r.reset_at FROM learning_transfers t, learning_transfer_chunks c, learning_transfer_rate_limits r LIMIT 0').all();
  try {await check();}
  catch {
    // The binding points to the dedicated transfer DB. Only add fixed, missing
    // tables/indexes; never drop, alter, or execute SQL supplied by a visitor.
    await db.batch(TRANSFER_SCHEMA_STATEMENTS.map(sql=>db.prepare(sql)));
    await check();
  }
}
async function requestJSON(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') error(415, 'json_required', 'JSON形式で送信してください。');
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_REQUEST_BYTES)) error(413, 'too_large', '履歴が大きすぎます。ファイルでの移行をご利用ください。');
  if (!request.body) error(400, 'invalid_request', '送信内容を確認してください。');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) { await reader.cancel(); error(413, 'too_large', '履歴が大きすぎます。ファイルでの移行をご利用ください。'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { error(400, 'invalid_json', '送信内容を確認してください。'); }
}
function validate(body) {
  if (!object(body) || !['create', 'claim', 'complete'].includes(body.action) || !/^[0-9a-f]{64}$/u.test(body.lookupHash || '')) error(400, 'invalid_request', '引き継ぎキーを確認してください。');
  if (body.action === 'create') {
    if (!exactKeys(body, ['action', 'lookupHash', 'payload']) || !exactKeys(body.payload, ['version', 'iv', 'ciphertext']) || body.payload.version !== 1 || !validBase64(body.payload.iv, 12) || !validBase64(body.payload.ciphertext, 16, MAX_CIPHER_BYTES)) error(400, 'invalid_payload', '引き継ぎデータの形式を確認してください。');
  } else if (!exactKeys(body, ['action', 'lookupHash', 'receiverToken']) || !validBase64(body.receiverToken, 32)) error(400, 'invalid_request', '引き継ぎキーを確認してください。');
}
/** Expiry is enforced on every read; cleanup removes a bounded number of inaccessible rows. */
export async function cleanupExpiredTransfers(db, now = Date.now()) {
  return db.batch([
    db.prepare('DELETE FROM learning_transfers WHERE lookup_hash IN (SELECT lookup_hash FROM learning_transfers WHERE expires_at <= ? ORDER BY expires_at LIMIT 100)').bind(now),
    db.prepare('DELETE FROM learning_transfer_rate_limits WHERE bucket_key IN (SELECT bucket_key FROM learning_transfer_rate_limits WHERE reset_at <= ? ORDER BY reset_at LIMIT 1000)').bind(now),
  ]);
}
async function rateLimit(db, request, action, now, cryptoProvider) {
  const ip = request.headers.get('CF-Connecting-IP');
  // Cloudflare supplies this header. Local development shares one conservative bucket.
  const bucket = await digest(`learning-transfer:${action === 'create' ? 'create' : 'receive'}:${ip || 'local'}`, cryptoProvider);
  const limit = action === 'create' ? 5 : 20, window = action === 'create' ? TRANSFER_TTL_MS : 5 * 60 * 1000;
  const result = await db.prepare(`INSERT INTO learning_transfer_rate_limits(bucket_key, hits, reset_at)
    SELECT ?, 1, ? WHERE (SELECT COUNT(*) FROM learning_transfer_rate_limits) < ? OR EXISTS(SELECT 1 FROM learning_transfer_rate_limits WHERE bucket_key = ?)
    ON CONFLICT(bucket_key) DO UPDATE SET hits = CASE WHEN reset_at <= ? THEN 1 ELSE hits + 1 END,
    reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END WHERE reset_at <= ? OR hits < ? RETURNING reset_at`)
    .bind(bucket, now + window, MAX_RATE_BUCKETS, bucket, now, now, now + window, now, limit).all();
  if (!results(result).length) error(429, 'rate_limited', '試行回数が多いため、少し待ってからお試しください。');
}
async function create(db, body, now, cryptoProvider) {
  const expires = now + TRANSFER_TTL_MS, nonce = cryptoProvider.randomUUID();
  const statement = db.prepare(`INSERT OR IGNORE INTO learning_transfers
    (lookup_hash, payload_version, iv, payload_chars, created_at, expires_at, creation_nonce)
    SELECT ?, 1, ?, ?, ?, ?, ? WHERE
    (SELECT COUNT(*) FROM learning_transfers WHERE expires_at > ? AND completed_at IS NULL) < ? AND
    COALESCE((SELECT SUM(payload_chars) FROM learning_transfers WHERE completed_at IS NULL), 0) + ? <= ?`)
    .bind(body.lookupHash, body.payload.iv, body.payload.ciphertext.length, now, expires, nonce, now, MAX_ACTIVE_TRANSFERS, body.payload.ciphertext.length, MAX_ACTIVE_CIPHER_CHARS);
  const chunks = [];
  for (let index = 0; index * CIPHER_CHUNK_CHARS < body.payload.ciphertext.length; index += 1) chunks.push(db.prepare(`INSERT INTO learning_transfer_chunks(lookup_hash, chunk_index, ciphertext)
    SELECT ?, ?, ? WHERE EXISTS(SELECT 1 FROM learning_transfers WHERE lookup_hash = ? AND creation_nonce = ?)`)
    .bind(body.lookupHash, index, body.payload.ciphertext.slice(index * CIPHER_CHUNK_CHARS, (index + 1) * CIPHER_CHUNK_CHARS), body.lookupHash, nonce));
  const response = await db.batch([statement, ...chunks]);
  if (!changed(response[0])) {
    const exists = await db.prepare('SELECT lookup_hash FROM learning_transfers WHERE lookup_hash = ?').bind(body.lookupHash).first();
    if (exists) error(409, 'already_exists', 'このキーは作成済みです。新しいキーを作成してください。');
    error(429, 'capacity_reached', '現在引き継ぎが混み合っています。少し待つか、ファイルで移行してください。');
  }
  return json({ expiresAt: new Date(expires).toISOString() });
}
async function claim(db, body, now, receiverHash) {
  const response = await db.batch([
    db.prepare(`UPDATE learning_transfers SET receiver_hash = ? WHERE lookup_hash = ? AND expires_at > ? AND completed_at IS NULL
      AND (receiver_hash IS NULL OR receiver_hash = ?) RETURNING iv, payload_version, payload_chars, expires_at`).bind(receiverHash, body.lookupHash, now, receiverHash),
    db.prepare(`SELECT ciphertext FROM learning_transfer_chunks WHERE lookup_hash = ? AND EXISTS
      (SELECT 1 FROM learning_transfers WHERE lookup_hash = ? AND expires_at > ? AND completed_at IS NULL AND receiver_hash = ?) ORDER BY chunk_index`)
      .bind(body.lookupHash, body.lookupHash, now, receiverHash),
  ]);
  const metadata = results(response[0])[0];
  if (!metadata) error(410, 'unavailable', 'キーが無効、期限切れ、または別の端末で受け取り済みです。');
  const ciphertext = results(response[1]).map(row => row.ciphertext).join('');
  if (ciphertext.length !== metadata.payload_chars) throw new Error('Incomplete encrypted envelope');
  return json({ payload: { version: metadata.payload_version, iv: metadata.iv, ciphertext }, expiresAt: new Date(metadata.expires_at).toISOString() });
}
async function complete(db, body, now, receiverHash) {
  const response = await db.batch([
    db.prepare('UPDATE learning_transfers SET completed_at = COALESCE(completed_at, ?), payload_chars = 0 WHERE lookup_hash = ? AND receiver_hash = ? AND expires_at > ? RETURNING lookup_hash').bind(now, body.lookupHash, receiverHash, now),
    db.prepare(`DELETE FROM learning_transfer_chunks WHERE lookup_hash = ? AND EXISTS
      (SELECT 1 FROM learning_transfers WHERE lookup_hash = ? AND receiver_hash = ? AND completed_at IS NOT NULL)`).bind(body.lookupHash, body.lookupHash, receiverHash),
  ]);
  if (!results(response[0]).length) error(410, 'unavailable', 'キーが無効、期限切れ、または別の端末で受け取り済みです。');
  return json({ completed: true });
}
export async function handleLearningTransfer({ request, env }, { now = () => Date.now(), cryptoProvider = globalThis.crypto } = {}) {
  try {
    if (!['GET', 'POST'].includes(request.method)) return json({ error: { code: 'method_not_allowed', message: 'この操作は利用できません。' } }, 405, { Allow: 'GET, POST' });
    if (request.method === 'POST' && !validOrigin(request)) error(403, 'origin_rejected', 'このサイトから操作してください。');
    const db = env?.LEARNING_TRANSFER_DB;
    if (!db) return json({ available: false, error: { code: 'not_configured', message: '引き継ぎ機能の準備中です。ファイルでの移行をご利用ください。' } }, 503);
    if (request.method === 'GET') {
      await ensureSchema(db);
      return json({ available: true });
    }
    const body = await requestJSON(request); validate(body);
    await ensureSchema(db);
    const time = now();
    await cleanupExpiredTransfers(db, time);
    await rateLimit(db, request, body.action, time, cryptoProvider);
    if (body.action === 'create') return await create(db, body, time, cryptoProvider);
    const receiverHash = await digest(`learning-transfer:receiver:${body.receiverToken}`, cryptoProvider);
    return body.action === 'claim' ? await claim(db, body, time, receiverHash) : await complete(db, body, time, receiverHash);
  } catch (failure) {
    if (failure instanceof TransferError) return json({ error: { code: failure.code, message: failure.message } }, failure.status);
    return json({ available: false, error: { code: 'unavailable', message: '現在引き継ぎを利用できません。時間を置いてお試しください。' } }, 503);
  }
}
