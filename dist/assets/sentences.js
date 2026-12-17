import { normalizeVocabulary, acceptedVocabularyAnswers } from './vocabulary.js';
import { parseCSV } from './core.js';
import { categoryLabels, sheetHeader } from './sheet-fields.js';
import { normalizeConversationMetadata } from './conversations.js?v=20261217';
import { normalizeVariationMetadata } from './variations.js?v=20261217';

const clean = value => String(value ?? '').normalize('NFC').trim();
const contentHeaders = new Set([
  'id_sentence','例文_韓国語','例文_日本語','ジャンル','カテゴリ','セットID','セット名','順番',
  '変形タイプ','練習指示','変化ポイント','別解_韓国語','話し方','距離感・対象','使い方メモ','備考','訳2',
  'シチュエーション','会話カテゴリ','カテゴリ番号','ターン','話者','会話の役割','学習優先度','単語由来タグ','会話形式',
].map(value => sheetHeader(value).normalize('NFKC')));
const isContentHeader = header => contentHeaders.has(header) || /^(?:使用韓国語|使用単語ID|文中表記|文中訳)_(?:main|[1-9][0-9]*)$/u.test(header);
const normalizeAnswer = value => clean(value).normalize('NFKC').toLowerCase().replace(/\s+/gu, '').replace(/[。.!！?？]+$/u, '');

/** Recover metadata cells whose headings were omitted from the legacy conversation import. */
function legacyConversationColumns(rows, headers) {
  const headerKey = name => sheetHeader(name).normalize('NFKC');
  if (headers.includes(headerKey('セットID'))) return new Map();
  const value = (row, name) => clean(row[headers.indexOf(headerKey(name))]);
  const tags = row => categoryLabels(value(row, 'ジャンル') || value(row, 'カテゴリ'));
  const unnamed = headers.flatMap((header, index) => header ? [] : [index]);
  const populated = column => rows.slice(1).filter(row => clean(row[column]));
  const groups = unnamed.filter(column => {
    const filled = populated(column);
    return filled.length > 0 && filled.every(row => {
      const group = clean(row[column]), turn = Number(value(row, 'ターン').normalize('NFKC'));
      return /^conv_(?:answers_)?\d{8}_\d{2}$/u.test(group)
        && Number.isSafeInteger(turn) && turn > 0 && turn < 100
        && value(row, 'id_sentence') === `${group}_${String(turn).padStart(2, '0')}`
        && tags(row).some(tag => tag.normalize('NFKC').toLowerCase() === 'conversation')
        && value(row, '話者') && value(row, 'シチュエーション');
    });
  });
  if (groups.length !== 1) return new Map();
  // Read the stored group value, never manufacture groups from IDs, text or row order.
  const result = new Map([[headerKey('セットID'), groups[0]]]);
  if (!headers.includes(headerKey('会話カテゴリ')) && !headers.includes(headerKey('カテゴリ'))) {
    const categories = unnamed.filter(column => {
      if (column === groups[0]) return false;
      const filled = populated(column);
      return filled.length > 0 && filled.every(row => clean(row[groups[0]]) && tags(row).some(tag =>
        tag.normalize('NFKC').toLowerCase() !== 'conversation' && tag === clean(row[column])));
    });
    if (categories.length === 1) result.set(headerKey('会話カテゴリ'), categories[0]);
  }
  if (!headers.includes(headerKey('会話形式'))) {
    const formats = unnamed.filter(column => {
      if (column === groups[0]) return false;
      const filled = populated(column);
      return filled.length > 0 && filled.every(row => {
        const format = clean(row[column]).normalize('NFKC').toLowerCase();
        const turn = Number(value(row, 'ターン').normalize('NFKC'));
        return ['返答パターン', 'response-patterns'].includes(format)
          && /^conv_answers_\d{8}_\d{2}$/u.test(clean(row[groups[0]]))
          && value(row, '話者') === (turn === 1 ? 'A' : 'B');
      });
    });
    if (formats.length === 1) result.set(headerKey('会話形式'), formats[0]);
  }
  return result;
}

const dictionaries=new WeakMap();
function dictionaryFor(words) {
  if (dictionaries.has(words)) return dictionaries.get(words);
  const ids=new Map(), terms=new Map();
  for (const word of words) {
    const id=String(word.sourceId ?? word.id).replace(/^vocabulary:/u,'');
    if (!ids.has(id)) ids.set(id,[]); ids.get(id).push(word);
    for (const term of new Set([clean(word.han),...acceptedVocabularyAnswers(word)])) {
      if (!terms.has(term)) terms.set(term,[]); terms.get(term).push(word);
    }
  }
  const result={ids,terms}; dictionaries.set(words,result); return result;
}

/** One complete example pair per source word; vocabulary ranks never become sentence progress. */
export function sentencesFromVocabulary(words) {
  return words.filter(word => clean(word.exampleKo) && clean(word.exampleJp)).map(word => ({
    ...word,
    id: `sentence:${word.sourceId ?? word.id}`,
    sourceId: word.sourceId ?? word.id,
    deckId: 'sentence', kind: 'sentence',
    han: clean(word.exampleKo), kanji: clean(word.exampleJp),
    hanja: '', meaning: '', english: '', state: '', flagged: false,
    exampleKo: '', exampleJp: '', answerVariants: [], synonyms: '', notes: '', translation2: '',
    sourceWord: word.deckId === 'vocabulary' ? word : { ...word, id: `vocabulary:${word.id}`, sourceId: word.id, deckId: 'vocabulary' },
  }));
}

export function normalizeSentences(text, {collection} = {}) {
  const dedicatedVariation = collection === 'variation';
  const rows = parseCSV(text), headers = (rows[0] || []).map(value => sheetHeader(value).normalize('NFKC'));
  if (!dedicatedVariation && !headers.includes('id_sentence') && headers.includes('韓国語')) {
    const source = normalizeVocabulary(text);
    return { ...source, cards: sentencesFromVocabulary(source.cards).map(card => ({ ...card, id: card.sourceId,
      mainKorean: card.sourceWord.han, mainWordId: String(card.sourceWord.sourceId ?? card.sourceWord.id).replace(/^vocabulary:/u,''),
      sentenceRefs: [{position:1,korean:card.sourceWord.han,wordId:String(card.sourceWord.sourceId ?? card.sourceWord.id).replace(/^vocabulary:/u,''),surface:'',translation:''}],
    })) };
  }
  const requiredHeaders = ['id_sentence','例文_韓国語','例文_日本語', ...(dedicatedVariation ? ['セットID','順番'] : [])];
  for (const header of requiredHeaders) {
    const expected = sheetHeader(header).normalize('NFKC');
    if (headers.filter(value => value === expected).length !== 1) throw new Error(`${dedicatedVariation ? 'variation' : 'sentence'} CSVに一意の「${header}」列が必要です。`);
  }
  const numbered = headers.map((header,index) => ({match:/^使用韓国語_([1-9][0-9]*)$/u.exec(header),index})).filter(item=>item.match)
    .map(item=>({position:Number(item.match[1]),column:item.index})).sort((a,b)=>a.position-b.position);
  if (new Set(numbered.map(item=>item.position)).size !== numbered.length) throw new Error('使用韓国語の番号列が重複しています。');
  const contentColumns = headers.map((header,index) => isContentHeader(header) ? index : -1).filter(index => index >= 0);
  const legacyColumns = dedicatedVariation ? new Map() : legacyConversationColumns(rows, headers);
  const cards = [], warnings = [], ids = new Set(), variationOrders = new Map(); let excludedRows = 0;
  for (let index=1;index<rows.length;index++) {
    const row=rows[index]; if (row.every(value=>!clean(value))) continue;
    // Sheet checkboxes may extend far past the lessons. Only textbook columns make a variation row nonempty.
    if (dedicatedVariation && contentColumns.every(column => !clean(row[column]))) continue;
    const value = header => {
      const name = sheetHeader(header).normalize('NFKC'), column = headers.indexOf(name);
      return clean(row[column >= 0 ? column : legacyColumns.get(name)]);
    };
    const id=value('id_sentence'), han=value('例文_韓国語'), kanji=value('例文_日本語');
    if (!id || !han || !kanji) {
      if (dedicatedVariation) throw new Error(`${index+1}行目: variationにはID・韓国語例文・日本語例文が必要です。`);
      excludedRows++; warnings.push(`${index+1}行目: ID・韓国語例文・日本語例文が必要です。`); continue;
    }
    if (ids.has(id)) throw new Error(`${index+1}行目: id_sentence「${id}」が重複しています。`);
    ids.add(id);
    const sentenceRefs=numbered.map(({position,column})=>({position,korean:clean(row[column]),wordId:value(`使用単語ID_${position}`),surface:value(`文中表記_${position}`),translation:value(`文中訳_${position}`)}))
      .filter(ref=>ref.korean || ref.wordId);
    let tags=value('ジャンル') || value('カテゴリ');
    const conversation=normalizeConversationMetadata({lessonId:value('セットID'),situation:value('シチュエーション'),
      category:value('会話カテゴリ') || value('カテゴリ'),categoryNo:value('カテゴリ番号'),turn:value('ターン'),speaker:value('話者'),
      role:value('会話の役割'),speechStyle:value('話し方'),audience:value('距離感・対象'),priority:value('学習優先度'),usageNote:value('使い方メモ'),wordTags:value('単語由来タグ'),format:value('会話形式')});
    const labels=categoryLabels(tags).map(tag=>tag.normalize('NFKC').toLowerCase());
    if (dedicatedVariation) {
      if (labels.includes('conversation') || labels.includes('subtitle') || (value('ターン') && value('話者'))) {
        throw new Error(`${index+1}行目: variation専用CSVに会話・字幕の行は指定できません。`);
      }
      if (!labels.includes('variation')) tags = tags ? `${tags} #variation` : '#variation';
    }
    const isVariation=dedicatedVariation || (labels.includes('variation') && !labels.includes('conversation') && !(conversation.turn && conversation.speaker));
    const variation=isVariation ? normalizeVariationMetadata({groupId:value('セットID'),title:value('セット名'),order:value('順番'),
      type:value('変形タイプ'),instruction:value('練習指示'),point:value('変化ポイント'),answerVariants:value('別解_韓国語'),
      speechStyle:value('話し方'),audience:value('距離感・対象'),usageNote:value('使い方メモ'),category:value('カテゴリ')}) : null;
    if (isVariation) {
      if (!variation.groupId || !variation.order) {
        if (dedicatedVariation) throw new Error(`${index+1}行目: variationにはセットIDと正の整数の順番が必要です。`);
        excludedRows++; warnings.push(`${index+1}行目: variationにはセットIDと正の整数の順番が必要です。`); continue;
      }
      if (!variationOrders.has(variation.groupId)) variationOrders.set(variation.groupId,new Set());
      const orders=variationOrders.get(variation.groupId);
      if (orders.has(variation.order)) throw new Error(`${index+1}行目: variationのセット「${variation.groupId}」の順番「${variation.order}」が重複しています。`);
      orders.add(variation.order);
    }
    cards.push({id,han,kanji,hanja:'',meaning:'',english:'',state:'',flagged:false,kind:'sentence',exampleKo:'',exampleJp:'',answerVariants:[],synonyms:'',
      notes:value('備考'),translation2:value('訳2'),tags,categories:categoryLabels(tags),mainKorean:value('使用韓国語_main'),mainWordId:value('使用単語ID_main'),sentenceRefs,
      ...(Object.keys(conversation).length ? {conversation} : {}),...(variation ? {variation} : {})});
  }
  if (dedicatedVariation && !cards.length) throw new Error('variation CSVに学習できる文章がありません。');
  return {cards,warnings,excludedRows};
}

/** Exact dictionary lookup. Inflected forms are supplied separately, never guessed. */
export function resolveSentenceWords(card, words = []) {
  const warnings=[],issues=[],dictionary=dictionaryFor(words);
  const resolve = ref => {
    const korean=clean(ref.korean), wordId=clean(ref.wordId).replace(/^vocabulary:/u,'');
    const termMatches=word=>clean(word.han)===korean || acceptedVocabularyAnswers(word).includes(korean);
    const matches=(wordId ? dictionary.ids.get(wordId) : dictionary.terms.get(korean)) || [];
    const valid=wordId && korean && matches.some(word=>!termMatches(word)) ? [] : matches;
    const issue=reason=>issues.push({sentenceId:String(card.sourceId ?? card.id).replace(/^sentence:/u,''),column:ref.position?`使用韓国語_${ref.position}`:'使用韓国語_main',korean,wordId,surface:clean(ref.surface),reason});
    if (!valid.length) { warnings.push(`sentence:${card.sourceId ?? card.id}: 単語「${korean || wordId}」がhan_wordsと一致しません。`); issue(matches.length?'韓国語とIDが不一致':wordId?'IDが未登録':'単語が未登録'); }
    if (valid.length>1) { warnings.push(`sentence:${card.sourceId ?? card.id}: 単語「${korean}」に複数候補があります。使用単語IDで指定できます。`); issue('同じ表記に複数候補'); }
    const unique = values => [...new Set(values.map(clean).filter(Boolean))].join('／');
    return {...ref,korean,surface:clean(ref.surface) || korean || valid[0]?.han || '',lemma:valid[0]?.han || korean,
      japanese:clean(ref.translation) || unique(valid.map(word=>word.kanji)),english:unique(valid.map(word=>word.english || word.meaning)),words:valid};
  };
  const refs=card.sentenceRefs || (card.sourceWord ? [{position:1,korean:card.sourceWord.han,wordId:card.sourceWord.sourceId ?? card.sourceWord.id,surface:'',translation:''}] : []);
  const rows=refs.map(resolve);
  const mainTerm=clean(card.mainKorean) || (!card.sentenceRefs && card.sourceWord?.han) || '';
  const mainId=clean(card.mainWordId) || (!card.sentenceRefs && card.sourceWord?.sourceId) || '';
  const main=mainTerm || mainId ? resolve({korean:mainTerm,wordId:mainId,surface:'',translation:''}) : null;
  for (const row of rows) row.main=Boolean(main && (row.words.some(word=>main.words.some(item=>item.id===word.id)) || (!row.wordId && !main.wordId && row.korean===main.korean)));
  return {rows:rows.length ? rows : main ? [{...main,main:true}] : [],main,warnings:[...new Set(warnings)],issues};
}

export function sentenceWordIssues(cards,words) {
  const groups=new Map();
  for (const card of cards) for (const issue of resolveSentenceWords(card,words).issues) {
    const key=JSON.stringify([issue.korean,issue.wordId,issue.reason]);
    if (!groups.has(key)) groups.set(key,{korean:issue.korean,wordId:issue.wordId,reason:issue.reason,surfaces:[],references:[]});
    const group=groups.get(key);
    if (issue.surface && !group.surfaces.includes(issue.surface)) group.surfaces.push(issue.surface);
    const reference=`${issue.sentenceId}:${issue.column}`;
    if (!group.references.includes(reference)) group.references.push(reference);
  }
  return [...groups.values()];
}

export function linkSentenceWords(cards, words) {
  const warnings=[];
  const linked=cards.map(card=>{
    const result=resolveSentenceWords(card,words); warnings.push(...result.warnings);
    const sourceWords=[...new Map([...result.rows.flatMap(row=>row.words),...(result.main?.words || [])].map(word=>[word.id,word])).values()];
    const mainWord=result.main?.words[0] || null;
    return {...card,sourceWords,mainWord,sourceWord:mainWord || sourceWords[0] || null};
  });
  return {cards:linked,warnings:[...new Set(warnings)]};
}

/** Grade a whole source sentence. Word fragments, synonyms and word-level alternatives do not pass. */
export function matchSentenceAnswer(input, answer) {
  const expected = normalizeAnswer(answer), submitted = normalizeAnswer(input);
  return Boolean(expected && submitted && expected === submitted);
}
