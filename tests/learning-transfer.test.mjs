import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  normalizeTransferKey, formatTransferKey, makeReceiverToken, encryptLearningTransfer, decryptLearningTransfer,
  createLearningTransfer, receiveLearningTransfer, completeLearningTransfer, learningTransferAvailable, transferURL,
} from '../dist/assets/learning-transfer.js';
import { MAX_BACKUP_BYTES, stringifyLearningBackup } from '../dist/assets/learning-backup.js';
import { restorePracticePreferences } from '../dist/assets/practice.js';

const KEY = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const OTHER_KEY = '1123456789ABCDEFGHJKMNPQRSTVWXYZ';
const NOW = '2026-11-29T01:00:00.000Z', EXPIRES = '2026-11-29T01:30:00.000Z';
const options = { cryptoImpl: webcrypto, now: () => Date.parse(NOW) };
const backup = () => ({ format: 'han-korean-study-backup', version: 1, exportedAt: NOW, sourceOrigin: 'https://example.test',
  data: { learning: { version: 3, records: {
    'kanji:語/한': { rank: 'fair', assessments: { write: { rating: 'again', attempts: 2, correct: 1, wrong: 1,
      dueAt: EXPIRES, history: [{ rating: 'again', correct: false, at: NOW }], lastAt: NOW } } },
    'vocabulary:70002': { rank: 'mastered', assessments: { read: { rating: 'solid', attempts: 3, correct: 3, wrong: 0 } } },
    'sentence:conversation:missing': { rank: 'next' },
  } }, preferences: restorePracticePreferences(null), studySets: { version: 1, selected: { sentence: 'variation:travel' },
    sentenceCollection: 'variation', sentenceSelections: { variation: 'variation:travel' }, conversationFilters: { role: '店員' } } } });
const response = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const b64 = value => Buffer.from(value).toString('base64url');

test('keys preserve 160 bits, normalize separators and ambiguity, and only generate fragment links', () => {
  assert.equal(KEY.length, 32);
  assert.equal(normalizeTransferKey('o123-4567-89ab-cdef-ghjk-mnpq-rstv-wxyz'), KEY);
  assert.equal(formatTransferKey(KEY), '0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV-WXYZ');
  assert.equal(formatTransferKey(KEY).replace(/-/gu, ''), KEY);
  const url = new URL(transferURL(KEY, 'https://example.test'));
  assert.equal(url.search, ''); assert.equal(url.hash, `#transfer=${KEY}`); assert.equal(url.pathname, '/');
  assert.equal(transferURL(KEY, 'http://localhost:4196'), `http://localhost:4196/#transfer=${KEY}`);
  for (const value of ['', '123456', `${KEY}1`, KEY.replace('A', 'U'), `${KEY}<script>`, null]) assert.throws(() => normalizeTransferKey(value), /キー/u);
  for (const origin of ['javascript:alert(1)', 'https://user:secret@example.test', 'https://example.test/path', 'http://example.test']) assert.throws(() => transferURL(KEY, origin), /リンク/u);
});

test('receiver identifiers are independent random 32-byte values', () => {
  let sequence = 0;
  const cryptoImpl = { subtle: webcrypto.subtle, getRandomValues: array => { array.fill(++sequence); return array; } };
  const first = makeReceiverToken({ cryptoImpl }), second = makeReceiverToken({ cryptoImpl });
  assert.equal(Buffer.from(first, 'base64url').length, 32); assert.equal(first.length, 43); assert.notEqual(first, second);
});

test('AES-GCM round-trip preserves exact namespaced histories, schedules and settings', async () => {
  const original = backup(), { lookupHash, payload } = await encryptLearningTransfer(original, KEY, options);
  assert.match(lookupHash, /^[a-f0-9]{64}$/u); assert.equal(payload.version, 1); assert.equal(payload.iv.length, 16);
  assert.deepEqual(await decryptLearningTransfer(payload, KEY, options), original);
  assert.doesNotMatch(JSON.stringify({ lookupHash, payload }), /70002|店員|mastered|conversation|password|preferences/u);
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`han-study-transfer:lookup:v1:${KEY}`));
  assert.equal(lookupHash, Buffer.from(digest).toString('hex'));
  assert.notEqual(payload.ciphertext, (await encryptLearningTransfer(original, KEY, options)).payload.ciphertext);
});

test('wrong secret, modified IV and altered authenticated ciphertext fail closed', async () => {
  const { payload } = await encryptLearningTransfer(backup(), KEY, options);
  await assert.rejects(decryptLearningTransfer(payload, OTHER_KEY, options), /読み取れません/u);
  for (const field of ['iv', 'ciphertext']) {
    const bytes = Buffer.from(payload[field], 'base64url'); bytes[0] ^= 1;
    await assert.rejects(decryptLearningTransfer({ ...payload, [field]: b64(bytes) }, KEY, options), /読み取れません/u);
  }
});

test('cipher envelope rejects malformed encoding, extra fields and excessive lengths before decrypting', async () => {
  const { payload } = await encryptLearningTransfer(backup(), KEY, options);
  for (const value of [null, [], { ...payload, version: 2 }, { ...payload, secret: KEY }, { ...payload, iv: `${payload.iv}=` },
    { ...payload, iv: 'a' }, { ...payload, iv: 'a'.repeat(15) }, { ...payload, ciphertext: 'A'.repeat(21) },
    { ...payload, ciphertext: b64(Buffer.alloc(15)) }, { ...payload, ciphertext: 'A'.repeat(Math.ceil((MAX_BACKUP_BYTES + 16) / 3) * 4 + 1) }]) {
    await assert.rejects(decryptLearningTransfer(value, KEY, options), /読み取れません/u);
  }
});

test('unsupported crypto and invalid backup schemas never issue a network request', async () => {
  let requests = 0; const fetchImpl = async () => { requests += 1; return response({ expiresAt: EXPIRES }); };
  await assert.rejects(createLearningTransfer(backup(), { ...options, cryptoImpl: {}, fetchImpl }), /ブラウザ/u);
  await assert.rejects(createLearningTransfer({ ...backup(), version: 999 }, { ...options, fetchImpl }), /バックアップ/u);
  await assert.rejects(receiveLearningTransfer('bad-key', { ...options, fetchImpl }), /キー/u);
  assert.equal(requests, 0);
});

test('create uploads only encrypted content and a domain-separated lookup hash', async () => {
  let sent, address, requestOptions;
  const created = await createLearningTransfer(backup(), { ...options, fetchImpl: async (url, init) => {
    address = url; requestOptions = init; sent = JSON.parse(init.body); return response({ expiresAt: EXPIRES });
  } });
  assert.equal(address, '/api/learning-transfer'); assert.equal(sent.action, 'create'); assert.equal(sent.lookupHash, created.lookupHash);
  assert.equal(normalizeTransferKey(created.key).length, 32); assert.equal(created.expiresAt, EXPIRES);
  assert.equal(requestOptions.redirect, 'error'); assert.equal(requestOptions.mode, 'same-origin');
  assert.equal(requestOptions.cache, 'no-store'); assert.equal(requestOptions.credentials, 'same-origin'); assert.equal(requestOptions.referrerPolicy, 'no-referrer');
  assert.doesNotMatch(requestOptions.body, new RegExp(created.key, 'u'));
  assert.doesNotMatch(requestOptions.body, /sourceOrigin|exportedAt|records|70002|店員/u);
  assert.deepEqual(await decryptLearningTransfer(sent.payload, created.key, options), backup());
});

test('claim retries send the same caller-owned reservation and receipt supports idempotent completion', async () => {
  const encrypted = await encryptLearningTransfer(backup(), KEY, options), receiverToken = makeReceiverToken(options), requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) });
    return JSON.parse(init.body).action === 'claim' ? response({ payload: encrypted.payload, expiresAt: EXPIRES }) : response({ completed: true });
  };
  const first = await receiveLearningTransfer(KEY, { ...options, receiverToken, fetchImpl });
  const second = await receiveLearningTransfer(formatTransferKey(KEY).toLowerCase(), { ...options, receiverToken, fetchImpl });
  assert.deepEqual(first.backup, backup()); assert.deepEqual(first, second); assert.equal(first.lookupHash, encrypted.lookupHash);
  assert.deepEqual(await completeLearningTransfer(first, { fetchImpl }), { completed: true });
  assert.deepEqual(await completeLearningTransfer(first, { fetchImpl }), { completed: true });
  for (const request of requests) {
    assert.equal(request.url, '/api/learning-transfer'); assert.equal(request.body.receiverToken, receiverToken);
    assert.equal(request.body.lookupHash, encrypted.lookupHash); assert.ok(!JSON.stringify(request).includes(KEY));
    assert.deepEqual(Object.keys(request.body).sort(), ['action', 'lookupHash', 'receiverToken']);
  }
});

test('a transport failure can be retried without changing the receiving device reservation', async () => {
  const encrypted = await encryptLearningTransfer(backup(), KEY, options), receiverToken = makeReceiverToken(options), tokens = []; let attempt = 0;
  const fetchImpl = async (_, init) => {
    tokens.push(JSON.parse(init.body).receiverToken);
    if (++attempt === 1) throw new TypeError('offline, private server information');
    return response({ payload: encrypted.payload, expiresAt: EXPIRES });
  };
  await assert.rejects(receiveLearningTransfer(KEY, { ...options, receiverToken, fetchImpl }), /接続できません/u);
  assert.deepEqual((await receiveLearningTransfer(KEY, { ...options, receiverToken, fetchImpl })).backup, backup());
  assert.deepEqual(tokens, [receiverToken, receiverToken]);
});

test('expired receipts and malformed dates never decrypt or return a backup', async () => {
  const { payload } = await encryptLearningTransfer(backup(), KEY, options);
  for (const expiresAt of [NOW, '2026-11-28T01:30:00.000Z', 'tomorrow', 123]) {
    await assert.rejects(receiveLearningTransfer(KEY, { ...options, fetchImpl: async () => response({ payload, expiresAt }) }), /期限切れ|読み取れません/u);
  }
});

test('HTTP failures expose only bounded structured application messages or safe fallback text', async () => {
  const receiverToken = makeReceiverToken(options);
  for (const status of [403, 404, 409, 410, 413, 415, 429, 503]) {
    await assert.rejects(receiveLearningTransfer(KEY, { ...options, receiverToken,
      fetchImpl: async () => response({ error: { code: 'transfer_used', message: 'このキーは使用済みです。' } }, status) }),
    error => { assert.equal(error.status, status); assert.equal(error.code, 'transfer_used'); return error.message === 'このキーは使用済みです。'; });
  }
  await assert.rejects(receiveLearningTransfer(KEY, { ...options, receiverToken,
    fetchImpl: async () => new Response('<html>private stacktrace</html>', { status: 500 }) }), error => !/stacktrace/u.test(error.message));
  await assert.rejects(receiveLearningTransfer(KEY, { ...options, receiverToken,
    fetchImpl: async () => response({ error: { message: 'x'.repeat(501) } }, 500) }), error => error.message.length < 501);
});

test('a bounded response reader rejects announced or streamed oversized JSON', async () => {
  await assert.rejects(createLearningTransfer(backup(), { ...options,
    fetchImpl: async () => response({ expiresAt: EXPIRES }, 200, { 'Content-Length': '10000000' }) }), /読み取れません/u);
  await assert.rejects(createLearningTransfer(backup(), { ...options,
    fetchImpl: async () => response({ expiresAt: EXPIRES, extra: 'x'.repeat(9000) }) }), /読み取れません/u);
});

test('availability only returns true for the configured endpoint and expected response', async () => {
  assert.equal(await learningTransferAvailable({ fetchImpl: async (_, init) => { assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); return response({ available: true }); } }), true);
  assert.equal(await learningTransferAvailable({ fetchImpl: async () => response({ available: false }, 503) }), false);
  assert.equal(await learningTransferAvailable({ fetchImpl: async () => response({}) }), false);
  assert.equal(await learningTransferAvailable({ fetchImpl: async () => { throw new TypeError('offline'); } }), false);
});

test('aborted requests and invalid completion receipts leave local history outside this helper untouched', async () => {
  const fetchImpl = async (_, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }));
  await assert.rejects(receiveLearningTransfer(KEY, { ...options, fetchImpl, timeoutMs: 5 }), /時間がかかっています/u);
  for (const receipt of [null, { lookupHash: 'wrong', receiverToken: makeReceiverToken(options) }, { lookupHash: '0'.repeat(64), receiverToken: 'short' }]) {
    await assert.rejects(completeLearningTransfer(receipt, { fetchImpl: async () => { throw new Error('must not fetch'); } }), /読み取れません/u);
  }
  await assert.rejects(completeLearningTransfer({ lookupHash: '0'.repeat(64), receiverToken: makeReceiverToken(options) },
    { fetchImpl: async () => response({ completed: false }) }), /読み取れません/u);
});
