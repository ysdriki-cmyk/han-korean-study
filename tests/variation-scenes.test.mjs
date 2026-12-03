import test from 'node:test';
import assert from 'node:assert/strict';
import {variationScenesForLesson,variationSceneOptions,matchesVariationScene,variationLessonSearchText} from '../dist/assets/variation-scenes.js';
import {buildStudySets,cardsForStudySet,setProgress} from '../dist/assets/study-sets.js';
import {renderStudyHome} from '../dist/assets/study-home.js';

const card=(id,order,fields={})=>({id:`sentence:${id}-${order}`,sourceId:`${id}-${order}`,deckId:'sentence',han:`문장 ${order}`,kanji:`文${order}`,variation:{groupId:id,title:`${id}の練習`,order},...fields,tags:`${fields.tags||''} #variation`});
const lesson=(tags,audience='')=>({label:'基本の文',cards:[card('sample',1,{tags,variation:{groupId:'sample',order:1,audience}})]});
const sceneIds=value=>variationScenesForLesson(value).map(scene=>scene.id);

test('broad scenes combine existing genre tags and audience across a whole family',()=>{
  const source=lesson('#旅行 #食事 #variation','親しい友達');
  const before=JSON.stringify(source);
  assert.deepEqual(sceneIds(source),['scene:friends','scene:food','scene:travel']);
  assert.equal(JSON.stringify(source),before);
  assert.deepEqual(sceneIds(lesson('#旅行 #支払い #カード #variation','お店の店員')),['scene:shopping','scene:travel']);
  assert.deepEqual(sceneIds(lesson('＃ＦＯＯＤ ＃ＶＡＲＩＡＴＩＯＮ')),['scene:food']);
  assert.deepEqual(sceneIds(lesson('#variation','初めて会う同年代の知人')),['scene:friends']);
});

test('explicit optional categories override inference and preserve custom multiword labels',()=>{
  const source=lesson('#旅行 #食事','親しい友達');
  source.category='#買い物 #病院での会話';
  assert.deepEqual(sceneIds(source),['scene:shopping',`scene:custom:${encodeURIComponent('病院での会話')}`]);
  assert.equal(variationScenesForLesson(source)[1].label,'病院での会話');
  source.category='#variation';
  assert.deepEqual(sceneIds(source),['scene:friends','scene:food','scene:travel']);
});

test('classification does not guess from a lesson ID, title or Korean/Japanese answer',()=>{
  const source=lesson('#variation #unclassified');
  source.sourceId='var-travel-shop-friends';source.label='友達と買い物・旅行';
  source.cards[0].han='친구랑 여행해요';source.cards[0].kanji='友達と旅行する';
  assert.deepEqual(sceneIds(source),['scene:other']);
});

test('a later row can add a scene without splitting the family or changing its order or IDs',()=>{
  const cards=[card('one',3,{tags:'#買い物 #variation'}),card('one',1),card('one',2,{tags:'#食事 #variation'})];
  const before=JSON.stringify(cards),sets=buildStudySets('sentence',cards,[],{collection:'variation'});
  assert.equal(sets.length,1);assert.equal(sets[0].id,'variation:one');
  assert.deepEqual(sets[0].scenes.map(scene=>scene.id),['scene:shopping','scene:food']);
  assert.deepEqual(cardsForStudySet(cards,sets[0]).map(card=>card.sourceId),['one-1','one-2','one-3']);
  assert.equal(JSON.stringify(cards),before);
});

test('scene counters count each set once while overlapping sets remain in both scenes',()=>{
  const both=variationScenesForLesson(lesson('#買い物 #旅行'));
  const options=variationSceneOptions([{id:'a',scenes:[...both,...both]},{id:'b',scenes:variationScenesForLesson(lesson('#食事'))}]);
  assert.deepEqual(options,[{id:'scene:shopping',label:'買い物',count:1},{id:'scene:food',label:'カフェ・食事',count:1},{id:'scene:travel',label:'旅行・移動',count:1}]);
  const stale=variationSceneOptions([], 'scene:shopping');
  assert.deepEqual(stale,[{id:'scene:shopping',label:'買い物',count:0}]);
});

test('scene filters use exact identities and never treat a category label as a reserved scene ID',()=>{
  const set={group:'旅行',scenes:variationScenesForLesson(lesson('#旅行 #買い物'))};
  assert.equal(matchesVariationScene(set,'all'),true);
  assert.equal(matchesVariationScene(set,'旅行'),true);
  assert.equal(matchesVariationScene(set,'scene:travel'),true);
  assert.equal(matchesVariationScene(set,'scene:shopping'),true);
  for(const value of ['scene:shop','scene:friends','旅行・','scene:travel-extra'])assert.equal(matchesVariationScene(set,value),false);
  assert.equal(matchesVariationScene({group:'scene:friends',scenes:[]},'scene:friends'),false);
});

test('home scene selection scopes the list and single nearby start button, including secondary memberships',()=>{
  const cards=[card('friends',1,{tags:'#近況'}),card('shop',1,{tags:'#買い物 #旅行'}),card('travel',1,{tags:'#旅行'})];
  const sets=buildStudySets('sentence',cards,[],{collection:'variation'}).map(set=>({...set,count:1,unpracticed:true}));
  const render=fields=>renderStudyHome({activeDeck:'sentence',sentenceCollection:'variation',courses:[{id:'sentence',label:'sentence'}],sets,...fields});
  const html=render({group:'scene:travel'});
  assert.ok(html.includes('data-set-group="scene:travel" aria-pressed="true"'));
  assert.ok(html.includes('旅行・移動で練習する'));
  assert.equal((html.match(/data-start-practice/g)||[]).length,1);
  assert.ok(html.indexOf('data-start-practice')>html.indexOf('シーンで選ぶ'));
  assert.ok(html.includes('data-start-set="variation:shop"'));
  assert.ok(html.includes('data-start-set="variation:travel"'));
  assert.ok(!html.includes('data-start-set="variation:friends"'));
  assert.ok(html.includes('2 セット'));
  assert.ok(html.includes('data-list-group="scene:travel"'));
  assert.ok(html.includes('旅行・移動の例文をまとめて一覧'));
  const empty=render({group:'scene:work'});
  assert.ok(empty.includes('data-start-practice disabled'));
  assert.ok(empty.includes('0 セット'));
  assert.ok(!empty.includes('data-start-set='));
  const practiced=render({group:'scene:shopping',sets:sets.map(set=>({...set,unpracticed:false}))});
  assert.ok(practiced.includes('未演習のセットはありません'));
  assert.ok(practiced.includes('data-start-set="variation:shop"'));
});

test('scene labels and metadata participate in search, and custom labels remain escaped',()=>{
  const source=lesson('#買い物','お店の店員');
  assert.ok(variationLessonSearchText(source).includes('買い物'));
  assert.ok(variationLessonSearchText(source).includes('お店の店員'));
  const scenes=variationScenesForLesson({...source,category:'<img src=x>"'});
  const html=renderStudyHome({activeDeck:'sentence',sentenceCollection:'variation',sets:[{id:'variation:x',label:'x',count:1,scenes}],group:scenes[0].id});
  assert.ok(!html.includes('<img src=x>'));
  assert.ok(html.includes('&lt;img src=x&gt;&quot;'));
});

test('scene grouping leaves direction-specific progress unchanged',()=>{
  const cards=[card('shop',1,{tags:'#買い物 #旅行'}),card('shop',2,{tags:'#買い物'})];
  const records={'sentence:shop-1':{assessments:{read:{rating:'good',attempts:1},write:{rating:'again',attempts:1}}}};
  const before=JSON.stringify(records),[set]=buildStudySets('sentence',cards,[],{collection:'variation'});
  const members=cardsForStudySet(cards,set);
  assert.equal(setProgress(members,records,'read').counts.good,1);
  assert.equal(setProgress(members,records,'write').counts.again,1);
  assert.equal(members.length,2);assert.equal(JSON.stringify(records),before);
});
