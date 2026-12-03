const clean = value => String(value ?? '').normalize('NFC').trim();

export const CONVERSATION_GENRES = Object.freeze([
  '旅行の準備・おすすめを聞く', '旅先で使う', 'お店・食事・買い物',
  '初対面・自己紹介', 'HelloTalk・通話', '日常のおしゃべり', '仕事・暮らし',
  '好きなもの・趣味', '誘う・予定を決める', '気持ち・人間関係', '言語の勉強', '文化・習慣',
]);
const legacy = new Map(Object.entries({
  '初対面・挨拶': '初対面・自己紹介', '日常・近況': '日常のおしゃべり',
  '仕事・生活': '仕事・暮らし', '趣味・好きなもの': '好きなもの・趣味',
  '食事・お酒': 'お店・食事・買い物', '日本・韓国の文化': '文化・習慣',
  '韓国語・日本語の勉強': '言語の勉強', '感情・リアクション': '気持ち・人間関係',
  '友達・人間関係': '気持ち・人間関係', '恋愛・プライベート': '気持ち・人間関係',
  '遊び・誘い・予定': '誘う・予定を決める', '会話のトラブル・終了': 'HelloTalk・通話',
  '会話をつなぐ短い表現': 'HelloTalk・通話', '会話': 'その他の会話',
}));
// Reviewed placements change navigation only, never sentence grouping or IDs.
const placements = new Map([
  ['旅行の準備・おすすめを聞く', ['04-11','05-10','06-01','06-02','06-10','11-07',
    'conv_20261114_04','conv_20261114_05','conv_20261114_30',
    ...[1,2,3,4,5,6,7,8,9,10,11,12,13,16,17,18,19,20,21,26,27].map(n => `conv_answers_20261203_${String(n).padStart(2,'0')}`)]],
  ['旅先で使う', ['06-05','06-07']],
  ['HelloTalk・通話', ['01-01','01-09','01-10','07-03','07-08','07-12','11-02','conv_20261114_06','conv_20261114_08']],
  ['仕事・暮らし', ['06-11','conv_20261114_12']],
  ['言語の勉強', ['01-04','06-12']],
  ['好きなもの・趣味', ['11-09','conv_answers_20261203_14','conv_answers_20261203_15']],
  ['誘う・予定を決める', ['conv_answers_20261203_22','conv_answers_20261203_23']],
].flatMap(([genre, ids]) => ids.map(id => [id, genre])));

/** A new or custom sheet category wins over the legacy navigation mapping. */
export function conversationGenre(lesson = {}) {
  const category = clean(lesson.category);
  if (category && !legacy.has(category)) return category;
  const id = clean(lesson.sourceId) || clean(lesson.id).replace(/^conversation:/u, '');
  return placements.get(id) || legacy.get(category) || 'その他の会話';
}

export function conversationGenreOptions(sets = []) {
  const counts = new Map();
  for (const set of sets) {
    const label = clean(set.group) || 'その他の会話';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const order = label => CONVERSATION_GENRES.includes(label) ? CONVERSATION_GENRES.indexOf(label) : CONVERSATION_GENRES.length;
  return [...counts].map(([label, count]) => ({id: label, label, count}))
    .sort((a,b) => order(a.label) - order(b.label) || a.label.localeCompare(b.label,'ja'));
}
