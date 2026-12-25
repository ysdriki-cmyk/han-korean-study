import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {makeSession} from '../dist/assets/core.js';
import {makePracticeSession} from '../dist/assets/practice.js';
import {mistakeCoolingDown} from '../dist/assets/review.js';
import {sentenceCollectionCards} from '../dist/assets/sentence-collections.js';
import {buildStudySets,cardsForStudySet} from '../dist/assets/study-sets.js';
import {buildConversationLessons} from '../dist/assets/conversations.js';
import {buildVariationLessons} from '../dist/assets/variations.js';
import {filterVariationLessons} from '../dist/assets/lesson-library.js';
import {renderStudyHome} from '../dist/assets/study-home.js';
import {hanReviewCards} from '../dist/assets/han-review.js';
import {numberCourseCards} from '../dist/assets/number-course.js';
import {renderConversationPrompt,renderConversationSpeaker,renderConversationNotes} from '../dist/assets/conversation-view.js';
import {createLearningBackup,stringifyLearningBackup,parseLearningBackup,LEARNING_STORAGE_KEYS} from '../dist/assets/learning-backup.js';

const card=(id,tags='')=>({id:`sentence:${id}`,sourceId:id,deckId:'sentence',tags,han:`${id} 한국어`,kanji:`${id}日本語`});
const conversation=['a','b'].flatMap(lessonId=>[1,2].map(turn=>({...card(`${lessonId}${turn}`,'#conversation'),conversation:{lessonId,turn,speaker:turn===1?'A':'B'}})));
const source={
  kanji:[1,2,3].map(n=>({id:`kanji:${n}`,sourceId:String(n),deckId:'kanji',han:'가',kanji:`漢${n}`,essential:n===1})),
  vocabulary:[1,2,3,4].map(n=>({id:`vocabulary:${n}`,sourceId:String(n),deckId:'vocabulary',han:`단어${n}`,kanji:`単語${n}`})),
  sentence:[card('core1'),card('core2'),card('extra1','#subtitle'),card('extra2','#subtitle'),...conversation,...hanReviewCards,...numberCourseCards],
};
const appSource=readFileSync(new URL('../dist/assets/app.js',import.meta.url),'utf8');
function appFunction(name){
  const start=appSource.indexOf(`function ${name}(`),end=appSource.indexOf('\nfunction ',start+1);
  assert.ok(start>=0,name);return appSource.slice(start,end<0?undefined:end);
}
function application(activeDeck,sentenceCollection='core'){
  const cards=source[activeDeck],records=Object.fromEntries(cards.map((item,i)=>[item.id,{assessments:{read:{rating:'solid',attempts:i+1,dueAt:'2099-01-01T00:00:00Z'}}}]));
  let writes=0,sample=0;
  const context=vm.createContext({activeDeck,sentenceCollection,cards,records,deckData:new Map(Object.entries(source).map(([id,cards])=>[id,{cards}])),
    selectedSetIds:{kanji:'essential',vocabulary:'all',sentence:'default:all'},homeGroup:'missing',homeQuery:'no match',conversationFilters:{speaker:'missing'},libraryScope:{collection:sentenceCollection},
    settings:{mode:'read',sessionType:'review',scope:'essential',shuffle:false,limit:'1',ratings:[],includeDue:false,excludeRecentDays:90,recentMistakesDays:7},
    selected:new Set(['old']),revealedRows:new Set(),rankFilter:'solid',page:3,view:'home',lastVariationLessonId:'',lastConversationLessonId:'',
    session:[],sessionCards:[],sessionLesson:null,sentenceWordMode:null,composing:false,compositionEndedAt:0,initialCount:0,sessionScope:'all',hintSeeds:new Map(),
    position:0,revealed:false,writeResult:null,submitted:'',answers:new Map(),cardViews:new Map(),advancedPositions:new Set(),
    sentenceCollectionCards,buildVariationLessons,buildConversationLessons,cardsForStudySet,filterVariationLessons,
    makeSession:(items,options)=>makeSession(items,{...options,random:()=>sample}),makePracticeSession,mistakeCoolingDown,
    availableStudySets:()=>buildStudySets(activeDeck,cards,[],{collection:context.sentenceCollection}),
    defaultVariationSet(){throw new Error('unexpected ordered fallback');},defaultConversationSet(){throw new Error('unexpected conversation fallback');},
    pool(){throw new Error('whole shuffle used filtered pool');},
    $:()=>({value:''}),savePreferences(){writes++;},syncSettingsForm(){},clearLibrarySentence(){},kanjiPromptChoices:()=>[],
    updateCourseChrome(){},renderOverview(){},renderCard(){},speakQuestion(){},setView(next){context.view=next;},
    esc:value=>String(value),icon:()=>'',
  });
  const names=['inConversation','inVariation','inRandomNumbers','inAllRandomPractice','inOrderedLesson','allVariationLessons','allConversationLessons','numberPracticeCards','wholeCourseCards','activeStudySet','studyCards','startAllRandomPractice','startSession','chooseStudySet','renderComplete','handleCardAction'];
  vm.runInContext(`${names.map(appFunction).join('\n')}\nglobalThis.api={startAllRandomPractice,startSession,chooseStudySet,renderComplete,handleCardAction};`,context);
  return {context,api:context.api,get writes(){return writes;},set sample(value){sample=value;}};
}
const ids=cards=>Array.from(cards,card=>card.id);

test('all courses shuffle the whole selected collection once regardless of sets, searches, history or limits',()=>{
  for(const [deck,collection] of [['kanji','core'],['vocabulary','core'],...['core','extra','conversation','variation','han-review'].map(collection=>['sentence',collection])]){
    const app=application(deck,collection),before=JSON.stringify(app.context.records);
    const expected=deck==='sentence'?sentenceCollectionCards(source.sentence,collection):source[deck];
    const original=ids(expected);
    app.api.startAllRandomPractice();
    assert.equal(app.context.view,'study',`${deck}/${collection}`);
    assert.equal(app.context.sessionLesson,null);
    assert.equal(app.context.session.length,expected.length);
    assert.deepEqual(new Set(ids(app.context.session)),new Set(original));
    assert.notDeepEqual(ids(app.context.session),original);
    assert.equal(new Set(ids(app.context.session)).size,expected.length);
    assert.deepEqual(ids(expected),original);
    assert.equal(JSON.stringify(app.context.records),before);
    assert.equal(app.context.settings.limit,'1');assert.deepEqual(Array.from(app.context.settings.ratings),[]);
    app.context.settings.mode='write';app.sample=.5;app.api.startSession();
    assert.equal(app.context.session.length,expected.length);assert.equal(app.context.position,0);
    assert.equal(JSON.stringify(app.context.records),before);
    const complete={innerHTML:''};app.api.renderComplete(complete);
    assert.match(complete.innerHTML,/シャッフル演習完了/u);assert.match(complete.innerHTML,/data-action="reshuffle-all"/u);
    app.context.position=expected.length;app.sample=.8;app.api.handleCardAction('reshuffle-all');
    assert.equal(app.context.position,0);assert.equal(app.context.session.length,expected.length);
  }
});

test('explicit lesson starts leave whole shuffle and preserve the lesson order',()=>{
  for(const [collection,id] of [['conversation','conversation:b'],['variation','variation:numbers-age'],['han-review','variation:han-review-contact']]){
    const app=application('sentence',collection);app.api.startAllRandomPractice();app.api.chooseStudySet(id);
    assert.equal(app.context.sessionLesson.id,id);
    assert.equal(app.context.session[0].conversation?.turn ?? app.context.session[0].variation?.order,1);
    assert.ok(app.context.session.length<source.sentence.length);
  }
});

test('explicit custom card sessions leave shuffle instead of silently widening the selected cards',()=>{
  const app=application('vocabulary');app.api.startAllRandomPractice();
  app.api.startSession([source.vocabulary[1]],{all:true});
  assert.equal(app.context.selectedSetIds.vocabulary,'default:all');
  assert.deepEqual(ids(app.context.session),[source.vocabulary[1].id]);
});

test('an empty collection never falls back to another course',()=>{
  const app=application('sentence','core');app.context.cards=source.sentence.filter(card=>card.tags);
  app.api.startAllRandomPractice();assert.equal(app.context.view,'home');assert.equal(app.context.session.length,0);assert.equal(app.writes,0);
});

test('every home offers a single whole shuffle independent of its filtered lesson list',()=>{
  for(const [activeDeck,sentenceCollection] of [['kanji','core'],['vocabulary','core'],...['core','extra','conversation','variation','han-review'].map(collection=>['sentence',collection])]){
    const html=renderStudyHome({courses:[{id:activeDeck,count:5,available:true}],activeDeck,sentenceCollection,sets:[],query:'missing',group:'missing',allRandomCount:5});
    assert.equal((html.match(/data-start-all-random/g)||[]).length,1);
    assert.ok(html.includes('data-start-all-random>全部シャッフルで演習'));
    const empty=renderStudyHome({activeDeck,sentenceCollection,allRandomCount:0});
    assert.ok(empty.includes('data-start-all-random disabled'));
  }
});

test('shuffle selections round-trip for all sentence collections and word courses through backup',()=>{
  const studySets={version:1,selected:{kanji:'random:all',vocabulary:'random:all',sentence:'conversation:random'},sentenceCollection:'conversation',
    sentenceSelections:Object.fromEntries(['core','extra','conversation','variation','han-review'].map(id=>[id,`${id}:random`]))};
  const values=new Map([[LEARNING_STORAGE_KEYS.learning,JSON.stringify({version:3,records:{}})],[LEARNING_STORAGE_KEYS.studySets,JSON.stringify(studySets)]]);
  const saved=parseLearningBackup(stringifyLearningBackup(createLearningBackup({getItem:key=>values.get(key)??null})));
  assert.deepEqual(saved.data.studySets,studySets);
});

test('the actual shuffled conversation card resolves its own previous utterance independently of session position',()=>{
  const app=application('sentence','conversation'),context=app.context;
  const current=conversation.find(card=>card.sourceId==='b2');
  context.session=[current,...conversation.filter(card=>card.id!==current.id)];
  context.position=0;context.sessionLesson=null;context.settings.mode='write';
  const element={innerHTML:'',dataset:{},setAttribute(){},classList:{toggle(){}}};
  Object.assign(context,{
    $:()=>element,loaded:true,speaker:{stop(){}},sentenceWordSheet:{refresh(){},inlineState:()=>null},
    rank:()=> 'unseen',badge:()=>'',cardNavigation:()=>'',assessmentButtons:()=>'',
    questionMarkup:card=>`<p>${card.kanji}</p>`,answerRows:card=>card.han,
    renderConversationPrompt,renderConversationSpeaker,renderConversationNotes,
    renderSentenceWords:()=>'<section>使用単語</section>',
  });
  const before=JSON.stringify(context.records);
  vm.runInContext(`${appFunction('renderCard')}\nrenderCard();`,context);
  assert.match(element.innerHTML,/<details class="conversation-random-context">/u);
  assert.ok(element.innerHTML.includes(conversation.find(card=>card.sourceId==='b1').han));
  assert.ok(!element.innerHTML.includes(conversation.find(card=>card.sourceId==='a1').han));
  assert.ok(!element.innerHTML.includes(current.han));
  assert.match(element.innerHTML,/話者 B/u);
  context.revealed=true;vm.runInContext('renderCard();',context);
  assert.ok(element.innerHTML.includes(current.han));assert.ok(element.innerHTML.includes('使用単語'));
  assert.equal(JSON.stringify(context.records),before);
});
