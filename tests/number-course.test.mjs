import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCSV} from '../dist/assets/core.js';
import {numberCourseCards} from '../dist/assets/number-course.js';
import {hanReviewCards} from '../dist/assets/han-review.js';
import {parseVariationContent,combineSentenceSources} from '../dist/assets/variation-content.js';
import {sentenceCollectionCards} from '../dist/assets/sentence-collections.js';
import {buildVariationLessons,matchVariationAnswer} from '../dist/assets/variations.js';
import {buildStudySets,cardsForStudySet} from '../dist/assets/study-sets.js';
import {filterVariationLessons,buildLessonLibrary} from '../dist/assets/lesson-library.js';
import {renderStudyHome} from '../dist/assets/study-home.js';
import {createLearningBackup,parseLearningBackup,stringifyLearningBackup,LEARNING_STORAGE_KEYS} from '../dist/assets/learning-backup.js';

test('number CSV retains the 29-column format and 50 complete families with stable unique IDs',()=>{
  const csv=readFileSync(new URL('../dist/data/number-course.csv',import.meta.url),'utf8');
  const matrix=parseCSV(csv),headers=parseCSV(readFileSync(new URL('../docs/templates/variation.csv',import.meta.url),'utf8'))[0];
  assert.deepEqual(matrix[0],headers);assert.equal(headers.length,29);
  assert.deepEqual(parseVariationContent(csv).cards,numberCourseCards);
  assert.equal(numberCourseCards.length,320);
  const sets=buildStudySets('sentence',numberCourseCards,[],{collection:'variation'});
  assert.equal(sets.length,50);const ids=new Set();
  for(const set of sets){
    const members=cardsForStudySet(numberCourseCards,set);
    assert.ok(members.length>=6);
    assert.deepEqual(members.map(card=>card.variation.order),members.map((_,i)=>i+1));
    for(const card of members){
      assert.ok(card.id.startsWith('sentence:var_numbers_'));assert.ok(!ids.has(card.id));ids.add(card.id);
      assert.ok(card.variation.point && card.variation.instruction && card.variation.usageNote);
      assert.ok(card.sentenceRefs.length && card.sentenceRefs.length<=10);
      assert.doesNotMatch(card.han,/[0-9０-９]/u);
      assert.ok(matchVariationAnswer(card.han,card));
    }
  }
  assert.equal(ids.size,320);
});

test('number course scenes, aggregate library and ordinary variation remain separated from han review',()=>{
  const ordinary=parseVariationContent(readFileSync(new URL('../dist/data/variation.csv',import.meta.url),'utf8')).cards;
  const combined=combineSentenceSources([],[...ordinary,...numberCourseCards,...hanReviewCards]);
  assert.equal(sentenceCollectionCards(combined,'han-review').length,197);
  assert.equal(sentenceCollectionCards(combined,'variation').length,ordinary.length+320);
  const lessons=buildVariationLessons(sentenceCollectionCards(combined,'variation'));
  const selected=filterVariationLessons(lessons,{group:'scene:numbers'});
  assert.equal(selected.length,50);
  const library=buildLessonLibrary({collection:'variation',lessons,group:'scene:numbers'});
  assert.equal(library.cards.length,320);assert.equal(new Set(library.cards.map(card=>card.id)).size,320);
  const age=filterVariationLessons(lessons,{group:'scene:numbers',query:'年上'});
  assert.ok(age.length>0 && age.every(lesson=>lesson.sourceId.startsWith('numbers-')));
});

test('critical unit readings are explicit and digit-only shortcuts do not pass writing assessment',()=>{
  const expected={
    'var_numbers_clock_003':'지금 세 시 십오 분이에요.',
    'var_numbers_calendar_002':'유월 육 일에 출발해요.',
    'var_numbers_calendar_003':'시월 십 일에 돌아와요.',
    'var_numbers_age_002':'저는 스물한 살이에요.',
    'var_numbers_age_gap_002':'저는 니키 씨보다 두 살 많은 서른두 살이에요.',
    'var_numbers_servings_001':'삼겹살 이 인분 주세요.',
    'var_numbers_honor_people_005':'두 분은 이 분만 기다려 주세요.',
    'var_numbers_price_005':'이건 십만 오천 원이에요.',
    'var_numbers_phone_002':'끝 네 자리는 일이공삼이에요.',
  };
  for(const [id,text] of Object.entries(expected))assert.equal(numberCourseCards.find(card=>card.sourceId===id)?.han,text);
  const clock=numberCourseCards.find(card=>card.sourceId==='var_numbers_clock_003');
  assert.ok(!matchVariationAnswer('지금 3시 15분이에요.',clock));
  assert.ok(!matchVariationAnswer('지금 삼 시 열다섯 분이에요.',clock));
});

test('number course entry offers set selection, whole-course random, library and CSV only within variation',()=>{
  const sets=buildStudySets('sentence',numberCourseCards,[],{collection:'variation'}).map(set=>({...set,total:6}));
  const options={courses:[{id:'sentence',available:true}],sets,activeDeck:'sentence',sentenceCollection:'variation',numberProgress:{total:320,lessonCount:50}};
  const html=renderStudyHome(options);
  for(const marker of ['数字特訓','50セット・320文','data-open-number-course','data-start-random-numbers','data-list-group="scene:numbers"','./data/number-course.csv'])assert.ok(html.includes(marker),marker);
  for(const sentenceCollection of ['core','extra','conversation','han-review'])assert.ok(!renderStudyHome({...options,sentenceCollection}).includes('data-start-random-numbers'));
});

test('number random selection survives learning backup without replacing record IDs',()=>{
  const studySets={version:1,selected:{sentence:'variation:numbers:random'},sentenceCollection:'variation',sentenceSelections:{variation:'variation:numbers:random'}};
  const data=new Map([[LEARNING_STORAGE_KEYS.learning,JSON.stringify({version:3,records:{}})],[LEARNING_STORAGE_KEYS.studySets,JSON.stringify(studySets)]]);
  const result=parseLearningBackup(stringifyLearningBackup(createLearningBackup({getItem:key=>data.get(key)??null},{origin:'https://study.test'})));
  assert.equal(result.data.studySets.selected.sentence,'variation:numbers:random');
});
