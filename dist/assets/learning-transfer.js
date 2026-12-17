import { MAX_BACKUP_BYTES, parseLearningBackup, stringifyLearningBackup } from './learning-backup.js?v=20261217';

const ENDPOINT = '/api/learning-transfer';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DOMAIN = 'han-study-transfer:';
const ADDITIONAL_DATA = new TextEncoder().encode(`${DOMAIN}payload:v1`);
const MAX_CIPHER_BYTES = MAX_BACKUP_BYTES + 16;
const MAX_ENCODED_CIPHER = Math.ceil(MAX_CIPHER_BYTES / 3) * 4;
const MAX_RESPONSE_BYTES = MAX_ENCODED_CIPHER + 4096;
const HASH = /^[a-f0-9]{64}$/u;
const fail = text => { throw new Error(text); };
const malformed = () => fail('引き継ぎデータを読み取れませんでした。旧端末でキーを作り直してください。');

function cryptography(cryptoImpl) {
  const provider = cryptoImpl ?? globalThis.crypto;
  if (!provider?.subtle || typeof provider.getRandomValues !== 'function') {
    fail('このブラウザでは引き継ぎを利用できません。HTTPSのページを開くか、ファイルで移してください。');
  }
  return provider;
}
function encodeKey(bytes) {
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; output += ALPHABET[(value >>> bits) & 31]; }
  }
  return output;
}
/** A 160-bit secret stays on the devices; spaces and separators are only presentation. */
export function normalizeTransferKey(value) {
  if (typeof value !== 'string' || value.length > 200) fail('引き継ぎキーを確認してください。');
  const key = value.toUpperCase().replace(/[\s-]/gu, '').replace(/O/gu, '0').replace(/[IL]/gu, '1');
  if (key.length !== 32 || [...key].some(character => !ALPHABET.includes(character))) fail('引き継ぎキーを確認してください。');
  return key;
}
export function formatTransferKey(value) { return normalizeTransferKey(value).match(/.{4}/gu).join('-'); }

function base64url(bytes) {
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) value += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(value).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}
function unbase64url(value, { min, max }) {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9_-]+$/u.test(value) || value.length % 4 === 1) malformed();
  let binary;
  try { binary = atob(value.replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - value.length % 4) % 4)); } catch { malformed(); }
  if (binary.length < min || binary.length > max) malformed();
  const result = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (base64url(result) !== value) malformed();
  return result;
}
function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.version !== 1
    || Object.keys(payload).some(key => !['version', 'iv', 'ciphertext'].includes(key))) malformed();
  return { iv: unbase64url(payload.iv, { min: 12, max: 12 }),
    ciphertext: unbase64url(payload.ciphertext, { min: 16, max: MAX_CIPHER_BYTES }) };
}
function receiver(value) {
  unbase64url(value, { min: 32, max: 32 });
  return value;
}
export function makeReceiverToken({ cryptoImpl } = {}) {
  return base64url(cryptography(cryptoImpl).getRandomValues(new Uint8Array(32)));
}
async function derive(secret, cryptoImpl) {
  const key = normalizeTransferKey(secret), provider = cryptography(cryptoImpl), encoder = new TextEncoder();
  const lookup = new Uint8Array(await provider.subtle.digest('SHA-256', encoder.encode(`${DOMAIN}lookup:v1:${key}`)));
  const material = await provider.subtle.digest('SHA-256', encoder.encode(`${DOMAIN}encrypt:v1:${key}`));
  const encryptionKey = await provider.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { provider, encryptionKey, lookupHash: [...lookup].map(byte => byte.toString(16).padStart(2, '0')).join('') };
}
export async function learningTransferLookupHash(secret, {cryptoImpl} = {}) {
  return (await derive(secret, cryptoImpl)).lookupHash;
}
export async function encryptLearningTransfer(backup, secret, { cryptoImpl } = {}) {
  const { provider, encryptionKey, lookupHash } = await derive(secret, cryptoImpl);
  const plaintext = new TextEncoder().encode(stringifyLearningBackup(backup));
  const iv = provider.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await provider.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ADDITIONAL_DATA, tagLength: 128 }, encryptionKey, plaintext));
  return { lookupHash, payload: { version: 1, iv: base64url(iv), ciphertext: base64url(ciphertext) } };
}
export async function decryptLearningTransfer(payload, secret, { cryptoImpl } = {}) {
  const encoded = validatePayload(payload), { provider, encryptionKey } = await derive(secret, cryptoImpl);
  let text;
  try {
    const plaintext = await provider.subtle.decrypt({ name: 'AES-GCM', iv: encoded.iv, additionalData: ADDITIONAL_DATA, tagLength: 128 }, encryptionKey, encoded.ciphertext);
    text = new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  } catch { malformed(); }
  return parseLearningBackup(text);
}
function statusError(status) {
  if ([404, 409, 410].includes(status)) return new Error('このキーは期限切れか、ほかの端末で受け取り済みです。旧端末で新しいキーを作ってください。');
  if (status === 429) return new Error('操作が続いています。少し待ってからお試しください。');
  if (status === 413) return new Error('履歴が大きいため、ファイルでの引き継ぎを利用してください。');
  if (status === 503) return new Error('引き継ぎの準備ができていません。時間をおくか、ファイルで移してください。');
  return new Error('引き継ぎに接続できませんでした。少し待ってからお試しください。');
}
async function readResponse(response, maxBytes) {
  if (Number(response.headers?.get('content-length')) > maxBytes) malformed();
  const chunks = []; let total = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { await reader.cancel(); malformed(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  } else {
    const value = new TextEncoder().encode(await response.text());
    if (value.length > maxBytes) malformed();
    chunks.push(value); total = value.length;
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { malformed(); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) malformed();
  return body;
}
async function request(body, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  if (typeof fetchImpl !== 'function') fail('このブラウザでは引き継ぎを利用できません。');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(ENDPOINT, { method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal,
      cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer' });
    if (!response.ok) {
      const error = statusError(response.status); error.status = response.status;
      try {
        const result = await readResponse(response, 8192), detail = result.error;
        if (detail && typeof detail === 'object') {
          if (typeof detail.code === 'string' && /^[a-z_]{1,80}$/u.test(detail.code)) error.code = detail.code;
          if (typeof detail.message === 'string' && detail.message.length <= 500 && !/[\u0000-\u001f]/u.test(detail.message)) error.message = detail.message;
        }
      } catch { /* Cloudflare may return a non-JSON error page. Keep the bounded fallback. */ }
      throw error;
    }
    return await readResponse(response, body?.action === 'claim' ? MAX_RESPONSE_BYTES : 8192);
  } catch (error) {
    if (error?.name === 'AbortError') fail('通信に時間がかかっています。同じ端末で、もう一度お試しください。');
    if (error instanceof TypeError) throw statusError(0);
    throw error;
  } finally { clearTimeout(timer); }
}
function expiration(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value) || !Number.isFinite(Date.parse(value))) malformed();
  if (Date.parse(value) <= now()) throw statusError(410);
  return value;
}
export async function learningTransferAvailable(options = {}) {
  try { return (await request(null, options)).available === true; } catch { return false; }
}
export async function createLearningTransfer(backup, options = {}) {
  const provider = cryptography(options.cryptoImpl), key = encodeKey(provider.getRandomValues(new Uint8Array(20)));
  const { lookupHash, payload } = await encryptLearningTransfer(backup, key, options);
  const response = await request({ action: 'create', lookupHash, payload }, options);
  return { key, lookupHash, expiresAt: expiration(response.expiresAt, options.now ?? Date.now) };
}
export async function receiveLearningTransfer(secret, options = {}) {
  const key = normalizeTransferKey(secret), receiverToken = receiver(options.receiverToken ?? makeReceiverToken(options));
  const { lookupHash } = await derive(key, options.cryptoImpl);
  const response = await request({ action: 'claim', lookupHash, receiverToken }, options);
  const expiresAt = expiration(response.expiresAt, options.now ?? Date.now);
  const backup = await decryptLearningTransfer(response.payload, key, options);
  return { backup, lookupHash, receiverToken, expiresAt };
}
export async function completeLearningTransfer(receipt, options = {}) {
  if (!receipt || !HASH.test(receipt.lookupHash)) malformed();
  const response = await request({ action: 'complete', lookupHash: receipt.lookupHash, receiverToken: receiver(receipt.receiverToken) }, options);
  if (response.completed !== true) malformed();
  return { completed: true };
}
export function transferURL(secret, origin = globalThis.location?.origin) {
  const key = normalizeTransferKey(secret);
  let url;
  try { url = new URL(origin); } catch { fail('引き継ぎリンクを作れませんでした。'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.origin !== origin
    || (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) fail('引き継ぎリンクを作れませんでした。');
  return `${url.origin}/#transfer=${key}`;
}
