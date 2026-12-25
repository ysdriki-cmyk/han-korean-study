import { filterConversationLessons } from './conversation-filters.js?v=3';
import { matchesVariationScene, variationScenesForLesson, variationLessonSearchText } from './variation-scenes.js?v=20261225-2';

const normalize=value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ja-JP');
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

/** Use the same set membership for browsing a scene and starting its practice. */
export function filterVariationLessons(lessons=[],{group='all',query=''}={}) {
  const needle=normalize(query).trim();
  return lessons.filter(lesson=>{
    const scenes=variationScenesForLesson(lesson),label=lesson.category||scenes[0].label;
    return matchesVariationScene({group:label,scenes},group)
      && (!needle||normalize(`${lesson.label} ${label} ${variationLessonSearchText(lesson)}`).includes(needle));
  });
}

/** A browsing scope never replaces saved lesson selections or learning IDs. */
export function buildLessonLibrary({collection,lessons=[],group='all',query='',filters={}}={}) {
  const matching=collection==='conversation'?filterConversationLessons(lessons,{group,query,filters})
    :['variation','han-review'].includes(collection)?filterVariationLessons(lessons,{group,query}):[];
  const cards=[],lessonByCard=new Map();
  for(const lesson of matching)for(const card of lesson.cards){
    if(lessonByCard.has(card.id))continue;
    cards.push(card);lessonByCard.set(card.id,lesson);
  }
  return {lessons:matching,cards,lessonByCard};
}

export function renderLibraryLessonHeading(lesson,collection) {
  if(!lesson)return '';
  const variation=['variation','han-review'].includes(collection);
  const action=variation?'このセットを練習':'このレッスンを開始';
  return `<tr class="library-lesson-heading"><th colspan="5"><div><strong>${esc(lesson.label)}</strong><span>${lesson.cards.length}${variation?'文':'発話'}</span><button type="button" data-start-set="${esc(lesson.id)}" aria-label="${esc(lesson.label)}${variation?'で変形を練習':'のレッスンを開始'}">${action} →</button></div></th></tr>`;
}
