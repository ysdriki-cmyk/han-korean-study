import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEARNING_STORAGE_KEYS as KEYS, LEARNING_RESTORE_UNDO_KEY as UNDO, MAX_BACKUP_BYTES,
  createLearningBackup, parseLearningBackup, stringifyLearningBackup, summarizeLearningBackup,
  prepareLearningRestore, applyLearningRestore, undoLearningRestore, hasLearningRestoreUndo,
} from '../dist/assets/learning-backup.js';
import { getRecord } from '../dist/assets/learning.js';
import { restorePracticePreferences } from '../dist/assets/practice.js';
import { restoreLearningRecords } from '../dist/assets/decks.js';
import { normalizeConversationFilters } from '../dist/assets/conversation-filters.js';

const OLD = '2026-10-01T01:00:00.000Z', RECENT = '2026-10-04T01:00:00.000Z', NOW = '2026-11-29T01:00:00.000Z';
const ORIGIN = 'https://example.test';
const copy = value => JSON.parse(JSON.stringify(value));
class Storage {
  constructor(entries = {}) { this.values = new Map(Object.entries(entries)); this.reads = []; this.writes = []; this.fail = null; this.ignore = null; }
  get length() { throw new Error('Storage enumeration is forbidden'); }
  key() { throw new Error('Storage enumeration is forbidden'); }
  getItem(key) { this.reads.push(key); return this.values.get(key) ?? null; }
  setItem(key, value) {
    this.writes.push([key, value]);
    if (this.fail?.(key, value)) throw new Error('Quota exceeded');
    if (!this.ignore?.(key, value)) this.values.set(key, String(value));
  }
  removeItem(key) {
    this.writes.push([key, null]);
    if (this.fail?.(key, null)) throw new Error('Storage unavailable');
    if (!this.ignore?.(key, null)) this.values.delete(key);
  }
}
const rawStorage = (records = {}, extra = {}) => new Storage({ [KEYS.learning]: JSON.stringify({ version: 3, records }), ...extra });
const snapshot = storage => createLearningBackup(storage, { now: NOW, origin: ORIGIN });
const backup = (records = {}, extra = {}) => snapshot(rawStorage(records, extra));
const record = extra => ({ ...getRecord({ id: 'kanji:1' }), ...extra });
const event = (at, rating = 'good', correct = true) => ({ at, rating, correct });
const assessment = (events, extra = {}) => ({ rating: events.at(-1)?.rating ?? 'unseen', attempts: events.length,
  correct: events.filter(item => item.correct === true).length, wrong: events.filter(item => item.correct === false).length,
  lastAt: events.at(-1)?.at ?? null, history: events, ...extra });
const values = storage => Object.fromEntries(Object.values(KEYS).map(key => [key, storage.getItem(key)]));
const planFor = (storage, incoming, options) => prepareLearningRestore(snapshot(storage), incoming, options);
// Exercise the app's startup readers and savePreferences serializer without a DOM.
function saveAppStartupState(storage) {
  const read = key => { const raw = storage.getItem(key); return raw === null ? null : JSON.parse(raw); };
  const prefs = restorePracticePreferences(read(KEYS.preferences), read('han-hanja:preferences:v3'));
  const saved = read(KEYS.studySets);
  const selected = { kanji: prefs.courses.kanji.scope === 'all' ? 'all' : 'essential', vocabulary: 'all', sentence: 'default:all' };
  const selections = { core: 'default:all', extra: 'all', conversation: '', variation: '' };
  let collection = 'core', filters = {};
  if (saved?.version === 1 && saved.selected && typeof saved.selected === 'object') {
    for (const id of ['kanji', 'vocabulary', 'sentence']) if (typeof saved.selected[id] === 'string') selected[id] = saved.selected[id];
    if (['extra', 'conversation', 'variation'].includes(saved.sentenceCollection)) collection = saved.sentenceCollection;
    for (const id of ['core', 'extra', 'conversation', 'variation']) if (typeof saved.sentenceSelections?.[id] === 'string') selections[id] = saved.sentenceSelections[id];
    filters = normalizeConversationFilters(saved.conversationFilters);
  }
  storage.setItem(KEYS.learning, JSON.stringify({ version: 3, records: restoreLearningRecords(read(KEYS.learning)) }));
  storage.setItem(KEYS.preferences, JSON.stringify(prefs));
  storage.setItem(KEYS.studySets, JSON.stringify({ version: 1, selected, sentenceCollection: collection,
    sentenceSelections: { ...selections, [collection]: selected.sentence }, conversationFilters: filters }));
}

test('export reads only the explicit personal whitelist and does not copy caches or credentials', () => {
  const storage = rawStorage({ 'kanji:1': record({ password: 'embedded-secret', assessments: { read: assessment([event(OLD)], { accessToken: 'nested-secret' }) } }) }, {
    auth: 'private-token', 'han-hanja:cache:v4': 'public-cards',
    [KEYS.preferences]: JSON.stringify({ ...restorePracticePreferences(null), refreshToken: 'settings-secret' }),
    [KEYS.studySets]: JSON.stringify({ version: 1, selected: { kanji: 'essential' }, cookie: 'sets-secret' }),
    'han-hanja:learning:v2': 'broken legacy must not be read', 'han-hanja:preferences:v3': 'broken legacy must not be read',
  });
  const exported = snapshot(storage), text = stringifyLearningBackup(exported);
  assert.deepEqual(new Set(storage.reads), new Set(Object.values(KEYS)));
  assert.deepEqual(storage.writes, []);
  assert.doesNotMatch(text, /secret|private-token|public-cards|password|Token|cookie/u);
  assert.equal(exported.data.learning.records['kanji:1'].assessments.read.attempts, 1);
  assert.deepEqual(parseLearningBackup(text), exported);
});

test('exact namespaced IDs survive, including unavailable courses, punctuation and distinct Unicode', () => {
  const ids = ['kanji:a:b/1', 'vocabulary:unknown-教材', 'sentence:conversation:404', 'kanji:é', 'kanji:e\u0301'];
  const exported = backup(Object.fromEntries(ids.map(id => [id, record({ updatedAt: OLD })])));
  assert.deepEqual(Object.keys(parseLearningBackup(stringifyLearningBackup(exported)).data.learning.records), ids);
  assert.equal(summarizeLearningBackup(exported).recordCount, ids.length);
});

test('current normalized app settings, variation selections, ranks and both modes round-trip together', () => {
  const preferences = restorePracticePreferences(null);
  preferences.deckId = 'sentence';
  preferences.courses.sentence = { ...preferences.courses.sentence, mode: 'write', limit: 'all', ratings: ['again', 'unseen'], includeDue: false };
  preferences.commonPractice = { ratings: ['good'], limit: '20', shuffle: false, includeDue: true, recentMistakesDays: 14, excludeRecentDays: 7, reviewDays: 30 };
  const sets = { version: 1, selected: { kanji: 'essential', vocabulary: 'custom:sheet:future', sentence: 'variation:eat' },
    sentenceCollection: 'variation', sentenceSelections: { core: 'default:all', extra: 'all', conversation: 'conversation:hello', variation: 'variation:eat' },
    conversationFilters: { speechStyle: '丁寧', audience: '', priority: '基本', role: '店員', speaker: 'A', wordTag: '食事' } };
  const source = backup({ 'sentence:var_eat_001': record({ rank: 'read2', updatedAt: RECENT, assessments: {
    read: assessment([event(OLD)]), write: assessment([event(RECENT, 'solid')], { dueAt: NOW, intervalDays: 56 }),
  } }) }, { [KEYS.preferences]: JSON.stringify(preferences), [KEYS.studySets]: JSON.stringify(sets) });
  const parsed = parseLearningBackup(stringifyLearningBackup(source));
  assert.deepEqual(parsed, source);
  assert.deepEqual(parsed.data.preferences, preferences);
  assert.deepEqual(parsed.data.studySets, sets);
  const storage = rawStorage();
  const plan = planFor(storage, parsed, { includeSettings: true });
  assert.deepEqual(plan.summary.warnings, []);
  applyLearningRestore(storage, plan);
  assert.deepEqual(snapshot(storage).data, parsed.data);
  assert.deepEqual(summarizeLearningBackup(parsed), { recordCount: 1, readCount: 1, writeCount: 1, exportedAt: NOW,
    sourceOrigin: ORIGIN, hasPreferences: true, hasStudySets: true });
});

test('read-only legacy migration preserves known counts and dates without inventing attempts', () => {
  const storage = new Storage({
    'han-hanja:progress:v1': JSON.stringify({ 'ko-han:17': { status: 'review', reviewedAt: OLD }, 'han-ko:17': { status: 'mastered', right: 4, wrong: 1 }, 'ko-han:18': 'mastered' }),
    'han-hanja:preferences:v3': JSON.stringify({ courses: { kanji: { libraryDirection: 'han-ko' } } }),
  });
  const exported = snapshot(storage), records = exported.data.learning.records;
  assert.equal(records['kanji:17'].rank, 'manji');
  assert.deepEqual(records['kanji:17'].attempts['ko-han'], { right: 0, wrong: 0, lastAt: OLD });
  assert.deepEqual(records['kanji:17'].attempts['han-ko'], { right: 4, wrong: 1, lastAt: null });
  assert.equal(records['kanji:18'].updatedAt, null);
  assert.equal(records['kanji:18'].attempts['ko-han'].right, 0);
  assert.equal(exported.data.preferences.version, 4);
  assert.equal(exported.data.preferences.courses.kanji.libraryDirection, 'han-ko');
  assert.equal(storage.writes.length, 0);
  const v2 = new Storage({ 'han-hanja:learning:v2': JSON.stringify({ version: 2, records: { 'a:1': record({ rank: 'mastered', updatedAt: OLD }) } }) });
  assert.equal(snapshot(v2).data.learning.records['kanji:a:1'].updatedAt, OLD);
  assert.ok(!v2.reads.includes('han-hanja:progress:v1'));
});

test('schema rejects foreign, malformed, unsupported and oversized imports without storage access', () => {
  const valid = backup({ 'kanji:1': record({ assessments: { read: assessment([event(OLD)]) } }) });
  const invalid = [];
  for (const mutate of [
    value => { value.format = 'foreign'; }, value => { value.version = 2; }, value => { value.data.learning.version = 99; },
    value => { value.data.learning.records = []; }, value => { value.data.learning.records = { other: record({}) }; },
    value => { value.data.learning.records['kanji:1'] = {}; },
    value => { value.data.learning.records['kanji:1'].attempts['ko-han'].right = -1; },
    value => { value.data.learning.records['kanji:1'].updatedAt = 'tomorrow'; },
    value => { value.data.learning.records['kanji:1'].updatedAt = '2026-02-31T00:00:00Z'; },
    value => { value.data.learning.records['kanji:1'].assessments.read.history[0].correct = 'yes'; },
    value => { value.data.learning.records['kanji:1'].assessments.read.history[0].at = null; },
    value => { value.data.learning.records['kanji:1'].assessments.read.rating = 'mastered'; },
    value => { value.data.preferences = { version: 3, courses: {} }; },
    value => { value.data.studySets = { version: 1, selected: { kanji: [] } }; },
    value => { delete value.data.preferences; }, value => { value.sourceOrigin = 'https://user:password@example.test'; },
    value => { value.sourceOrigin = 'https://example.test/path'; }, value => { value.data.credentials = 'token'; },
  ]) { const changed = copy(valid); mutate(changed); invalid.push(JSON.stringify(changed)); }
  for (const value of ['', 'null', '[]', '{}', '{', ...invalid]) assert.throws(() => parseLearningBackup(value), /バックアップ/u);
  assert.throws(() => parseLearningBackup(' '.repeat(MAX_BACKUP_BYTES + 1)), /10MB/u);
});

test('invalid current state is never quietly exported as an empty backup', () => {
  for (const value of ['{', 'null', '{"version":3,"records":[]}', '{"version":4,"records":{}}']) {
    const storage = new Storage({ [KEYS.learning]: value });
    if (value === 'null') continue; // A historical JSON null means no current record, as in app startup.
    assert.throws(() => snapshot(storage), /バックアップ/u);
    assert.equal(storage.writes.length, 0);
  }
});

test('merge keeps the latest meaningful assessment independently for each mode and saved due dates', () => {
  const current = backup({ 'kanji:1': record({ updatedAt: NOW, assessments: {
    read: assessment([event(OLD, 'again', false)], { rating: 'solid', ratingEditedAt: NOW, dueAt: '2026-12-20T00:00:00.000Z', intervalDays: 80 }),
    write: assessment([event(OLD, 'again', false)], { dueAt: '2026-10-03T00:00:00.000Z', intervalDays: 2 }),
  } }) });
  const incoming = backup({ 'kanji:1': record({ updatedAt: RECENT, assessments: {
    read: assessment([event(RECENT, 'good')], { dueAt: '2026-10-09T00:00:00.000Z', intervalDays: 5 }),
    write: assessment([event(RECENT, 'good')], { dueAt: '2026-10-11T00:00:00.000Z', intervalDays: 7 }),
  } }) });
  const plan = prepareLearningRestore(current, incoming), merged = plan.backup.data.learning.records['kanji:1'];
  assert.equal(merged.assessments.read.rating, 'solid');
  assert.equal(merged.assessments.read.dueAt, '2026-12-20T00:00:00.000Z');
  assert.equal(merged.assessments.read.intervalDays, 80);
  assert.equal(merged.assessments.read.lastAt, RECENT);
  assert.equal(merged.assessments.write.rating, 'good');
  assert.equal(merged.assessments.write.dueAt, '2026-10-11T00:00:00.000Z');
  assert.equal(merged.assessments.read.history.length, 2);
  assert.equal(plan.summary.updated, 1);
  assert.equal(plan.summary.readCount, 1);
  assert.equal(plan.summary.writeCount, 1);
});

test('merge deduplicates overlapping attempts, incorporates distinct events, and remains idempotent', () => {
  const common = event(OLD), newer = event(RECENT, 'again', false), newest = event(NOW, 'solid');
  const current = backup({ 'vocabulary:1': record({ assessments: { read: assessment([common, newer], { attempts: 7, correct: 3, wrong: 2 }) } }) });
  const incoming = backup({ 'vocabulary:1': record({ assessments: { read: assessment([common, newest], { attempts: 6, correct: 4, wrong: 1 }) } }), 'sentence:missing': record({ rank: 'mastered' }) });
  const merged = prepareLearningRestore(current, incoming), read = merged.backup.data.learning.records['vocabulary:1'].assessments.read;
  assert.deepEqual(read.history.map(value => value.at), [OLD, RECENT, NOW]);
  assert.equal(read.attempts, 8); // Three known events plus max(5,4) untracked attempts.
  assert.equal(read.correct, 4);
  assert.equal(read.wrong, 2);
  assert.equal(merged.summary.added, 1);
  for (const source of [incoming, current, merged.backup]) assert.deepEqual(prepareLearningRestore(merged.backup, source).backup.data, merged.backup.data);
});

test('confidence revisions update the same attempt and duplicate same-millisecond attempts keep max multiplicity', () => {
  const initial = event(OLD, 'again', false), revised = event(OLD, 'solid', false);
  const current = backup({ 'kanji:1': record({ assessments: { read: assessment([initial, initial]) } }) });
  const incoming = backup({ 'kanji:1': record({ assessments: { read: assessment([revised, revised], { ratingEditedAt: RECENT }) } }) });
  const plan = prepareLearningRestore(current, incoming), result = plan.backup.data.learning.records['kanji:1'].assessments.read;
  assert.equal(result.history.length, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.wrong, 2);
  assert.ok(result.history.every(item => item.rating === 'solid'));
  assert.deepEqual(prepareLearningRestore(plan.backup, incoming).backup.data, plan.backup.data);
});

test('undated legacy counters use conservative maximum and never fabricate history or review dates', () => {
  const current = backup({ 'kanji:1': record({ attempts: { 'ko-han': { right: 8, wrong: 2, lastAt: null } }, assessments: { read: { rating: 'good', attempts: 5 } } }) });
  const incoming = backup({ 'kanji:1': record({ attempts: { 'ko-han': { right: 6, wrong: 4, lastAt: null } }, assessments: { read: { rating: 'solid', attempts: 3 } } }) });
  const merged = prepareLearningRestore(current, incoming), result = merged.backup.data.learning.records['kanji:1'];
  assert.deepEqual(result.attempts['ko-han'], { right: 8, wrong: 4, lastAt: null });
  assert.equal(result.assessments.read.attempts, 5);
  assert.equal(result.assessments.read.rating, 'good'); // Undated conflict: destination wins.
  assert.equal(result.assessments.read.history, undefined);
  assert.equal(result.assessments.read.dueAt, undefined);
  assert.ok(merged.summary.warnings.length);
});

test('default merge keeps destination settings; including settings and replace are explicit', () => {
  const destinationPrefs = JSON.stringify(restorePracticePreferences(null));
  const current = backup({ 'kanji:1': record({}) }, { [KEYS.preferences]: destinationPrefs, [KEYS.studySets]: JSON.stringify({ version: 1, selected: { kanji: 'essential' } }) });
  const incoming = backup({ 'sentence:2': record({}) });
  const merge = prepareLearningRestore(current, incoming);
  assert.deepEqual(merge.backup.data.preferences, current.data.preferences);
  assert.deepEqual(merge.backup.data.studySets, current.data.studySets);
  assert.equal(merge.summary.recordCount, 2);
  const replace = prepareLearningRestore(current, incoming, { strategy: 'replace', includeSettings: true });
  assert.equal(replace.summary.removed, 1);
  assert.equal(replace.summary.recordCount, 1);
  assert.equal(replace.backup.data.preferences, null);
  assert.equal(replace.backup.data.studySets, null);
  assert.deepEqual(current.data.learning.records['kanji:1'], record({}));
});

test('an intentional empty backup parses but empty replace must explicitly confirm clearing', () => {
  const storage = rawStorage({ 'kanji:1': record({}) }), original = values(storage);
  const empty = parseLearningBackup(stringifyLearningBackup(backup()));
  const plan = planFor(storage, empty, { strategy: 'replace' });
  assert.equal(plan.summary.clearsAllRecords, true);
  assert.throws(() => applyLearningRestore(storage, plan), /明示的/u);
  assert.deepEqual(values(storage), original);
  plan.allowEmptyReplace = true;
  assert.equal(applyLearningRestore(storage, plan).success, true);
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.learning)).records, {});
  assert.equal(undoLearningRestore(storage).success, true);
  assert.deepEqual(values(storage), original);
});

test('restore persists the safety snapshot before mutations, verifies writes, and undo survives reload', () => {
  const storage = rawStorage({ 'kanji:1': record({}) }, { auth: 'token', cache: 'public-cache' });
  const original = values(storage), incoming = backup({ 'sentence:2': record({ updatedAt: NOW }) });
  assert.equal(hasLearningRestoreUndo(storage), false);
  assert.equal(applyLearningRestore(storage, planFor(storage, incoming), { now: NOW }).success, true);
  assert.equal(storage.writes[0][0], UNDO);
  const persisted = JSON.parse(storage.getItem(UNDO));
  assert.deepEqual(Object.keys(persisted.before), ['learning', 'preferences', 'studySets']);
  assert.equal(persisted.before.learning, original[KEYS.learning]);
  assert.equal(hasLearningRestoreUndo(storage), true);
  const reloaded = new Storage(Object.fromEntries(storage.values));
  assert.equal(hasLearningRestoreUndo(reloaded), true);
  undoLearningRestore(reloaded);
  assert.deepEqual(values(reloaded), original);
  assert.equal(reloaded.getItem('auth'), 'token');
  assert.equal(reloaded.getItem('cache'), 'public-cache');
  assert.equal(hasLearningRestoreUndo(reloaded), false);
});

test('safety snapshot failure prevents every active mutation, including silent storage failure', () => {
  for (const mode of ['throw', 'silent']) {
    const storage = rawStorage({ 'kanji:1': record({}) }), original = values(storage);
    if (mode === 'throw') storage.fail = key => key === UNDO; else storage.ignore = key => key === UNDO;
    assert.throws(() => applyLearningRestore(storage, planFor(storage, backup({ 'kanji:2': record({}) }))), /安全コピー/u);
    assert.deepEqual(values(storage), original);
    assert.ok(storage.writes.every(([key]) => key === UNDO));
  }
});

test('a failure midway restores all three exact original values and preserves an earlier undo', () => {
  const storage = rawStorage({ 'kanji:1': record({}) }, { [KEYS.preferences]: JSON.stringify(restorePracticePreferences(null)), [KEYS.studySets]: JSON.stringify({ version: 1, selected: { kanji: 'essential' } }), [UNDO]: 'previous safety copy' });
  const original = values(storage);
  let failed = false;
  storage.fail = key => key === KEYS.preferences && !failed && (failed = true);
  const plan = planFor(storage, backup({ 'sentence:2': record({}) }), { strategy: 'replace', includeSettings: true });
  assert.throws(() => applyLearningRestore(storage, plan), error => { assert.equal(error.rollbackFailed, false); return /元の状態に戻しました/u.test(error.message); });
  assert.deepEqual(values(storage), original);
  assert.equal(storage.getItem(UNDO), 'previous safety copy');
});

test('silent active-write failure rolls back and a rollback failure is reported honestly', () => {
  const silent = rawStorage({ 'kanji:1': record({}) }), original = values(silent);
  silent.ignore = key => key === KEYS.learning;
  assert.throws(() => applyLearningRestore(silent, planFor(silent, backup({ 'kanji:2': record({}) }))), /元の状態に戻しました/u);
  assert.deepEqual(values(silent), original);
  const nonDefaultPreferences = restorePracticePreferences(null);
  nonDefaultPreferences.courses.kanji.limit = '20';
  const storage = rawStorage({ 'kanji:1': record({}) }, { [KEYS.preferences]: JSON.stringify(nonDefaultPreferences) });
  const beforeLearning = storage.getItem(KEYS.learning);
  storage.fail = (key, value) => key === KEYS.preferences || (key === KEYS.learning && value === beforeLearning);
  const plan = planFor(storage, backup({ 'sentence:2': record({}) }), { strategy: 'replace', includeSettings: true });
  assert.throws(() => applyLearningRestore(storage, plan), error => { assert.equal(error.rollbackFailed, true); assert.ok(error.failures.some(item => item.key === KEYS.learning)); return /安全コピーは保存/u.test(error.message); });
  assert.ok(storage.getItem(UNDO));
  assert.equal(hasLearningRestoreUndo(storage), false);
});

test('stale preview is rejected; undo refuses subsequent studying or settings changes', () => {
  for (const mutate of [
    storage => { const data = JSON.parse(storage.getItem(KEYS.learning)); data.records['kanji:1'].updatedAt = NOW; storage.setItem(KEYS.learning, JSON.stringify(data)); },
    storage => { const prefs = restorePracticePreferences(null); prefs.courses.kanji.limit = '20'; storage.setItem(KEYS.preferences, JSON.stringify(prefs)); },
    storage => storage.setItem(KEYS.studySets, JSON.stringify({ version: 1, selected: { kanji: 'all' } })),
  ]) {
    const storage = rawStorage({ 'kanji:1': record({}) }), incoming = backup({ 'kanji:2': record({}) });
    const plan = planFor(storage, incoming); mutate(storage);
    assert.throws(() => applyLearningRestore(storage, plan), /確認後/u);
    const freshPlan = planFor(storage, incoming); applyLearningRestore(storage, freshPlan);
    const data = JSON.parse(storage.getItem(KEYS.learning)); data.records['kanji:later-study'] = record({ updatedAt: NOW }); storage.setItem(KEYS.learning, JSON.stringify(data));
    assert.equal(hasLearningRestoreUndo(storage), false);
    const later = values(storage);
    assert.throws(() => undoLearningRestore(storage), /変わった/u);
    assert.deepEqual(values(storage), later);
  }
});

test('harmless JSON reserialization permits undo but settings changes after import do not', () => {
  const storage = rawStorage({ 'kanji:1': record({}) }), original = values(storage);
  applyLearningRestore(storage, planFor(storage, backup({ 'kanji:2': record({}) })));
  const data = JSON.parse(storage.getItem(KEYS.learning));
  storage.setItem(KEYS.learning, JSON.stringify({ records: data.records, version: data.version }, null, 2));
  assert.equal(hasLearningRestoreUndo(storage), true);
  undoLearningRestore(storage);
  assert.deepEqual(values(storage), original);
  applyLearningRestore(storage, planFor(storage, backup({ 'kanji:2': record({}) })));
  storage.setItem(KEYS.studySets, JSON.stringify({ version: 1, selected: { kanji: 'all' } }));
  assert.equal(hasLearningRestoreUndo(storage), false);
  assert.throws(() => undoLearningRestore(storage), /変わった/u);
});

test('undo survives repeated startup normalization of partial records, preferences and empty conversation filters', () => {
  const storage = rawStorage({ 'kanji:before': record({ rank: 'mastered' }) });
  const before = values(storage);
  const incoming = backup({ 'sentence:future': { rank: 'fair', assessments: { read: { rating: 'unsure' } } } }, {
    [KEYS.preferences]: JSON.stringify({ version: 4, deckId: 'sentence', courses: { sentence: { mode: 'write' } } }),
    [KEYS.studySets]: JSON.stringify({ version: 1, selected: { sentence: 'conversation:hello' }, conversationFilters: {} }),
  });
  applyLearningRestore(storage, planFor(storage, incoming, { strategy: 'replace', includeSettings: true }));
  for (let reload = 0; reload < 3; reload += 1) {
    saveAppStartupState(storage);
    assert.equal(hasLearningRestoreUndo(storage), true);
  }
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.studySets)).conversationFilters,
    { speechStyle: '', audience: '', priority: '', role: '', speaker: '', wordTag: '' });
  undoLearningRestore(storage);
  assert.deepEqual(values(storage), before);
});

test('undo permits startup defaults from null settings, including the app legacy-preference fallback', () => {
  for (const legacy of [null, { courses: { kanji: { libraryDirection: 'han-ko' } } }]) {
    const originalPrefs = restorePracticePreferences(null);
    originalPrefs.courses.kanji.limit = '20';
    const storage = rawStorage({ 'kanji:before': record({}) }, { [KEYS.preferences]: JSON.stringify(originalPrefs),
      ...(legacy ? { 'han-hanja:preferences:v3': JSON.stringify(legacy) } : {}) });
    const before = values(storage);
    applyLearningRestore(storage, planFor(storage, backup({ 'kanji:after': { rank: 'fair' } }), { strategy: 'replace', includeSettings: true }));
    assert.equal(storage.getItem(KEYS.preferences), null);
    assert.equal(storage.getItem(KEYS.studySets), null);
    for (let reload = 0; reload < 3; reload += 1) {
      saveAppStartupState(storage);
      assert.equal(hasLearningRestoreUndo(storage), true);
    }
    if (legacy) assert.equal(JSON.parse(storage.getItem(KEYS.preferences)).courses.kanji.libraryDirection, 'han-ko');
    undoLearningRestore(storage);
    assert.deepEqual(values(storage), before);
  }
});

test('a preview remains valid across startup default expansion and captures the actual pre-apply state', () => {
  const storage = rawStorage({ 'kanji:before': { rank: 'fair' } }, {
    [KEYS.preferences]: JSON.stringify({ version: 4, courses: {} }),
    [KEYS.studySets]: JSON.stringify({ version: 1, selected: {}, conversationFilters: {} }),
  });
  const plan = planFor(storage, backup({ 'sentence:after': { rank: 'mastered' } }));
  saveAppStartupState(storage);
  const beforeApply = values(storage);
  assert.equal(applyLearningRestore(storage, plan).success, true);
  undoLearningRestore(storage);
  assert.deepEqual(values(storage), beforeApply);
});

test('normalized undo and preview guards still reject actual attempts, ratings, schedules and setting selections', () => {
  const prefs = restorePracticePreferences(null);
  const storage = rawStorage({ 'kanji:before': record({}) });
  const incoming = backup({ 'kanji:after': record({ assessments: { read: assessment([event(OLD)], { dueAt: NOW, intervalDays: 59 }) } }) }, {
    [KEYS.preferences]: JSON.stringify(prefs),
    [KEYS.studySets]: JSON.stringify({ version: 1, selected: { kanji: 'essential', vocabulary: 'all', sentence: 'default:all' }, conversationFilters: {} }),
  });
  applyLearningRestore(storage, planFor(storage, incoming, { strategy: 'replace', includeSettings: true }));
  saveAppStartupState(storage);
  for (const [key, mutate] of [
    [KEYS.learning, value => { value.records['kanji:after'].assessments.read.rating = 'again'; }],
    [KEYS.learning, value => { value.records['kanji:after'].assessments.read.attempts += 1; }],
    [KEYS.learning, value => { value.records['kanji:after'].assessments.read.dueAt = RECENT; }],
    [KEYS.preferences, value => { value.courses.kanji.limit = '20'; }],
    [KEYS.preferences, value => { value.courses.kanji.mode = 'read'; }],
    [KEYS.studySets, value => { value.selected.kanji = 'all'; }],
    [KEYS.studySets, value => { value.sentenceCollection = 'variation'; }],
    [KEYS.studySets, value => { value.sentenceSelections.variation = 'variation:eat'; }],
    [KEYS.studySets, value => { value.conversationFilters.role = '店員'; }],
  ]) {
    const changed = new Storage(Object.fromEntries(storage.values));
    const preview = planFor(changed, incoming);
    const value = JSON.parse(changed.getItem(key)); mutate(value); changed.setItem(key, JSON.stringify(value));
    const afterChange = values(changed);
    assert.equal(hasLearningRestoreUndo(changed), false);
    assert.throws(() => undoLearningRestore(changed), /変わった/u);
    assert.throws(() => applyLearningRestore(changed, preview), /確認後|バックアップ/u);
    assert.deepEqual(values(changed), afterChange);
  }
});

test('undo failure rolls back to the imported state and reports a failed rollback separately', () => {
  for (const failRollback of [false, true]) {
    const prefs = JSON.stringify(restorePracticePreferences(null));
    const storage = rawStorage({ 'kanji:1': record({}) }, { [KEYS.preferences]: prefs });
    const before = values(storage);
    applyLearningRestore(storage, planFor(storage, backup({ 'sentence:2': record({}) }), { strategy: 'replace', includeSettings: true }));
    const after = values(storage);
    storage.fail = (key, value) => (key === KEYS.preferences && value === prefs)
      || (failRollback && key === KEYS.learning && value === after[KEYS.learning]);
    assert.throws(() => undoLearningRestore(storage), error => {
      assert.equal(error.rollbackFailed, failRollback);
      return failRollback ? /安全コピー/u.test(error.message) : /取り込み後の状態に戻しました/u.test(error.message);
    });
    if (!failRollback) {
      assert.deepEqual(values(storage), after);
      assert.equal(hasLearningRestoreUndo(storage), true);
    } else {
      assert.equal(storage.getItem(KEYS.learning), before[KEYS.learning]);
      assert.ok(storage.getItem(UNDO));
      assert.equal(hasLearningRestoreUndo(storage), false);
    }
  }
});
