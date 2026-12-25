import { categoryLabels } from './sheet-fields.js';

const clean=value=>String(value??'').normalize('NFC').trim();
const identity=value=>clean(value).normalize('NFKC').toLocaleLowerCase('ja-JP');
const SCENES=Object.freeze([
  {id:'scene:numbers',label:'数字特訓',aliases:['数字特訓']},
  {id:'scene:friends',label:'友達との会話',aliases:['友達との会話','友達','友人','知人','日常','近況','あいさつ','挨拶','週末','休日','予定','会う','感想','比較','かわいい','気持ち','好み','friends','daily','chat']},
  {id:'scene:shopping',label:'買い物',aliases:['買い物','買い物での会話','ショッピング','服','支払い','カード','現金','お釣り','値段','レシート','会計','shopping','shop','payment']},
  {id:'scene:food',label:'カフェ・食事',aliases:['カフェ・食事','カフェ','食事','飲食店','飲食','料理','飲み物','グルメ','food','cafe','restaurant']},
  {id:'scene:travel',label:'旅行・移動',aliases:['旅行・移動','旅行','韓国','移動','タクシー','場所','場所を尋ねる','交通','道案内','宿泊','ホテル','travel','transport']},
  {id:'scene:introduction',label:'自己紹介・語学',aliases:['自己紹介・語学','自己紹介','年齢','韓国語','日本語','語学','語学力','language','introduction']},
  {id:'scene:work',label:'仕事・学校',aliases:['仕事・学校','仕事','学校','授業','就職','職場','work','school']},
  {id:'scene:other',label:'その他',aliases:['その他']},
].map(Object.freeze));
const aliases=new Map(SCENES.flatMap(scene=>scene.aliases.map(alias=>[identity(alias),scene])));
const publicScene=scene=>({id:scene.id,label:scene.label});
const compare=(a,b)=>a.localeCompare(b,'ja',{numeric:true});
const sceneOrder=id=>id==='scene:other'?999:SCENES.findIndex(scene=>scene.id===id)<0?SCENES.length-1:SCENES.findIndex(scene=>scene.id===id);

/** Classification reads metadata only. IDs, model answers and learning records stay intact. */
export function variationScenesForLesson(lesson={}) {
  const cards=Array.isArray(lesson.cards)?lesson.cards:[];
  const explicit=[...new Set([lesson.category,...cards.map(card=>card.variation?.category)].flatMap(categoryLabels))]
    .filter(label=>!['variation','conversation','subtitle'].includes(identity(label)));
  const found=new Map();
  const add=scene=>found.set(scene.id,publicScene(scene));
  // An optional category cell is an explicit override; preserve custom labels too.
  if(explicit.length)for(const label of explicit){
    const known=aliases.get(identity(label));
    add(known||{id:`scene:custom:${encodeURIComponent(clean(label))}`,label:clean(label)});
  }
  else for(const card of cards){
    for(const label of categoryLabels(card.tags)){
      const scene=aliases.get(identity(label));if(scene)add(scene);
    }
    if(/友達|友人|知人|知り合い|同年代/u.test(clean(card.variation?.audience)))add(SCENES.find(scene=>scene.id==='scene:friends'));
  }
  return found.size?[...found.values()].sort((a,b)=>sceneOrder(a.id)-sceneOrder(b.id)||compare(a.label,b.label)):[publicScene(SCENES.at(-1))];
}

/** Both the visible list and random lesson selection use the exact same membership rule. */
export function matchesVariationScene(set,group='all') {
  return group==='all'||(!String(group).startsWith('scene:')&&set?.group===group)||(Array.isArray(set?.scenes)&&set.scenes.some(scene=>scene.id===group));
}

export function variationSceneOptions(sets=[],selected='all') {
  const options=new Map();
  for(const set of sets){
    const seen=new Set();
    for(const scene of Array.isArray(set.scenes)?set.scenes:[]){
      if(!scene?.id||!scene.label||seen.has(scene.id))continue;
      seen.add(scene.id);
      if(!options.has(scene.id))options.set(scene.id,{id:scene.id,label:scene.label,count:0});
      options.get(scene.id).count++;
    }
  }
  if(selected!=='all'&&!options.has(selected)){
    const known=SCENES.find(scene=>scene.id===selected);
    if(known)options.set(selected,{...publicScene(known),count:0});
  }
  return [...options.values()].sort((a,b)=>sceneOrder(a.id)-sceneOrder(b.id)||compare(a.label,b.label));
}

export function variationLessonSearchText(lesson={}) {
  return [lesson.label,lesson.category,...variationScenesForLesson(lesson).map(scene=>scene.label),
    ...(lesson.cards||[]).flatMap(card=>[card.han,card.kanji,card.tags,card.variation?.audience,card.variation?.type,card.variation?.instruction,card.variation?.usageNote])]
    .filter(Boolean).join(' ');
}
