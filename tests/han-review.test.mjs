import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hanReviewCards} from '../dist/assets/han-review.js';
import {parseVariationContent,combineSentenceSources} from '../dist/assets/variation-content.js';
import {sentenceCollectionCards} from '../dist/assets/sentence-collections.js';
import {buildStudySets,cardsForStudySet} from '../dist/assets/study-sets.js';
import {buildVariationLessons,matchVariationAnswer} from '../dist/assets/variations.js';
import {buildLessonLibrary} from '../dist/assets/lesson-library.js';
import {renderStudyHome} from '../dist/assets/study-home.js';
import {createLearningBackup,stringifyLearningBackup,parseLearningBackup,LEARNING_STORAGE_KEYS} from '../dist/assets/learning-backup.js';

test('bundled han review and downloadable CSV have identical stable cards and remain isolated from other collections',()=>{
  const csv=readFileSync(new URL('../dist/data/han-review.csv',import.meta.url),'utf8');
  assert.deepEqual(parseVariationContent(csv).cards,hanReviewCards);
  const ordinary=parseVariationContent('id_sentence,例文_韓国語,例文_日本語,セットID,順番\nordinary,가요.,行きます。,go,1').cards;
  const combined=combineSentenceSources([],ordinary.concat(hanReviewCards));
  assert.equal(sentenceCollectionCards(combined,'variation').length,1);
  assert.deepEqual(sentenceCollectionCards(combined,'han-review'),hanReviewCards);
  for(const collection of ['core','extra','conversation'])assert.equal(sentenceCollectionCards(hanReviewCards,collection).length,0);
  const sets=buildStudySets('sentence',combined,[],{collection:'han-review'});
  assert.equal(sets.length,33);assert.equal(hanReviewCards.length,197);
  const all=new Set();
  for(const set of sets){
    const members=cardsForStudySet(combined,set);
    assert.ok(members.length>=5);
    assert.deepEqual(members.map(card=>card.variation.order),Array.from({length:members.length},(_,i)=>i+1));
    for(const card of members){
      assert.ok(!all.has(card.id));all.add(card.id);
      assert.ok(card.variation.point && card.variation.instruction);
      assert.ok(card.sentenceRefs.length && card.sentenceRefs.length<=10);
      assert.ok(matchVariationAnswer(card.han,card));
    }
  }
  assert.equal(all.size,197);
  assert.ok(hanReviewCards.some(card=>card.han==='도착하면 연락해 주세요.'));
  assert.ok(hanReviewCards.some(card=>card.han==='도착하면 연락할게요.'));
  assert.ok(hanReviewCards.some(card=>card.variation.point.includes('오랜만이다')));
});

test('han review scenes aggregate complete families and the course has an entry and an independent start button',()=>{
  const lessons=buildVariationLessons(hanReviewCards),sets=buildStudySets('sentence',hanReviewCards,[],{collection:'han-review'});
  const data=buildLessonLibrary({collection:'han-review',lessons,group:'scene:food'});
  assert.ok(data.lessons.length>1);
  assert.equal(data.cards.length,data.lessons.reduce((sum,lesson)=>sum+lesson.cards.length,0));
  assert.ok(data.lessons.every(lesson=>data.lessonByCard.has(lesson.baseCard.id)));
  const courses=[{id:'sentence',label:'例文',count:0},{id:'han-review',label:'han復習',count:197}];
  const html=renderStudyHome({courses,activeDeck:'sentence',sentenceCollection:'han-review',sets:sets.map(set=>({...set,total:6,unpracticed:true})),hanReviewProgress:{lessonCount:33}});
  assert.ok(html.includes('han復習'));
  assert.ok(html.includes('data-sentence-collection="han-review" aria-pressed="true"'));
  assert.ok(html.includes('data-start-practice>練習を開始する'));
  assert.ok(html.includes('data-start-random-review>全文章をランダムで練習'));
  assert.ok(html.includes('全197文・練習済みも含めてシャッフル'));
  assert.ok(html.includes('data-list-group="scene:food"'));
  assert.ok(html.includes('./data/han-review.csv'));
  assert.ok(!html.includes('data-conversation-details'));
});

test('whole-course random remains available when a scene has no unpracticed sets or search matches',()=>{
  const courses=[{id:'sentence',count:0},{id:'han-review',label:'han復習',count:197,available:true}];
  const sets=buildStudySets('sentence',hanReviewCards,[],{collection:'han-review'}).map(set=>({...set,total:6,unpracticed:false}));
  const html=renderStudyHome({courses,sets,activeDeck:'sentence',sentenceCollection:'han-review',query:'no match',group:'scene:food'});
  assert.ok(html.includes('data-start-practice disabled'));
  assert.ok(html.includes('data-start-random-review>全文章をランダムで練習'));
  const empty=renderStudyHome({courses:[{id:'han-review',count:0}],activeDeck:'sentence',sentenceCollection:'han-review'});
  assert.ok(empty.includes('data-start-random-review disabled'));
  for(const collection of ['core','extra','variation','conversation']) {
    assert.ok(!renderStudyHome({courses,sets,activeDeck:'sentence',sentenceCollection:collection}).includes('data-start-random-review'));
  }
});

test('han review course and selected set round-trip through learning backup without changing ordinary selections',()=>{
  const studySets={version:1,selected:{kanji:'essential',vocabulary:'all',sentence:'variation:han-review-contact'},sentenceCollection:'han-review',
    sentenceSelections:{core:'default:all',extra:'all',conversation:'conversation:greet',variation:'variation:go','han-review':'variation:han-review-contact'}};
  const values=new Map([[LEARNING_STORAGE_KEYS.learning,JSON.stringify({version:3,records:{}})],[LEARNING_STORAGE_KEYS.studySets,JSON.stringify(studySets)]]);
  const backup=createLearningBackup({getItem:key=>values.get(key)??null},{now:'2026-12-16T12:00:00Z',origin:'https://study.test'});
  const restored=parseLearningBackup(stringifyLearningBackup(backup));
  assert.deepEqual(restored.data.studySets,studySets);
});
