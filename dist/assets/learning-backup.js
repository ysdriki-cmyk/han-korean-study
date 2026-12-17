import { getRecord, migrateLegacy, RANKS } from './learning.js';
import { restorePracticePreferences } from './practice.js';
import { normalizeConversationFilters } from './conversation-filters.js';

/** Only personal learning state is read. Content caches and account keys are never enumerated. */
export const LEARNING_STORAGE_KEYS = Object.freeze({
  learning: 'han-hanja:learning:v3', preferences: 'han-hanja:preferences:v4', studySets: 'han-hanja:study-sets:v1',
});
export const LEARNING_RESTORE_UNDO_KEY = 'han-hanja:learning-restore-undo:v1';
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const FORMAT = 'han-korean-study-backup', MODES = ['read', 'write'], DECKS = ['kanji', 'vocabulary', 'sentence'];
const COLLECTIONS = ['core', 'extra', 'conversation', 'variation', 'han-review'];
const FILTER_FIELDS = ['speechStyle', 'audience', 'priority', 'role', 'speaker', 'wordTag'];
const RATINGS = new Set(['hard', 'again', 'unsure', 'good', 'solid', 'unseen']);
const RANK_IDS = new Set(RANKS.map(rank => rank.id));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));
const bytes = value => new TextEncoder().encode(value).length;
const fail = message => { throw new Error(`バックアップ: ${message}`); };
const dateValue = value => {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const [, year, month, day, hour, minute, second] = match.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    && hour < 24 && minute < 60 && second < 60;
};
const at = value => dateValue(value) ? Date.parse(value) : -Infinity;
const canonical = value => JSON.stringify(value, (_, item) => object(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function keys(value, allowed, label, strict) {
  if (!object(value)) fail(`${label}の形式が正しくありません。`);
  if (strict && Object.keys(value).some(key => !allowed.includes(key))) fail(`${label}に未対応の項目があります。`);
}
function optional(value, key, check, target) {
  if (Object.hasOwn(value, key)) {
    if (!check(value[key])) fail(`${key}の値が正しくありません。`);
    target[key] = value[key];
  }
}
const integer = value => Number.isSafeInteger(value) && value >= 0;
const timestamp = value => value === null || dateValue(value);
const boundedText = (limit, empty = true) => value => typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f]/u.test(value) && (empty || Boolean(value.trim()));
function counts(source, fields, strict, label, dates = []) {
  keys(source, [...fields, ...dates], label, strict);
  const result = {};
  for (const field of fields) optional(source, field, integer, result);
  for (const field of dates) optional(source, field, timestamp, result);
  return result;
}
function assessment(source, strict) {
  const allowed = ['rating', 'attempts', 'correct', 'wrong', 'lastAt', 'history', 'dueAt', 'intervalDays', 'ratingEditedAt'];
  keys(source, allowed, '読み書きの記録', strict);
  const result = {};
  optional(source, 'rating', value => RATINGS.has(value), result);
  for (const field of ['attempts', 'correct', 'wrong']) optional(source, field, integer, result);
  for (const field of ['lastAt', 'dueAt', 'ratingEditedAt']) optional(source, field, timestamp, result);
  optional(source, 'intervalDays', value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e6, result);
  if (Object.hasOwn(source, 'history')) {
    if (!Array.isArray(source.history) || source.history.length > 100000) fail('履歴が大きすぎるか、形式が正しくありません。');
    result.history = source.history.map(event => {
      keys(event, ['rating', 'correct', 'at', 'ratingRetained'], '履歴', strict);
      if (!RATINGS.has(event.rating) || ![true, false, null].includes(event.correct) || !dateValue(event.at)) fail('履歴の評価・日時が正しくありません。');
      const item = { rating: event.rating, correct: event.correct, at: event.at };
      optional(event, 'ratingRetained', value => typeof value === 'boolean', item);
      return item;
    });
  }
  if (!Object.keys(result).length) fail('空の読み書きの記録は取り込めません。');
  return result;
}
function record(source, strict) {
  keys(source, ['rank', 'attempts', 'reading', 'writing', 'assessments', 'updatedAt'], '学習記録', strict);
  const result = {};
  optional(source, 'rank', value => RANK_IDS.has(value), result);
  optional(source, 'updatedAt', timestamp, result);
  if (Object.hasOwn(source, 'attempts')) {
    keys(source.attempts, ['ko-han', 'han-ko'], '方向別の回数', strict);
    result.attempts = {};
    for (const direction of ['ko-han', 'han-ko']) if (Object.hasOwn(source.attempts, direction)) {
      result.attempts[direction] = counts(source.attempts[direction], ['right', 'wrong'], strict, '方向別の回数', ['lastAt']);
    }
  }
  for (const field of ['reading', 'writing']) if (Object.hasOwn(source, field)) result[field] = counts(source[field], ['attempts'], strict, field, ['passedAt']);
  if (Object.hasOwn(source, 'assessments')) {
    keys(source.assessments, MODES, '読み書きの記録', strict);
    result.assessments = {};
    for (const mode of MODES) if (Object.hasOwn(source.assessments, mode)) result.assessments[mode] = assessment(source.assessments[mode], strict);
  }
  if (!Object.keys(result).length) fail('空の学習記録は取り込めません。');
  return result;
}
const SETTING_CHECKS = {
  mode: value => MODES.includes(value), sessionType: value => ['practice', 'review'].includes(value),
  reviewDays: value => [0, 1, 7, 30].includes(value), filter: value => ['all', 'review', ...RANK_IDS].includes(value),
  limit: value => ['10', '20', '30', '50', 'all'].includes(value), shuffle: value => typeof value === 'boolean',
  libraryDirection: value => ['ko-han', 'han-ko'].includes(value),
  ratings: value => Array.isArray(value) && value.length <= 6 && value.every(id => RATINGS.has(id)) && new Set(value).size === value.length,
  recentMistakesDays: value => [0, 7, 14, 30, 90].includes(value), excludeRecentDays: value => [0, 3, 7, 14, 30, 90].includes(value),
  scope: value => ['all', 'essential'].includes(value), includeDue: value => typeof value === 'boolean',
};
function settings(source, strict, basic = false) {
  const fields = basic ? ['ratings', 'limit', 'shuffle', 'includeDue', 'recentMistakesDays', 'excludeRecentDays', 'reviewDays'] : Object.keys(SETTING_CHECKS);
  keys(source, fields, '出題設定', strict);
  const result = {};
  for (const field of fields) optional(source, field, SETTING_CHECKS[field], result);
  return result;
}
function preferences(source, strict) {
  if (source === null) return null;
  keys(source, ['version', 'modeDefaultsVersion', 'deckId', 'courses', 'commonPractice'], '設定', strict);
  if (source.version !== 4 || !object(source.courses)) fail('設定のバージョン・形式が正しくありません。');
  const result = { version: 4 };
  optional(source, 'modeDefaultsVersion', value => value === 1, result);
  optional(source, 'deckId', value => DECKS.includes(value), result);
  keys(source.courses, DECKS, '教材ごとの設定', strict);
  result.courses = {};
  for (const deck of DECKS) if (Object.hasOwn(source.courses, deck)) result.courses[deck] = settings(source.courses[deck], strict);
  if (Object.hasOwn(source, 'commonPractice')) result.commonPractice = settings(source.commonPractice, strict, true);
  return result;
}
function stringMap(source, fields, limit, strict, label) {
  keys(source, fields, label, strict);
  const result = {};
  for (const field of fields) optional(source, field, boundedText(limit), result);
  return result;
}
function studySets(source, strict) {
  if (source === null) return null;
  keys(source, ['version', 'selected', 'sentenceCollection', 'sentenceSelections', 'conversationFilters'], '学習セット設定', strict);
  if (source.version !== 1 || !object(source.selected)) fail('学習セット設定のバージョン・形式が正しくありません。');
  const result = { version: 1, selected: stringMap(source.selected, DECKS, 1000, strict, '選択中のセット') };
  optional(source, 'sentenceCollection', value => COLLECTIONS.includes(value), result);
  if (Object.hasOwn(source, 'sentenceSelections')) result.sentenceSelections = stringMap(source.sentenceSelections, COLLECTIONS, 1000, strict, '例文セット');
  if (Object.hasOwn(source, 'conversationFilters')) result.conversationFilters = stringMap(source.conversationFilters, FILTER_FIELDS, 200, strict, '会話の条件');
  return result;
}
function validateBackup(source, strict = true) {
  keys(source, ['format', 'version', 'exportedAt', 'sourceOrigin', 'data'], 'ファイル', strict);
  if (source.format !== FORMAT || source.version !== 1) fail('このアプリの対応するバックアップではありません。');
  if (!dateValue(source.exportedAt)) fail('保存日時が正しくありません。');
  if (!boundedText(2048)(source.sourceOrigin)) fail('保存元が正しくありません。');
  if (source.sourceOrigin !== '') {
    let origin;
    try { origin = new URL(source.sourceOrigin); } catch { fail('保存元が正しくありません。'); }
    if (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password || origin.origin !== source.sourceOrigin) fail('保存元にはサイトのオリジンだけを指定してください。');
  }
  keys(source.data, ['learning', 'preferences', 'studySets'], 'データ', strict);
  keys(source.data.learning, ['version', 'records'], '学習データ', strict);
  if (source.data.learning.version !== 3 || !object(source.data.learning.records)) fail('学習データのバージョン・形式が正しくありません。');
  if (!Object.hasOwn(source.data, 'preferences') || !Object.hasOwn(source.data, 'studySets')) fail('設定の項目がありません。');
  const entries = Object.entries(source.data.learning.records);
  if (entries.length > 50000) fail('記録件数が多すぎます。');
  const records = {};
  for (const [id, value] of entries) {
    if (!/^(kanji|vocabulary|sentence):[^\u0000-\u001f]+$/u.test(id) || id.length > 2048) fail('カードIDが正しくありません。');
    records[id] = record(value, strict);
  }
  const result = { format: FORMAT, version: 1, exportedAt: source.exportedAt, sourceOrigin: source.sourceOrigin,
    data: { learning: { version: 3, records }, preferences: preferences(source.data.preferences, strict), studySets: studySets(source.data.studySets, strict) } };
  if (bytes(JSON.stringify(result)) > MAX_BACKUP_BYTES) fail('ファイルが10MBを超えています。');
  return result;
}
/** Match the defaults written by restoreRecords/restorePersonalPreferences/savePreferences. */
function comparablePersonalData(data, previousPreferences = null) {
  const prefs = restorePracticePreferences(data.preferences, previousPreferences);
  const records = Object.fromEntries(Object.entries(data.learning.records).map(([id, value]) => [id, getRecord({ id }, { [id]: value })]));
  const saved = data.studySets;
  const selected = { kanji: prefs.courses.kanji.scope === 'all' ? 'all' : 'essential', vocabulary: 'all', sentence: 'default:all', ...saved?.selected };
  const sentenceCollection = saved?.sentenceCollection ?? 'core';
  const sentenceSelections = { core: 'default:all', extra: 'all', conversation: '', variation: '', 'han-review': '', ...saved?.sentenceSelections,
    [sentenceCollection]: selected.sentence };
  return { learning: { version: 3, records }, preferences: prefs,
    studySets: { version: 1, selected, sentenceCollection, sentenceSelections, conversationFilters: normalizeConversationFilters(saved?.conversationFilters) } };
}
function readJSON(storage, key) {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  if (typeof raw !== 'string' || bytes(raw) > MAX_BACKUP_BYTES) fail('保存されているデータが大きすぎます。');
  try { return JSON.parse(raw); } catch { fail(`${key}を読み取れません。元の端末のデータは変更していません。`); }
}
function iso(now = new Date()) {
  const value = new Date(now).toISOString();
  if (!dateValue(value)) fail('日時が正しくありません。');
  return value;
}
/** Legacy keys are consulted only when their current replacement is absent. Never writes. */
export function createLearningBackup(storage, { now = new Date(), origin = '' } = {}) {
  let learning = readJSON(storage, LEARNING_STORAGE_KEYS.learning), prefs = readJSON(storage, LEARNING_STORAGE_KEYS.preferences);
  if (learning === null) {
    const old = readJSON(storage, 'han-hanja:learning:v2');
    const records = {};
    if (old !== null) {
      if (old.version !== 2 || !object(old.records)) fail('以前の学習記録の形式が正しくありません。');
      for (const [id, value] of Object.entries(old.records)) {
        if (!object(value) || !Object.keys(value).length) fail('以前の学習記録に空または不正な記録があります。');
        records[`kanji:${id}`] = getRecord({ id, state: '' }, { [id]: value });
      }
    } else {
      const progress = readJSON(storage, 'han-hanja:progress:v1');
      if (progress !== null && !object(progress)) fail('以前の学習履歴の形式が正しくありません。');
      const ids = new Set(Object.keys(progress ?? {}).map(key => /^(?:ko-han|han-ko):(.+)$/u.exec(key)?.[1]).filter(Boolean));
      const migrated = migrateLegacy([...ids].map(id => ({ id, state: '' })), progress ?? {});
      for (const [id, value] of Object.entries(migrated)) {
        for (const direction of ['ko-han', 'han-ko']) {
          const legacy = progress[`${direction}:${id}`];
          // A saved status is not a known attempt count; do not manufacture one.
          value.attempts[direction].right = object(legacy) && integer(legacy.right) ? legacy.right : 0;
          value.attempts[direction].wrong = object(legacy) && integer(legacy.wrong) ? legacy.wrong : 0;
        }
        records[`kanji:${id}`] = value;
      }
    }
    learning = { version: 3, records };
  }
  if (prefs === null) {
    const previous = readJSON(storage, 'han-hanja:preferences:v3');
    if (previous !== null) prefs = restorePracticePreferences(null, previous);
  }
  return validateBackup({ format: FORMAT, version: 1, exportedAt: iso(now), sourceOrigin: origin,
    data: { learning, preferences: prefs, studySets: readJSON(storage, LEARNING_STORAGE_KEYS.studySets) } }, false);
}
export function parseLearningBackup(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_BACKUP_BYTES || bytes(text) > MAX_BACKUP_BYTES) fail('空のファイル、または10MBを超えるファイルです。');
  let value;
  try { value = JSON.parse(text); } catch { fail('JSONファイルを読み取れません。'); }
  return validateBackup(value);
}
export function stringifyLearningBackup(backup) {
  const text = JSON.stringify(validateBackup(backup), null, 2);
  if (bytes(text) > MAX_BACKUP_BYTES) fail('ファイルが10MBを超えています。');
  return text;
}
function modeCount(record, mode) {
  const assessment = record.assessments?.[mode];
  const recall = record.attempts?.[mode === 'read' ? 'ko-han' : 'han-ko'];
  const checkpoint = record[mode === 'read' ? 'reading' : 'writing'];
  return meaningful(assessment) || (recall?.right ?? 0) + (recall?.wrong ?? 0) > 0 || (checkpoint?.attempts ?? 0) > 0 || Boolean(checkpoint?.passedAt)
    || (!assessment && (mode === 'read' ? ['manji', 'fair', 'mastered', 'read', 'read2'].includes(record.rank) : record.rank === 'read2'));
}
export function summarizeLearningBackup(backup) {
  const valid = validateBackup(backup), records = Object.values(valid.data.learning.records);
  return { recordCount: records.length, readCount: records.filter(record => modeCount(record, 'read')).length,
    writeCount: records.filter(record => modeCount(record, 'write')).length, exportedAt: valid.exportedAt,
    sourceOrigin: valid.sourceOrigin, hasPreferences: valid.data.preferences !== null, hasStudySets: valid.data.studySets !== null };
}
function meaningful(value) {
  return object(value) && ((value.rating && value.rating !== 'unseen') || (value.attempts ?? 0) > 0 || (value.correct ?? 0) > 0
    || (value.wrong ?? 0) > 0 || (value.history?.length ?? 0) > 0 || Boolean(value.lastAt || value.ratingEditedAt));
}
const assessmentTime = value => (value?.history ?? []).reduce((latest, event) => Math.max(latest, at(event.at)), Math.max(at(value?.ratingEditedAt), at(value?.lastAt)));
function mergeHistory(current = [], incoming = [], incomingWins) {
  const group = events => {
    const result = new Map();
    for (const event of events) {
      // A confidence edit changes a rating, never the objective result or attempt time.
      const key = JSON.stringify([Date.parse(event.at), event.correct]);
      if (!result.has(key)) result.set(key, []);
      result.get(key).push(event);
    }
    return result;
  };
  const left = group(current), right = group(incoming), merged = [];
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(key) ?? [], b = right.get(key) ?? [];
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) merged.push(clone((incomingWins ? b[i] ?? a[i] : a[i] ?? b[i])));
  }
  return merged.sort((a, b) => at(a.at) - at(b.at) || canonical(a).localeCompare(canonical(b)));
}
function mergeAssessment(current, incoming) {
  if (!current) return clone(incoming);
  if (!incoming) return clone(current);
  const incomingWins = meaningful(incoming) && (!meaningful(current) || assessmentTime(incoming) > assessmentTime(current));
  const chosen = incomingWins ? incoming : current;
  const history = mergeHistory(current.history, incoming.history, incomingWins);
  const result = { ...clone(chosen) };
  if (current.history || incoming.history) result.history = history;
  if (Object.hasOwn(current, 'lastAt') || Object.hasOwn(incoming, 'lastAt')) {
    result.lastAt = at(incoming.lastAt) > at(current.lastAt) ? incoming.lastAt : current.lastAt ?? incoming.lastAt;
  }
  // Histories identify shared attempts. Undated legacy remainders may overlap, so
  // keep their maximum, never their sum. Reimporting any snapshot is idempotent.
  const eventCount = (events, field) => field === 'attempts' ? events.length : events.filter(event => event.correct === (field === 'correct')).length;
  for (const field of ['attempts', 'correct', 'wrong']) {
    if (Object.hasOwn(current, field) || Object.hasOwn(incoming, field) || history.length) result[field] = eventCount(history, field)
      + Math.max(0, (current[field] ?? 0) - eventCount(current.history ?? [], field), (incoming[field] ?? 0) - eventCount(incoming.history ?? [], field));
  }
  return result;
}
function mergeRecord(current, incoming) {
  if (!current) return clone(incoming);
  const incomingWins = at(incoming.updatedAt) > at(current.updatedAt);
  const result = { ...clone(incomingWins ? incoming : current) };
  if (current.attempts || incoming.attempts) {
    result.attempts = {};
    for (const direction of ['ko-han', 'han-ko']) {
      const a = current.attempts?.[direction], b = incoming.attempts?.[direction];
      if (!a || !b) { if (a || b) result.attempts[direction] = clone(a ?? b); continue; }
      result.attempts[direction] = { ...(at(b.lastAt) > at(a.lastAt) ? b : a) };
      for (const field of ['right', 'wrong']) if (Object.hasOwn(a, field) || Object.hasOwn(b, field)) result.attempts[direction][field] = Math.max(a[field] ?? 0, b[field] ?? 0);
    }
  }
  for (const field of ['reading', 'writing']) {
    const a = current[field], b = incoming[field];
    if (!a || !b) { if (a || b) result[field] = clone(a ?? b); continue; }
    result[field] = { ...(incomingWins ? b : a) };
    if (Object.hasOwn(a, 'attempts') || Object.hasOwn(b, 'attempts')) result[field].attempts = Math.max(a.attempts ?? 0, b.attempts ?? 0);
  }
  if (current.assessments || incoming.assessments) {
    result.assessments = {};
    for (const mode of MODES) if (current.assessments?.[mode] || incoming.assessments?.[mode]) result.assessments[mode] = mergeAssessment(current.assessments?.[mode], incoming.assessments?.[mode]);
  }
  return result;
}
function ambiguousLegacyCounts(current, incoming) {
  if (!current || canonical(current) === canonical(incoming)) return false;
  for (const direction of ['ko-han', 'han-ko']) {
    const a = current.attempts?.[direction], b = incoming.attempts?.[direction];
    if (a && b && canonical(a) !== canonical(b) && (a.right ?? 0) + (a.wrong ?? 0) > 0 && (b.right ?? 0) + (b.wrong ?? 0) > 0) return true;
  }
  for (const field of ['reading', 'writing']) {
    const a = current[field], b = incoming[field];
    if (a && b && canonical(a) !== canonical(b) && (a.attempts ?? 0) > 0 && (b.attempts ?? 0) > 0) return true;
  }
  for (const mode of MODES) {
    const a = current.assessments?.[mode], b = incoming.assessments?.[mode];
    if (!a || !b || canonical(a) === canonical(b)) continue;
    for (const field of ['attempts', 'correct', 'wrong']) {
      const residual = assessment => (assessment[field] ?? 0) - (field === 'attempts' ? (assessment.history ?? []).length
        : (assessment.history ?? []).filter(event => event.correct === (field === 'correct')).length);
      if (residual(a) > 0 && residual(b) > 0) return true;
    }
  }
  return false;
}
export function prepareLearningRestore(currentBackup, importedBackup, { strategy = 'merge', includeSettings = false } = {}) {
  if (!['merge', 'replace'].includes(strategy) || typeof includeSettings !== 'boolean') fail('取り込み方法が正しくありません。');
  const current = validateBackup(currentBackup), incoming = validateBackup(importedBackup);
  const before = current.data.learning.records, source = incoming.data.learning.records;
  const records = strategy === 'replace' ? clone(source) : clone(before);
  let added = 0, updated = 0;
  for (const [id, value] of Object.entries(source)) {
    records[id] = strategy === 'merge' ? mergeRecord(before[id], value) : clone(value);
    if (!Object.hasOwn(before, id)) added += 1;
    else if (canonical(before[id]) !== canonical(records[id])) updated += 1;
  }
  const backup = validateBackup({ ...incoming, data: { learning: { version: 3, records },
    preferences: includeSettings ? incoming.data.preferences : current.data.preferences,
    studySets: includeSettings ? incoming.data.studySets : current.data.studySets } });
  const currentCount = Object.keys(before).length, incomingCount = Object.keys(source).length;
  const summary = { ...summarizeLearningBackup(backup), added, updated, currentCount, incomingCount,
    removed: strategy === 'replace' ? Object.keys(before).filter(id => !Object.hasOwn(source, id)).length : 0,
    clearsAllRecords: strategy === 'replace' && currentCount > 0 && incomingCount === 0,
    warnings: strategy === 'merge' && Object.entries(source).some(([id, value]) => ambiguousLegacyCounts(before[id], value))
      ? ['日時のない旧形式の回数は重複を判別できないため、合計せず大きい方を残します。'] : [] };
  return { backup, summary, strategy, includeSettings, expectedCurrentData: canonical(comparablePersonalData(current.data)), allowEmptyReplace: false };
}
function activeValues(storage) {
  return Object.fromEntries(Object.entries(LEARNING_STORAGE_KEYS).map(([name, key]) => [name, storage.getItem(key)]));
}
function sameValues(storage, a, b) {
  try {
    const parse = values => Object.fromEntries(Object.keys(LEARNING_STORAGE_KEYS).map(name => {
      const raw = values[name];
      if (raw !== null && bytes(raw) > MAX_BACKUP_BYTES) throw new Error('Storage value too large');
      return [name, raw === null ? null : JSON.parse(raw)];
    }));
    const first = parse(a), second = parse(b);
    if (canonical(first) === canonical(second)) return true;
    // Defaults can expand on reload. Validate before normalizing so malformed or
    // newly introduced fields cannot be hidden by a permissive app normalizer.
    const validate = data => validateBackup({ format: FORMAT, version: 1, exportedAt: '2000-01-01T00:00:00.000Z', sourceOrigin: '', data }).data;
    const left = validate(first), right = validate(second);
    const previous = left.preferences === null || right.preferences === null ? readJSON(storage, 'han-hanja:preferences:v3') : null;
    return canonical(comparablePersonalData(left, previous)) === canonical(comparablePersonalData(right, previous));
  } catch { return false; }
}
function writeValues(storage, values) {
  const errors = [];
  for (const [name, key] of Object.entries(LEARNING_STORAGE_KEYS)) {
    try {
      if (storage.getItem(key) !== values[name]) {
        if (values[name] === null) storage.removeItem(key); else storage.setItem(key, values[name]);
      }
      if (storage.getItem(key) !== values[name]) throw new Error('保存後の確認に失敗しました。');
    } catch (error) { errors.push({ key, message: error.message }); }
  }
  return errors;
}
function restoreError(message, failures = []) {
  const error = new Error(message);
  error.rollbackFailed = failures.length > 0;
  error.failures = failures;
  return error;
}
function readUndo(storage) {
  const raw = storage.getItem(LEARNING_RESTORE_UNDO_KEY);
  if (raw === null) return null;
  if (typeof raw !== 'string' || bytes(raw) > MAX_BACKUP_BYTES * 5) fail('取り消しデータを読み取れません。');
  let undo;
  try { undo = JSON.parse(raw); } catch { fail('取り消しデータを読み取れません。'); }
  if (!object(undo) || undo.format !== 'han-korean-study-restore-undo' || undo.version !== 1 || !dateValue(undo.createdAt)) fail('取り消しデータの形式が正しくありません。');
  for (const field of ['before', 'after']) {
    keys(undo[field], Object.keys(LEARNING_STORAGE_KEYS), '取り消しデータ', true);
    for (const name of Object.keys(LEARNING_STORAGE_KEYS)) if (!(undo[field][name] === null || typeof undo[field][name] === 'string')) fail('取り消しデータの形式が正しくありません。');
  }
  return undo;
}
/** localStorage has no multi-key transaction: verified writes are rolled back on any failure. */
export function applyLearningRestore(storage, plan, { now = new Date() } = {}) {
  if (!object(plan) || !['merge', 'replace'].includes(plan.strategy) || typeof plan.includeSettings !== 'boolean') fail('取り込み内容をもう一度確認してください。');
  const backup = validateBackup(plan.backup), current = createLearningBackup(storage, { now });
  if (canonical(comparablePersonalData(current.data)) !== plan.expectedCurrentData) fail('確認後に学習記録が変わりました。もう一度ファイルを選んで確認してください。');
  if (plan.strategy === 'replace' && Object.keys(current.data.learning.records).length && !Object.keys(backup.data.learning.records).length && plan.allowEmptyReplace !== true) fail('すべての記録を空にするには、明示的な確認が必要です。');
  const before = activeValues(storage), after = { ...before, learning: JSON.stringify(backup.data.learning) };
  if (plan.includeSettings) for (const name of ['preferences', 'studySets']) after[name] = backup.data[name] === null ? null : JSON.stringify(backup.data[name]);
  const safety = JSON.stringify({ format: 'han-korean-study-restore-undo', version: 1, createdAt: iso(now), before, after });
  if (bytes(safety) > MAX_BACKUP_BYTES * 5) fail('取り消し用の安全コピーが大きすぎるため、学習記録は変更していません。');
  const previousUndo = storage.getItem(LEARNING_RESTORE_UNDO_KEY);
  try {
    storage.setItem(LEARNING_RESTORE_UNDO_KEY, safety);
    if (storage.getItem(LEARNING_RESTORE_UNDO_KEY) !== safety) throw new Error('保存後の確認に失敗しました。');
  } catch { throw restoreError('取り消し用の安全コピーを保存できないため、学習記録は変更していません。'); }
  const failures = writeValues(storage, after);
  if (failures.length) {
    const rollback = writeValues(storage, before);
    if (!rollback.length) {
      try { if (previousUndo === null) storage.removeItem(LEARNING_RESTORE_UNDO_KEY); else storage.setItem(LEARNING_RESTORE_UNDO_KEY, previousUndo); } catch { /* Active state is already restored; preserve the safety copy if cleanup fails. */ }
    }
    throw restoreError(rollback.length ? '取り込みと元の状態への復元に失敗しました。安全コピーは保存されています。この端末で学習を進めず、データを確認してください。' : '取り込みに失敗したため、元の状態に戻しました。', rollback);
  }
  return { success: true, summary: summarizeLearningBackup(backup) };
}
export function hasLearningRestoreUndo(storage) {
  try { const undo = readUndo(storage); return Boolean(undo && sameValues(storage, activeValues(storage), undo.after)); } catch { return false; }
}
export function undoLearningRestore(storage) {
  const undo = readUndo(storage);
  if (!undo) fail('取り消せる取り込みがありません。');
  const active = activeValues(storage);
  if (!sameValues(storage, active, undo.after)) fail('取り込み後に学習記録や設定が変わったため、取り消せません。');
  const failures = writeValues(storage, undo.before);
  if (failures.length) {
    const rollback = writeValues(storage, active);
    throw restoreError(rollback.length ? '取り消しと元の状態への復元に失敗しました。安全コピーは保存されています。' : '取り消しに失敗したため、取り込み後の状態に戻しました。', rollback);
  }
  try { storage.removeItem(LEARNING_RESTORE_UNDO_KEY); } catch { /* A stale safety copy cannot undo again: its exact after-state no longer matches. */ }
  return { success: true };
}
