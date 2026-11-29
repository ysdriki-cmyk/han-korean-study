import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleLearningTransfer, cleanupExpiredTransfers, TRANSFER_TTL_MS, MAX_REQUEST_BYTES, CIPHER_CHUNK_CHARS, MAX_ACTIVE_TRANSFERS, MAX_ACTIVE_CIPHER_CHARS } from '../functions/_lib/learning-transfer.js';
import {createLearningTransfer,receiveLearningTransfer,completeLearningTransfer,makeReceiverToken} from '../dist/assets/learning-transfer.js';
import {createLearningBackup,prepareLearningRestore,applyLearningRestore,LEARNING_STORAGE_KEYS} from '../dist/assets/learning-backup.js';
import {TRANSFER_SCHEMA_STATEMENTS} from '../functions/_lib/learning-transfer-schema.js';

const ORIGIN = 'https://study.example', NOW = Date.parse('2026-11-29T00:00:00Z');
const HASH = 'a'.repeat(64), RECEIVER = Buffer.alloc(32, 5).toString('base64url'), OTHER = Buffer.alloc(32, 6).toString('base64url');
const envelope = bytes => ({ version: 1, iv: Buffer.alloc(12, 7).toString('base64url'), ciphertext: Buffer.alloc(bytes ?? 55, 8).toString('base64url') });
function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0001_learning_transfers.sql', import.meta.url), 'utf8'));
  class Statement {
    constructor(sql) { this.sql = sql; this.values = []; }
    bind(...values) { const copy = new Statement(this.sql); copy.values = values; return copy; }
    async all() { const rows = sqlite.prepare(this.sql).all(...this.values); return { results: rows, meta: { changes: sqlite.prepare('SELECT changes() AS count').get().count } }; }
    async first() { return sqlite.prepare(this.sql).get(...this.values) ?? null; }
  }
  return { sqlite, prepare: sql => new Statement(sql), async batch(statements) {
    sqlite.exec('BEGIN');
    try { const results = []; for (const statement of statements) results.push(await statement.all()); sqlite.exec('COMMIT'); return results; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
}
function setup() {
  const db = database(); let time = NOW;
  const send = async (body, { method = 'POST', origin = ORIGIN, site = 'same-origin', ip = '192.0.2.1', type = 'application/json', raw, headers = {}, env = { LEARNING_TRANSFER_DB: db } } = {}) => {
    const request = new Request(`${ORIGIN}/api/learning-transfer`, { method,
      headers: { ...(origin === null ? {} : { Origin: origin }), ...(site === null ? {} : { 'Sec-Fetch-Site': site }), ...(ip === null ? {} : { 'CF-Connecting-IP': ip }), ...(type === null ? {} : { 'Content-Type': type }), ...headers },
      ...(method === 'GET' || method === 'HEAD' ? {} : { body: raw ?? JSON.stringify(body) }) });
    const response = await handleLearningTransfer({ request, env }, { now: () => time });
    return { response, status: response.status, value: await response.json() };
  };
  return { db, send, setTime: value => { time = value; }, rows: table => db.sqlite.prepare(`SELECT * FROM ${table}`).all() };
}
const create = (send, lookupHash = HASH, payload = envelope(), options) => send({ action: 'create', lookupHash, payload }, options);
const claim = (send, receiverToken = RECEIVER, lookupHash = HASH, options) => send({ action: 'claim', lookupHash, receiverToken }, options);
const complete = (send, receiverToken = RECEIVER, lookupHash = HASH, options) => send({ action: 'complete', lookupHash, receiverToken }, options);

test('encrypted envelope transfers once, retries on the same receiver, and completion is idempotent', async () => {
  const { send, rows } = setup(); const payload = envelope();
  assert.deepEqual((await send(null, { method: 'GET' })).value, { available: true });
  const created = await create(send, HASH, payload);
  assert.equal(created.status, 200);
  assert.equal(created.value.expiresAt, new Date(NOW + TRANSFER_TTL_MS).toISOString());
  const first = await claim(send); assert.equal(first.status, 200); assert.deepEqual(first.value.payload, payload);
  assert.deepEqual((await claim(send)).value, first.value);
  assert.equal((await claim(send, OTHER)).status, 410);
  assert.equal((await complete(send, OTHER)).status, 410);
  assert.equal((await complete(send)).status, 200);
  assert.equal(rows('learning_transfer_chunks').length, 0);
  assert.equal((await claim(send)).status, 410);
  assert.deepEqual((await complete(send)).value, { completed: true });
  const stored = rows('learning_transfers')[0];
  assert.equal(stored.payload_chars, 0); assert.ok(stored.receiver_hash);
  assert.notEqual(stored.receiver_hash, RECEIVER);
  assert.ok(!JSON.stringify(stored).includes(RECEIVER));
});

test('claim and completion statements use transactions; two simultaneous receivers cannot both claim', async () => {
  const { send, db } = setup(); await create(send);
  // D1 serializes batches; model two queued requests while retaining real SQL conditions.
  let queue = Promise.resolve(); const original = db.batch.bind(db);
  db.batch = statements => { const result = queue.then(() => original(statements)); queue = result.catch(() => {}); return result; };
  const attempts = await Promise.all([claim(send), claim(send, OTHER)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 410]);
});

test('30-minute expiry is enforced at the boundary and cleanup cascades chunks', async () => {
  const { send, setTime, rows, db } = setup(); await create(send);
  setTime(NOW + TRANSFER_TTL_MS - 1); assert.equal((await claim(send)).status, 200);
  setTime(NOW + TRANSFER_TTL_MS); assert.equal((await claim(send)).status, 410);
  assert.equal(rows('learning_transfers').length, 0); assert.equal(rows('learning_transfer_chunks').length, 0);
  await db.prepare('INSERT INTO learning_transfer_rate_limits VALUES(?,1,?)').bind('expired', NOW).all();
  await cleanupExpiredTransfers(db, NOW + 1);
  assert.equal(rows('learning_transfer_rate_limits').some(row => row.bucket_key === 'expired'), false);
});

test('large encrypted payload chunks round-trip and duplicate create cannot modify the first envelope', async () => {
  const { send, rows } = setup();
  const payload = envelope(CIPHER_CHUNK_CHARS + 42);
  assert.equal((await create(send, HASH, payload)).status, 200);
  assert.ok(rows('learning_transfer_chunks').length > 1);
  assert.ok(rows('learning_transfer_chunks').every(row => row.ciphertext.length <= CIPHER_CHUNK_CHARS));
  assert.equal((await create(send, HASH, envelope(900))).status, 409);
  assert.deepEqual((await claim(send)).value.payload, payload);
});

test('same-origin mutations and JSON-only transport reject cross-site, null origins and unsupported methods', async () => {
  const { send, rows } = setup();
  for (const options of [{ origin: 'https://evil.example' }, { origin: null }, { origin: 'null' }, { site: 'cross-site' }, { site: 'same-site' }]) assert.equal((await create(send, HASH, envelope(), options)).status, 403);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', null]) assert.equal((await create(send, HASH, envelope(), { type })).status, 415);
  const method = await send({}, { method: 'PUT' }); assert.equal(method.status, 405); assert.equal(method.response.headers.get('Allow'), 'GET, POST');
  assert.equal(rows('learning_transfers').length, 0); assert.equal(rows('learning_transfer_rate_limits').length, 0);
});

test('malformed, unsupported, secret-bearing and noncanonical envelopes are rejected before storage', async () => {
  const { send, rows } = setup();
  for (const body of [null, [], {}, { action: 'other', lookupHash: HASH },
    { action: 'claim', lookupHash: HASH.toUpperCase(), receiverToken: RECEIVER },
    { action: 'claim', lookupHash: HASH, receiverToken: 'abc' },
    { action: 'claim', lookupHash: HASH, receiverToken: `${RECEIVER}=` },
    { action: 'create', lookupHash: HASH, payload: { ...envelope(), version: 2 } },
    { action: 'create', lookupHash: HASH, payload: { ...envelope(), iv: 'abc' } },
    { action: 'create', lookupHash: HASH, payload: { ...envelope(), ciphertext: 'A'.repeat(20) + 'AB' } },
    { action: 'create', lookupHash: HASH, payload: { ...envelope(), password: 'secret' } },
    { action: 'create', lookupHash: HASH, payload: envelope(), password: 'secret' }]) assert.equal((await send(body)).status, 400, JSON.stringify(body));
  assert.equal((await send({}, { raw: '{' })).status, 400);
  assert.equal(rows('learning_transfers').length, 0); assert.equal(rows('learning_transfer_rate_limits').length, 0);
});

test('declared and streamed request limits prevent oversized JSON before any database writes', async () => {
  const { send, db, rows } = setup();
  assert.equal((await create(send, HASH, envelope(), { headers: { 'Content-Length': String(MAX_REQUEST_BYTES + 1) } })).status, 413);
  const request = new Request(`${ORIGIN}/api/learning-transfer`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, duplex: 'half',
    body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(MAX_REQUEST_BYTES)); controller.enqueue(new Uint8Array(1)); controller.close(); } }) });
  const response = await handleLearningTransfer({ request, env: { LEARNING_TRANSFER_DB: db } });
  assert.equal(response.status, 413); assert.equal(rows('learning_transfer_rate_limits').length, 0);
});

test('create and receive limits use persistent hashed-IP buckets and reset only after their windows', async () => {
  const { send, rows, setTime } = setup();
  for (let index = 0; index < 5; index += 1) assert.equal((await create(send, index.toString(16).padStart(64, '0'))).status, 200);
  assert.equal((await create(send, 'b'.repeat(64))).status, 429);
  assert.equal((await create(send, 'b'.repeat(64), envelope(), { ip: '192.0.2.2' })).status, 200);
  for (let index = 0; index < 20; index += 1) assert.equal((await claim(send, RECEIVER, 'f'.repeat(64))).status, 410);
  assert.equal((await claim(send, RECEIVER, 'f'.repeat(64))).status, 429);
  assert.ok(!JSON.stringify(rows('learning_transfer_rate_limits')).includes('192.0.2.1'));
  setTime(NOW + 5 * 60 * 1000); assert.equal((await claim(send, RECEIVER, 'f'.repeat(64))).status, 410);
  assert.equal((await create(send, 'c'.repeat(64))).status, 429);
  setTime(NOW + TRANSFER_TTL_MS); assert.equal((await create(send, 'c'.repeat(64))).status, 200);
});

test('global capacity and byte budgets are atomically checked; refusal never leaves orphan chunks', async () => {
  for (const mode of ['count', 'size']) {
    const { send, db, rows } = setup();
    const count = mode === 'count' ? MAX_ACTIVE_TRANSFERS : 1;
    for (let index = 0; index < count; index += 1) await db.prepare('INSERT INTO learning_transfers VALUES(?,1,?,?, ?,?,?,NULL,NULL)').bind(index.toString(16).padStart(64, '0'), envelope().iv, mode === 'size' ? MAX_ACTIVE_CIPHER_CHARS : 22, NOW, NOW + TRANSFER_TTL_MS, `seed${index}`).all();
    assert.equal((await create(send, HASH)).status, 429);
    assert.equal(rows('learning_transfers').length, count); assert.equal(rows('learning_transfer_chunks').length, 0);
  }
});

test('missing binding, schema problems and storage failures are safe, uncached and do not reveal internals', async () => {
  const { send, db } = setup();
  const missing = await send(null, { method: 'GET', env: {} }); assert.equal(missing.status, 503); assert.equal(missing.value.available, false);
  db.sqlite.exec('DROP TABLE learning_transfer_chunks');
  db.batch=async()=>{throw new Error('private database failure learning_transfer_chunks');};
  const failed = await create(send); assert.equal(failed.status, 503);
  assert.ok(!JSON.stringify(failed.value).includes('learning_transfer_chunks'));
  assert.ok(failed.response.headers.get('Cache-Control').includes('no-store'));
  assert.equal(failed.response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM learning_transfers').get().n, 0);
});

test('a newly bound database creates its own additive schema and preserves existing tables on later checks', async () => {
  const {send,db}=setup();
  db.sqlite.exec('DROP TABLE learning_transfer_chunks; DROP TABLE learning_transfers; DROP TABLE learning_transfer_rate_limits; CREATE TABLE unrelated_keep(value TEXT); INSERT INTO unrelated_keep VALUES(\'keep\');');
  assert.equal((await send(null,{method:'GET'})).status,200);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'learning_transfer%'").get().n,3);
  assert.equal((await create(send)).status,200);
  assert.equal((await send(null,{method:'GET'})).status,200);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM learning_transfers').get().n,1);
  assert.equal(db.sqlite.prepare('SELECT value FROM unrelated_keep').get().value,'keep');
  const migration=readFileSync(new URL('../cloudflare/migrations/0001_learning_transfers.sql',import.meta.url),'utf8').split('\n').filter(line=>!line.trimStart().startsWith('--')).join('\n').split(';').map(sql=>sql.trim()).filter(sql=>sql&&!sql.startsWith('PRAGMA'));
  assert.deepEqual(TRANSFER_SCHEMA_STATEMENTS,migration);
  assert.ok(TRANSFER_SCHEMA_STATEMENTS.every(sql=>/^CREATE (TABLE|INDEX) IF NOT EXISTS/u.test(sql)));
});

test('real encrypted backup transfers through SQL, restores independent ratings and is removed only after local apply', async () => {
  const {send,rows}=setup(),requests=[];
  const fetchImpl=async(url,init)=>{
    assert.equal(url,'/api/learning-transfer');
    const body=JSON.parse(init.body);requests.push(body);
    const result=await send(body);
    return new Response(JSON.stringify(result.value),{status:result.status,headers:result.response.headers});
  };
  class Storage{
    constructor(initial={}){this.items=new Map(Object.entries(initial));}
    getItem(key){return this.items.get(key)??null;}
    setItem(key,value){this.items.set(key,String(value));}
    removeItem(key){this.items.delete(key);}
  }
  const source=new Storage({[LEARNING_STORAGE_KEYS.learning]:JSON.stringify({version:3,records:{
    'vocabulary:70002':{rank:'fair',assessments:{read:{rating:'good',attempts:1,correct:1,wrong:0,lastAt:new Date(NOW).toISOString(),history:[{rating:'good',correct:true,at:new Date(NOW).toISOString()}]},write:{rating:'again',attempts:1,correct:0,wrong:1}}},
    'sentence:unavailable-id':{rank:'mastered',assessments:{write:{rating:'solid',attempts:2,correct:2,wrong:0}}}
  }})});
  const backup=createLearningBackup(source,{now:NOW}),options={fetchImpl,now:()=>NOW};
  const issued=await createLearningTransfer(backup,options);
  assert.ok(rows('learning_transfer_chunks').length);
  assert.doesNotMatch(JSON.stringify(rows('learning_transfer_chunks')),/vocabulary|70002|mastered|unavailable-id/u);
  assert.ok(!JSON.stringify(rows('learning_transfers')).includes(issued.key));
  const receiverToken=makeReceiverToken();
  const receipt=await receiveLearningTransfer(issued.key,{...options,receiverToken});
  const retry=await receiveLearningTransfer(issued.key,{...options,receiverToken});
  assert.deepEqual(receipt.backup,retry.backup);
  await assert.rejects(receiveLearningTransfer(issued.key,{...options,receiverToken:makeReceiverToken()}),error=>error.status===410);
  const destination=new Storage(),plan=prepareLearningRestore(createLearningBackup(destination,{now:NOW}),receipt.backup);
  assert.equal(plan.summary.recordCount,2);assert.ok(rows('learning_transfer_chunks').length);
  applyLearningRestore(destination,plan,{now:NOW});
  const restored=createLearningBackup(destination,{now:NOW});
  assert.equal(restored.data.learning.records['vocabulary:70002'].assessments.read.rating,'good');
  assert.equal(restored.data.learning.records['vocabulary:70002'].assessments.write.rating,'again');
  assert.equal(restored.data.learning.records['sentence:unavailable-id'].assessments.write.rating,'solid');
  await completeLearningTransfer(receipt,options);await completeLearningTransfer(receipt,options);
  assert.equal(rows('learning_transfer_chunks').length,0);
  await assert.rejects(receiveLearningTransfer(issued.key,{...options,receiverToken}),error=>error.status===410);
  assert.deepEqual(createLearningBackup(source,{now:NOW}),backup);
  assert.ok(!JSON.stringify(requests).includes(issued.key));
});
