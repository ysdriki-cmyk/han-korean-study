import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLessonLibrary, filterVariationLessons, renderLibraryLessonHeading } from '../dist/assets/lesson-library.js';
import { buildVariationLessons } from '../dist/assets/variations.js';
import { renderSentenceNavigation } from '../dist/assets/sentence-navigation.js';

const reply=(id,turn,fields={})=>({id:`sentence:${id}-${turn}`,han:`문장 ${turn}`,kanji:`文${turn}`,conversation:{turn,...fields}});
const conversations=[
  {id:'conversation:travel',sourceId:'06-07',label:'韓国での移動',category:'日本・韓国の文化',cards:[reply('travel',1,{speaker:'A',speechStyle:'丁寧'}),reply('travel',2,{speaker:'B',speechStyle:'丁寧'})]},
  {id:'conversation:lost',sourceId:'06-05',label:'旅行で迷子',category:'日本・韓国の文化',cards:[reply('lost',1,{speaker:'A',speechStyle:'タメ口'}),reply('lost',2,{speaker:'B',speechStyle:'タメ口'})]},
  {id:'conversation:work',sourceId:'03-01',label:'仕事の内容',category:'仕事・生活',cards:[reply('work',1,{speaker:'A'})]},
];
const variation=(id,order,tags)=>({id:`sentence:${id}-${order}`,deckId:'sentence',han:`${id} ${order}`,kanji:`文${order}`,tags:`#variation ${tags}`,variation:{groupId:id,title:id,order}});

test('a conversation genre library includes every matching lesson and its ordered utterances',()=>{
  const before=JSON.stringify(conversations);
  const data=buildLessonLibrary({collection:'conversation',lessons:conversations,group:'旅先で使う'});
  assert.deepEqual(data.lessons.map(lesson=>lesson.id),['conversation:travel','conversation:lost']);
  assert.deepEqual(data.cards.map(card=>card.id),['sentence:travel-1','sentence:travel-2','sentence:lost-1','sentence:lost-2']);
  assert.equal(data.lessonByCard.get('sentence:lost-2'),conversations[1]);
  const scoped=buildLessonLibrary({collection:'conversation',lessons:conversations,group:'旅先で使う',filters:{speechStyle:'丁寧'}});
  assert.deepEqual(scoped.cards.map(card=>card.id),['sentence:travel-1','sentence:travel-2']);
  assert.equal(buildLessonLibrary({collection:'conversation',lessons:conversations,group:'旅先で使う',query:'仕事'}).cards.length,0);
  assert.equal(JSON.stringify(conversations),before);
});

test('overlapping variation scenes retain whole families once, including their base sentences',()=>{
  const lessons=buildVariationLessons([variation('shop',2,'#買い物 #旅行'),variation('shop',1,'#買い物 #旅行'),variation('go',1,'#旅行'),variation('food',1,'#食事')]);
  const data=buildLessonLibrary({collection:'variation',lessons,group:'scene:travel'});
  assert.deepEqual(data.lessons.map(lesson=>lesson.id),['variation:go','variation:shop']);
  assert.deepEqual(data.cards.map(card=>card.id),['sentence:go-1','sentence:shop-1','sentence:shop-2']);
  assert.equal(new Set(data.cards.map(card=>card.id)).size,3);
  assert.deepEqual(filterVariationLessons(lessons,{group:'scene:travel',query:'shop'}).map(lesson=>lesson.id),['variation:shop']);
  assert.equal(buildLessonLibrary({collection:'variation',lessons,group:'scene:work'}).cards.length,0);
  assert.equal(buildLessonLibrary({collection:'extra',lessons}).cards.length,0);
});

test('aggregate lesson headings escape source text and launch the correct complete lesson',()=>{
  const html=renderLibraryLessonHeading({id:'variation:x" onclick="bad',label:'<img src=x>',cards:[{},{}]},'variation');
  assert.ok(html.includes('&lt;img src=x&gt;'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('data-start-set="variation:x&quot; onclick=&quot;bad"'));
  assert.ok(html.includes('2文'));
  assert.equal(renderLibraryLessonHeading(null,'conversation'),'');
});

test('collapsed collection picker has live counts, selection and unavailable states',()=>{
  const html=renderSentenceNavigation({active:'conversation',available:true,extra:1378,conversation:215,variation:67});
  assert.equal((html.match(/data-sentence-collection=/g)||[]).length,4);
  assert.ok(html.includes('data-sentence-collection="conversation" aria-pressed="true"'));
  assert.ok(html.includes('extra 追加の例文、1,378枚'));
  assert.ok(html.includes('variation 一つの文を変形する、67セット'));
  assert.equal((renderSentenceNavigation().match(/ disabled/g)||[]).length,4);
  assert.ok(html.includes('data-home-picker>'));
  assert.ok(!html.includes('data-home-picker open'));
});
