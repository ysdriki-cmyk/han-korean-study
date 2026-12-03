import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV } from '../dist/assets/core.js';
import { parseDeck } from '../dist/assets/decks.js';
import { normalizeSentences } from '../dist/assets/sentences.js';
import { enrichConversationCards, buildConversationLessons, conversationLessonCards } from '../dist/assets/conversations.js';
import { sentenceCollectionCards } from '../dist/assets/sentence-collections.js';
import { buildStudySets, cardsForStudySet, setProgress } from '../dist/assets/study-sets.js';
import { recordAssessment } from '../dist/assets/assessment.js';
import { getRecord } from '../dist/assets/learning.js';

// Provenance: outputs/conversation-additions-20261114/conversation_additions.csv.
// The fixture preserves all 271 original rows, with only relevant source columns selected.
// Blank the two imported headings in tests to reproduce the public sheet, without
// relying on the network, output folders, or a registry of the additional sentences.
const fixture = parseCSV(readFileSync(new URL('./fixtures/conversation-additions-20261114.csv', import.meta.url), 'utf8'));
const group = 'conv_20261114_01';
const fields = ['id_sentence', 'spare', 'legacySet', '例文_韓国語', '例文_日本語', 'ジャンル',
  'シチュエーション', 'ターン', '話者', 'legacyCategory', '備考', '訳2', '使用韓国語_main',
  '使用韓国語_1', '使用単語ID_main', '使用単語ID_1'];
const unnamed = new Set(['spare', 'legacySet', 'legacyCategory', 'anotherSet', 'anotherCategory']);
const csvCell = value => /[",\r\n]/u.test(String(value ?? '')) ? `"${String(value ?? '').replaceAll('"', '""')}"` : String(value ?? '');
const csv = table => table.map(row => row.map(csvCell).join(',')).join('\r\n');
const ids = cards => cards.map(card => card.id);
const parse = table => parseDeck('sentence', csv(table));
const lessons = table => buildConversationLessons(enrichConversationCards(parse(table).cards));
const legacy = table => [table[0].map(header => ['セットID', '会話カテゴリ'].includes(header) ? '' : header), ...table.slice(1)];
const row = (turn, overrides = {}) => ({ id_sentence: `${group}_${String(turn).padStart(2, '0')}`,
  legacySet: group, '例文_韓国語': `안녕하세요. ${turn}`, '例文_日本語': `こんにちは。${turn}`,
  ジャンル: '#conversation #会話テスト', シチュエーション: '同じ会話', ターン: turn, 話者: 'A',
  legacyCategory: '会話テスト', 備考: '13', 訳2: '', 使用韓国語_main: '안녕하다',
  使用韓国語_1: '안녕하다', 使用単語ID_main: 'test-word', 使用単語ID_1: 'test-word', ...overrides });
function table(rows = [row(1), row(2)], { columns = fields, headers = {} } = {}) {
  return [columns.map(field => Object.hasOwn(headers, field) ? headers[field] : unnamed.has(field) ? '' : field),
    ...rows.map(item => columns.map(field => item[field] ?? ''))];
}
function assertSingletons(source, count = 2) {
  const parsed = parse(source);
  assert.equal(parsed.cards.length, count, 'no source sentence is discarded');
  assert.ok(parsed.cards.every(card => !card.conversation?.lessonId), 'no group is fabricated');
  const grouped = buildConversationLessons(parsed.cards);
  assert.equal(grouped.length, count);
  assert.ok(grouped.every(lesson => lesson.singleton && lesson.count === 1));
  return parsed.cards;
}

test('legacy headings restore all 271 source utterances as the original 30 variable-length conversations', () => {
  const explicit = parse(fixture), recovered = parse(legacy(fixture));
  assert.deepEqual(recovered, explicit, 'IDs, translations, word references and every supplied metadata cell survive');
  assert.equal(recovered.cards.length, 271);
  assert.deepEqual(recovered.warnings, []);
  const grouped = buildConversationLessons(recovered.cards);
  assert.equal(grouped.length, 30);
  assert.equal(grouped.filter(lesson => lesson.count === 9).length, 29);
  assert.equal(grouped.filter(lesson => lesson.count === 10).length, 1);
  assert.ok(grouped.every(lesson => !lesson.singleton));
  const enlistment = grouped.find(lesson => lesson.label === '兵役と就活のタイミング');
  assert.equal(enlistment.id, 'conversation:conv_20261114_19');
  assert.equal(enlistment.count, 9);
  assert.equal(new Set(grouped.flatMap(lesson => ids(lesson.cards))).size, 271);
  for (const lesson of grouped) {
    assert.deepEqual(lesson.cards.map(card => card.conversation.turn), Array.from({ length: lesson.count }, (_, i) => i + 1));
    assert.deepEqual(conversationLessonCards(recovered.cards, lesson.id), lesson.cards);
  }
  assert.deepEqual(grouped[0].cards.slice(0, 2).map(card => card.conversation.speaker), ['A', 'A']);
  assert.ok(new Set(grouped.map(lesson => lesson.category)).size < 30, 'shared categories do not merge distinct sets');
});

test('blank or absent notes never split otherwise complete conversation lessons', () => {
  const notesColumn = fixture[0].indexOf('備考');
  assert.ok(notesColumn >= 0);
  const blank = fixture.map((line, index) => line.map((cell, column) => index && column === notesColumn ? '' : cell));
  const absent = blank.map(line => line.filter((_, column) => column !== notesColumn));
  const expected = lessons(fixture).map(lesson => ({ id: lesson.id, category: lesson.category,
    cards: lesson.cards.map(card => ({ id: card.id, han: card.han, kanji: card.kanji, turn: card.conversation.turn })) }));
  for (const source of [blank, absent, legacy(blank), legacy(absent)]) {
    const parsed = parse(source);
    assert.deepEqual(parsed.warnings, []);
    assert.equal(parsed.cards.length, 271);
    assert.ok(parsed.cards.every(card => card.notes === ''));
    const actual = lessons(source);
    assert.equal(actual.length, 30);
    assert.ok(actual.every(lesson => !lesson.singleton));
    assert.deepEqual(actual.map(lesson => ({ id: lesson.id, category: lesson.category,
      cards: lesson.cards.map(card => ({ id: card.id, han: card.han, kanji: card.kanji, turn: card.conversation.turn })) })), expected);
    for (const lesson of actual) assert.deepEqual(ids(conversationLessonCards(parsed.cards, lesson.id)), ids(lesson.cards));
  }
});

test('new reply-pattern imports with omitted headings do not split existing conversations', () => {
  const headers=[...fixture[0],'会話形式'];
  const byName=Object.fromEntries(headers.map((name,index)=>[name,index]));
  const replyRows=Array.from({length:6},(_,index)=>{
    const id='conv_answers_20261203_01',turn=index+1;
    const values={'id_sentence':`${id}_${String(turn).padStart(2,'0')}`,'セットID':id,
      '例文_韓国語':index?'아직 없어요.':'한국에 와 본 적이 있어요?',
      '例文_日本語':index?'まだありません。':'韓国に来たことはありますか？',
      'ジャンル':'#conversation #日本・韓国の文化','シチュエーション':'訪韓への返答練習',
      'ターン':turn,'話者':index?'B':'A','会話カテゴリ':'日本・韓国の文化','会話形式':'返答パターン'};
    return headers.map(name=>values[name]??'');
  });
  const source=[headers,...fixture.slice(1).map(line=>[...line,'']),...replyRows];
  const omitted=[headers.map(name=>['セットID','会話カテゴリ','会話形式'].includes(name)?'':name),...source.slice(1)];
  const expected=lessons(source),actual=lessons(omitted);
  assert.deepEqual(actual,expected);
  assert.equal(actual.length,31);
  assert.ok(actual.every(lesson=>!lesson.singleton));
  assert.equal(actual.find(lesson=>lesson.label==='兵役と就活のタイミング').count,9);
  assert.equal(actual.find(lesson=>lesson.format==='response-patterns').count,6);
  const explicitFormat=omitted.map(line=>[...line]);
  explicitFormat[0][byName['会話形式']]='会話形式';
  for(const line of explicitFormat.slice(1))line[byName['会話形式']]='';
  assert.ok(lessons(explicitFormat).every(lesson=>!lesson.format),'explicit blank format remains authoritative');
  const ambiguous=omitted.map(line=>[...line,line[byName['会話形式']]]);
  ambiguous[0][ambiguous[0].length-1]='';
  assert.ok(lessons(ambiguous).every(lesson=>!lesson.format),'two matching unnamed columns remain ambiguous');
  assert.equal(lessons(ambiguous).length,31,'format ambiguity never splits a valid group');
});

test('recovery reads cell identity regardless of column order or source row order', () => {
  const original = legacy(fixture);
  const order = original[0].map((_, index) => index).reverse();
  const reordered = [original[0], ...original.slice(1).reverse()].map(line => order.map(index => line[index]));
  const expected = lessons(original), actual = lessons(reordered);
  assert.deepEqual(actual.map(lesson => ({ id: lesson.id, category: lesson.category, cards: lesson.cards })),
    expected.map(lesson => ({ id: lesson.id, category: lesson.category, cards: lesson.cards })));
  assert.deepEqual(ids(parse(original).cards).sort(), ids(parse(reordered).cards).sort());
});

test('stored legacy group cells remain authoritative after Korean or Japanese text is edited', () => {
  const source = table([row(1, { '例文_韓国語': '수정한 한국어예요.', '例文_日本語': '書き直した日本語です。',
    訳2: '別訳,改行\nそのまま', 使用韓国語_main: '수정하다', 使用韓国語_1: '수정하다' }), row(2)]);
  const recovered = parse(source);
  assert.equal(recovered.cards[0].han, '수정한 한국어예요.');
  assert.equal(recovered.cards[0].translation2, '別訳,改行\nそのまま');
  assert.equal(recovered.cards[0].sentenceRefs[0].korean, '수정하다');
  assert.equal(lessons(source).length, 1);
  assert.equal(lessons(source)[0].count, 2);
});

test('blank group cells and identical situations, category tags or notes never fabricate a conversation group', () => {
  const cards = assertSingletons(table([row(1, { legacySet: '' }), row(2, { legacySet: '' })]));
  assert.ok(cards.every(card => card.notes === '13'));
  assert.ok(cards.every(card => !card.conversation.category));
  assertSingletons(table([row(1, { legacySet: '', 備考: group }), row(2, { legacySet: '', 備考: group })]));
});

test('a stored group must occupy an unnamed column and a second valid candidate remains ambiguous', () => {
  assertSingletons(table(undefined, { headers: { legacySet: '管理用セット' } }));
  assertSingletons(table([row(1, { anotherSet: group }), row(2, { anotherSet: group })],
    { columns: [...fields, 'anotherSet'] }));
  assert.equal(lessons(table())[0].count, 2, 'an entirely empty unnamed column is not a competing candidate');
});

test('one inconsistent populated cell invalidates the entire legacy group column', async t => {
  const cases = [
    ['group format', { legacySet: 'conv_20261114_1' }],
    ['ID suffix', { id_sentence: `${group}_03` }],
    ['zero turn', { ターン: '0' }],
    ['three-digit turn', { ターン: '100', id_sentence: `${group}_100` }],
    ['fractional turn', { ターン: '1.5' }],
    ['similar tag', { ジャンル: '#conversations #会話テスト' }],
    ['missing exact tag', { ジャンル: '#会話テスト' }],
    ['empty speaker', { 話者: '' }],
    ['empty situation', { シチュエーション: '' }],
    ['non-group text', { legacySet: '管理用メモ' }],
  ];
  for (const [name, invalid] of cases) await t.test(name, () => {
    assertSingletons(table([row(1), row(2, invalid)]));
  });
});

test('positive turn normalization accepts fullwidth numbers and the upper bound 99 without changing IDs', () => {
  const source = table([row(1, { ターン: '１', ジャンル: '＃ＣＯＮＶＥＲＳＡＴＩＯＮ #会話テスト' }), row(99)]);
  const grouped = lessons(source);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].cards.map(card => card.conversation.turn), [1, 99]);
  assert.deepEqual(ids(grouped[0].cards), [`sentence:${group}_01`, `sentence:${group}_99`]);
});

test('a sparse group column never borrows a group from a matching ID prefix or situation', () => {
  const source = table([row(1), row(2, { legacySet: '', legacyCategory: '' })]);
  const parsed = parse(source).cards;
  assert.equal(parsed[0].conversation.lessonId, group);
  assert.equal(parsed[0].conversation.category, '会話テスト');
  assert.equal(parsed[1].conversation.lessonId, undefined);
  assert.equal(parsed[1].conversation.category, undefined);
  assert.deepEqual(lessons(source).map(lesson => lesson.count), [1, 1]);
});

test('an explicit set heading disables all legacy recovery even when every explicit cell is blank', () => {
  const columns = [...fields, 'セットID'];
  assertSingletons(table(undefined, { columns }));
  const source = table([row(1, { セットID: 'edited-set' }), row(2, { セットID: 'edited-set' })], { columns });
  const grouped = lessons(source);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].id, 'conversation:edited-set');
  assert.ok(grouped[0].cards.every(card => !card.conversation.category), 'legacy category is not independently inferred');
});

test('an explicit conversation category heading wins, including an intentionally empty column', () => {
  const columns = [...fields, '会話カテゴリ'];
  const empty = parse(table(undefined, { columns })).cards;
  assert.ok(empty.every(card => card.conversation.lessonId === group));
  assert.ok(empty.every(card => !card.conversation.category));
  const explicit = parse(table([row(1, { 会話カテゴリ: '明示カテゴリ' }), row(2, { 会話カテゴリ: '明示カテゴリ' })], { columns })).cards;
  assert.ok(explicit.every(card => card.conversation.category === '明示カテゴリ'));
});

test('invalid or ambiguous legacy category columns do not disable valid group recovery', async t => {
  const cases = [
    ['one mismatch', table([row(1), row(2, { legacyCategory: '別のカテゴリ' })])],
    ['conversation is not a category', table([row(1, { legacyCategory: 'conversation' }), row(2, { legacyCategory: 'conversation' })])],
    ['substring is not a tag', table([row(1, { legacyCategory: '会話' }), row(2, { legacyCategory: '会話' })])],
    ['two equivalent candidates', table([row(1, { anotherCategory: '会話テスト' }), row(2, { anotherCategory: '会話テスト' })],
      { columns: [...fields, 'anotherCategory'] })],
  ];
  for (const [name, source] of cases) await t.test(name, () => {
    const cards = parse(source).cards;
    assert.ok(cards.every(card => card.conversation.lessonId === group));
    assert.ok(cards.every(card => !card.conversation.category));
    assert.equal(lessons(source)[0].count, 2);
  });
});

test('ordinary sentences and unrelated unnamed management columns retain their original content and collection', () => {
  const ordinary = { id_sentence: 'ordinary-id', 例文_韓国語: '오늘은 쉬어요.', 例文_日本語: '今日は休みます。',
    ジャンル: '#日常', 備考: '13', 訳2: '今日,お休みです。', 使用韓国語_main: '쉬다', 使用韓国語_1: '쉬다', spare: 'FALSE' };
  const source = table([row(1, { spare: 'TRUE' }), row(2, { spare: 'FALSE' }), ordinary]);
  const parsed = parse(source).cards;
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[2], parse(table([ordinary])).cards[0]);
  assert.deepEqual(ids(sentenceCollectionCards(parsed, 'core')), ['sentence:ordinary-id']);
  assert.equal(buildConversationLessons(parsed).length, 1);
  assert.equal(buildConversationLessons(parsed)[0].count, 2);
});

test('restored lesson selection retains canonical read/write progress, history and existing record keys', () => {
  const original = parse(fixture).cards;
  const first = original[0], other = original.find(card => card.conversation.lessonId !== first.conversation.lessonId);
  let record = recordAssessment(getRecord(first), 'read', 'good', { correct: true, now: '2026-11-15T10:00:00Z' });
  record = recordAssessment(record, 'write', 'again', { correct: false, now: '2026-11-15T11:00:00Z' });
  const records = { [first.id]: { ...record, dueAt: '2026-11-16T10:00:00Z' },
    [other.id]: recordAssessment(getRecord(other), 'read', 'solid', { correct: true, now: '2026-11-15T12:00:00Z' }),
    'vocabulary:test-word': { sentinel: 'separate vocabulary record' } };
  const before = structuredClone(records);
  const source = legacy([fixture[0], ...fixture.slice(1).reverse()]);
  const restored = parse(source).cards;
  const set = buildStudySets('sentence', restored, [], { collection: 'conversation' }).find(item => item.sourceId === first.conversation.lessonId);
  const members = cardsForStudySet(restored, set);
  assert.deepEqual(ids(members), ids(conversationLessonCards(original, set.id)));
  assert.equal(members[0].id, first.id);
  assert.deepEqual(getRecord(members[0], records), getRecord(first, records));
  assert.equal(setProgress(members, records, 'read').counts.good, 1);
  assert.equal(setProgress(members, records, 'write').counts.again, 1);
  assert.equal(setProgress(members, records, 'read').counts.solid, 0, 'a different lesson record stays separate');
  assert.deepEqual(records, before, 'parsing and selection neither migrate nor write learning records');
});

test('a mixed legacy import preserves the initial registry while restoring only populated additional group cells', () => {
  const startup = parseCSV(readFileSync(new URL('../dist/data/startup/sentence.csv', import.meta.url), 'utf8'));
  const initial = enrichConversationCards(parse(startup).cards);
  const projected = startup.slice(1).map(line => fixture[0].map(header => {
    const column = startup[0].indexOf(header);
    return column < 0 ? '' : line[column];
  }));
  const mixed = enrichConversationCards(parse(legacy([fixture[0], ...projected, ...fixture.slice(1)])).cards);
  const initialConversations = sentenceCollectionCards(initial, 'conversation');
  assert.equal(mixed.length, initial.length + 271);
  assert.equal(sentenceCollectionCards(mixed, 'conversation').length, 1377);
  assert.equal(buildConversationLessons(mixed).length, 188);
  assert.deepEqual(ids(sentenceCollectionCards(mixed, 'core')), ids(sentenceCollectionCards(initial, 'core')));
  for (const lesson of buildConversationLessons(initialConversations)) {
    assert.deepEqual(ids(conversationLessonCards(mixed, lesson.id)), ids(lesson.cards));
  }
});

test('dedicated variation imports still require an explicit set heading and reject conversation rows', () => {
  const source = table([row(1, { 順番: 1 })], { columns: [...fields, '順番'] });
  assert.throws(() => normalizeSentences(csv(source), { collection: 'variation' }), /セットID/u);
  source[0].push('セットID'); source[1].push('explicit-variation');
  assert.throws(() => normalizeSentences(csv(source), { collection: 'variation' }), /会話・字幕/u);
});
