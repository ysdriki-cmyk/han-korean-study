import { DECKS, getDeck, parseDeck, restoreLearningRecords, answerFields } from './decks.js?v=20261217';
import { matchSentenceAnswer, linkSentenceWords } from './sentences.js?v=20261217';
import { renderSentenceWords, renderSentenceTranslation2 } from './sentence-view.js?v=20261217';
import { createSentenceWordSheet } from './sentence-word-sheet.js?v=20261217';
import { matchVocabularyAnswer } from './vocabulary.js';
import { parseTopikExamples, examplesFromVocabulary } from './topik.js';
import { readContentSnapshot, writeContentCache } from './content-cache.js?v=2';
import { loadInitialContent } from './content-startup.js';
import { recordContentDiagnostics } from './content-diagnostics.js?v=4';
import { renderTopikUsage, renderVocabularyExample } from './topik-view.js?v=11';
import { getRecord, matchHangul } from './learning.js';
import { RATINGS, UNSEEN, ratingFor, recordAssessment } from './assessment.js?v=3';
import { practiceSettings, practicePool, makePracticeSession, restorePracticePreferences, sharedPracticeSettings, applyPracticeSettings, assessmentForAttempt } from './practice.js?v=18';
import { essentialKanji, kanjiPromptChoices, kanjiAnswersForPrompt } from './kanji.js';
import { applyReviewSchedule, nextReviewFor, mistakeCoolingDown } from './review.js?v=4';
import { icon } from './icons.js?v=3';
import { createKoreanSpeaker } from './speech.js?v=2';
import { speechButton } from './speech-view.js';
import { readingAssessment, speakReadingQuestion } from './reading.js?v=20261217';
import { buildStudySets, cardsForStudySet, setProgress, projectSentenceSets } from './study-sets.js?v=20261225-2';
import { sentenceCollectionCards } from './sentence-collections.js?v=20261217';
import { enrichConversationCards, buildConversationLessons } from './conversations.js?v=20261217';
import { conversationFilterOptions, normalizeConversationFilters, conversationLessonSearchText, filterConversationLessons, unpracticedConversationLessons, randomConversationLesson } from './conversation-filters.js?v=3';
import { renderConversationSpeaker, renderConversationPrompt, renderConversationNotes } from './conversation-view.js?v=20261225-3';
import { buildVariationLessons, matchVariationAnswer } from './variations.js?v=20261217';
import { randomVariationLesson, unpracticedVariationLessons } from './variation-practice.js?v=2';
import { parseVariationContent, combineSentenceSources } from './variation-content.js?v=20261217';
import { renderVariationPrompt, renderVariationAnswer } from './variation-view.js?v=20261225';
import { renderStudyHome } from './study-home.js?v=20261225-3';
import { variationSceneOptions, variationLessonSearchText } from './variation-scenes.js?v=20261225-2';
import { filterVariationLessons, buildLessonLibrary, renderLibraryLessonHeading } from './lesson-library.js?v=20261225-2';
import { parseCategorySheet } from './category-sheet.js?v=20261217';
import { parseWordKanjiReferences, findWordKanjiReferences } from './word-kanji.js';
import { applyBulkRating, undoBulkRating } from './bulk-rating.js';
import { createLearningBackupControls } from './learning-backup-controls.js?v=20261217';
import { takeLearningTransferLink } from './learning-transfer-controls.js?v=20261217';
import { hanReviewCards } from './han-review.js?v=20261217';
import { makeSession } from './core.js';
import { numberCourseCards } from './number-course.js?v=20261225-2';

const pendingTransferKey=takeLearningTransferLink();

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const config = window.APP_CONFIG || {};
const SOURCE_DECKS = DECKS.filter(deck => !deck.sourceDeckId);
const CONTENT_SOURCE_IDS = [...SOURCE_DECKS.map(deck => deck.id), 'variation'];
const RECORD_KEY = 'han-hanja:learning:v3', PREF_KEY = 'han-hanja:preferences:v4';
const SET_PREF_KEY = 'han-hanja:study-sets:v1';
const STATUSES = [...RATINGS, UNSEEN];
const ratingById = new Map(STATUSES.map(item => [item.id, item]));
const ratingLabels = { hard: '全然', again: 'もう一度', unsure: 'あいまい', good: 'できた', solid: '完璧', unseen: '未回答' };
let draftSettings = null, bulkRatingDraft = null, lastBulkRatingEdit = null;
let settingsTarget = 'course', settingsDrafts = {};
let topikExamples = [], topikState = 'loading', wordKanjiReferences = [];
const pageSize = 30;
let cards = [], records = Object.create(null), view = 'home', activeDeck = 'kanji';
let selectedSetIds = { kanji: 'essential', vocabulary: 'all', sentence: 'default:all' }, sheetSets = [], categorySheetText = '', sheetSetsLoaded = false;
let homeQuery = '', homeGroup = 'all', homeSearchTimer;
let sentenceCollection='core', sentenceSelections={core:'default:all',extra:'all',conversation:'',variation:'','han-review':''};
let conversationFilters = {}, conversationDetailsOpen = false, lastConversationLessonId = '';
let lastVariationLessonId = '';
let variationData = null;
let preferences = { courses: {} }, settings = practiceSettings(), deckData = new Map();
let session = [], position = 0, revealed = false, writeResult = null, submitted = '';
let sessionCards = [];
let sessionLesson = null;
let cardViews = new Map(), advancedPositions = new Set();
let answers = new Map(), hintSeeds = new Map(), initialCount = 0, sessionScope = 'essential';
let rankFilter = 'all', page = 0, selected = new Set(), revealedRows = new Set(), pageCards = [];
let loaded = false, storageAvailable = true, polling = false, composing = false, compositionEndedAt = 0, toastTimer;
let sentenceWordMode=null;
let expandedLibrarySentenceId='',libraryWordMode=null;
let libraryScope=null,homeScrollPosition=0;
let learningBackupControls=null;

const speaker = createKoreanSpeaker({
  synthesis: window.speechSynthesis,
  Utterance: window.SpeechSynthesisUtterance,
  onState: ({text, phase}) => {
    $$('[data-speak]').forEach(button => {
      const active = button.dataset.speak === text && phase !== 'idle';
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-busy', String(active && phase === 'loading'));
      button.dataset.speechPhase = active ? phase : 'idle';
      button.title = active ? '停止' : '読み上げ';
    });
  },
  onError: (code, details) => {
    console.error('[韓国語音声]', { code, ...details });
    toast(code === 'unsupported' ? 'このブラウザでは読み上げを利用できません。' : code === 'start-timeout' ? '韓国語音声の開始を確認できませんでした（start-timeout）。もう一度お試しください。' : `韓国語を再生できませんでした（${code}）。もう一度お試しください。`, true);
  },
});

const sentenceWordSheet=createSentenceWordSheet({
  dialog:$('#sentence-word-dialog'),
  getContext:()=>sentenceWordContext(),
  getRoot:()=>sentenceWordRoot(),
  stopSpeech:()=>speaker.stop(),
  onInlineChange:()=>refreshSentenceWordList(),
  onMode:mode=>{if(view==='library')libraryWordMode=mode;else sentenceWordMode=mode;refreshSentenceWordList();},
  onRating:(id,mode,rating)=>{
    const word=deckData.get('vocabulary')?.cards.find(card=>card.id===id);
    if(!word)return false;
    const result=applyBulkRating([word],records,[id],mode,rating);
    if(!safeWrite(RECORD_KEY,{version:3,records:result.records}))return false;
    records=result.records;refreshSentenceWordList();renderOverview();
    return true;
  },
});

function librarySentenceCard() {
  if(view!=='library' || activeDeck!=='sentence' || !expandedLibrarySentenceId)return null;
  if($('#library-hide').checked && !revealedRows.has(expandedLibrarySentenceId))return null;
  return pageCards.find(card=>card.id===expandedLibrarySentenceId)||null;
}
function sentenceWordContext() {
  return {
    card:view==='library'?librarySentenceCard():activeDeck==='sentence' && view==='study' && revealed?session[position]:null,
    words:deckData.get('vocabulary')?.cards||[],sentences:deckData.get('sentence')?.cards||[],
    records,mode:(view==='library'?libraryWordMode:sentenceWordMode)||settings.mode,
  };
}
function sentenceWordRoot() {
  return view==='library'?$('#library-body [data-library-sentence-detail]'):view==='study'?$('#flashcard'):null;
}
function refreshSentenceWordList() {
  const context=sentenceWordContext(),list=sentenceWordRoot()?.querySelector('.sentence-word');
  if(!list || !context.card)return;
  list.outerHTML=renderSentenceWords(context.card,context.words,records,context.mode,sentenceWordSheet.inlineState(),view==='library'?'library':'study');
}
function clearLibrarySentence() {
  expandedLibrarySentenceId='';libraryWordMode=null;
  sentenceWordSheet.close();
}
function toggleLibrarySentence(id) {
  if(view!=='library' || activeDeck!=='sentence' || !pageCards.some(card=>card.id===id))return;
  if($('#library-hide').checked && !revealedRows.has(id))return;
  const next=expandedLibrarySentenceId===id?'':id;
  clearLibrarySentence();expandedLibrarySentenceId=next;
  renderLibrary();
  // Re-rendering replaces the activating button, so retain keyboard focus on its new copy.
  [...$('#library-body').querySelectorAll('[data-library-sentence]')].find(button=>button.dataset.librarySentence===id)?.focus({preventScroll:true});
}
function renderLibrarySentenceDetails(card) {
  const base=card.variation?allVariationLessons().find(lesson=>lesson.cards.some(item=>item.id===card.id))?.baseCard:null;
  const reference=renderSentenceWords(card,deckData.get('vocabulary')?.cards||[],records,libraryWordMode||settings.mode,sentenceWordSheet.inlineState(),'library');
  return `<header class="library-sentence-heading"><h2>単語・解説</h2><button type="button" data-library-sentence="${esc(card.id)}" aria-label="この文の解説を閉じる">閉じる <span aria-hidden="true">×</span></button></header>${renderSentenceTranslation2(card)}${card.variation?renderVariationAnswer(card,base):''}${inConversation()?renderConversationNotes(card):''}${reference||'<p class="library-sentence-empty">この文の使用単語はまだ登録されていません。</p>'}`;
}

function readJSON(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
function notice(text, error = false) {
  if (!storageAvailable && !text) text = 'このブラウザでは記録を保存できません。サイトデータの保存を許可してください。';
  $('#notice').textContent = text; $('#notice').hidden = !text;
  $('#notice').classList.toggle('error', error || !storageAvailable);
}
function safeWrite(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { storageAvailable = false; notice('このブラウザでは記録を保存できません。サイトデータの保存を許可すると、続きから演習できます。', true); return false; }
}
function toast(text, error = false) {
  clearTimeout(toastTimer); const el = $('#toast'); if (!el) return;
  el.textContent = text; el.hidden = false; el.classList.toggle('error', error);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}
function record(card) { return getRecord(card, records); }
function rank(card) { return ratingFor(card, records, settings.mode); }
function badge(id) { const item = ratingById.get(id) || UNSEEN; return `<span class="assessment-badge rating-${item.id}" title="${esc(item.label)}"><span class="rating-symbol">${item.symbol}</span><span>${ratingLabels[item.id]}</span></span>`; }
function saveRecords() { safeWrite(RECORD_KEY, { version: 3, records }); }
function savePreferences() {
  preferences.version = 4; preferences.deckId = activeDeck;
  preferences.courses[activeDeck] = { ...preferences.courses[activeDeck], ...settings };
  const saved = safeWrite(PREF_KEY, preferences);
  const setsSaved = safeWrite(SET_PREF_KEY, { version: 1, selected: selectedSetIds, sentenceCollection, sentenceSelections:{...sentenceSelections,[sentenceCollection]:selectedSetIds.sentence}, conversationFilters });
  return saved && setsSaved;
}
function availableStudySets(id = activeDeck) {
  if (id === 'sentence') {
    const own=sheetSets.filter(set=>set.deckId==='sentence');
    return own.length && sentenceCollection==='core' ? own.map(set=>({...set,collection:'core'})) : buildStudySets('sentence',deckData.get('sentence')?.cards || [],[],{collection:sentenceCollection});
  }
  const source = deckData.get(id)?.cards || (id === activeDeck ? cards : []);
  const generated = buildStudySets(id, source);
  return sheetSetsLoaded ? sheetSets.filter(set => set.deckId === id) : generated;
}
function activeStudySet() {
  if (inRandomNumbers()) return { id:'all', label:'数字特訓・全文章ランダム', kind:'all', deckId:'sentence', collection:'variation' };
  if (inAllRandomPractice()) return { id:'all', label:'全部シャッフル', kind:'all', deckId:activeDeck, ...(activeDeck==='sentence'?{collection:sentenceCollection}:{}) };
  if (selectedSetIds[activeDeck] === 'default:all') return { id: 'all', label: 'すべて', kind: 'all', deckId: activeDeck, ...(activeDeck==='sentence'?{collection:sentenceCollection}:{}) };
  return availableStudySets().find(set => set.id === selectedSetIds[activeDeck])
    || (activeDeck === 'sentence' ? projectSentenceSets(availableStudySets('vocabulary')).map(set=>({...set,collection:sentenceCollection})).find(set=>set.id===selectedSetIds.sentence) : undefined);
}
function wholeCourseCards() { return activeDeck==='sentence' ? sentenceCollectionCards(cards,sentenceCollection) : cards; }
function studyCards() { return inRandomNumbers() ? numberPracticeCards() : inAllRandomPractice() ? wholeCourseCards() : cardsForStudySet(cards, activeStudySet()); }
function libraryGroupData() {
  if(view!=='library'||activeDeck!=='sentence'||libraryScope?.collection!==sentenceCollection)return null;
  return buildLessonLibrary({...libraryScope,lessons:inConversation()?allConversationLessons():allVariationLessons()});
}
function libraryCards() { return libraryGroupData()?.cards || studyCards(); }
function inConversation() { return activeDeck === 'sentence' && sentenceCollection === 'conversation'; }
function inVariation() { return activeDeck === 'sentence' && ['variation','han-review'].includes(sentenceCollection); }
function inRandomHanReview() { return activeDeck === 'sentence' && sentenceCollection === 'han-review' && selectedSetIds.sentence === 'han-review:random'; }
function inRandomNumbers() { return activeDeck === 'sentence' && sentenceCollection === 'variation' && selectedSetIds.sentence === 'variation:numbers:random'; }
function inAllRandomPractice() { return inRandomNumbers() || selectedSetIds[activeDeck] === (activeDeck==='sentence'?`${sentenceCollection}:random`:'random:all'); }
function inRandomVariation() { return inVariation() && inAllRandomPractice(); }
function inOrderedLesson() { return inConversation() || inVariation(); }
function allVariationLessons(collection=sentenceCollection==='han-review'?'han-review':'variation') {
  return buildVariationLessons(sentenceCollectionCards(deckData.get('sentence')?.cards || [],collection));
}
function numberPracticeCards() { return filterVariationLessons(allVariationLessons('variation'),{group:'scene:numbers'}).flatMap(lesson=>lesson.cards); }
function sentenceCollectionTitle() { return sentenceCollection==='han-review'?'han復習':sentenceCollection; }
function variationSearchText(lesson) {
  return variationLessonSearchText(lesson);
}
function matchingVariationLessons() {
  const availableIds=new Set(availableStudySets().map(set=>set.id));
  return filterVariationLessons(allVariationLessons(),{group:homeGroup,query:homeQuery}).filter(lesson=>availableIds.has(lesson.id));
}
function defaultVariationSet() {
  const lessons = matchingVariationLessons();
  return lessons.find(lesson => lesson.cards.some(card => !['good','solid'].includes(rank(card)))) || lessons[0];
}
function nextVariationSet() {
  const lessons = matchingVariationLessons(), index = lessons.findIndex(lesson => lesson.id === sessionLesson?.id);
  return index >= 0 ? lessons[index + 1] : null;
}
function allConversationLessons() { return buildConversationLessons(deckData.get('sentence')?.cards || []); }
function matchingConversationLessons() {
  return filterConversationLessons(allConversationLessons(), { query: homeQuery, group: homeGroup, filters: conversationFilters });
}
function defaultConversationSet() {
  const lessons = matchingConversationLessons();
  return lessons.find(lesson => lesson.cards.some(card => !['good','solid'].includes(rank(card)))) || lessons[0];
}
function nextConversationSet() {
  const lessons = matchingConversationLessons();
  const index = lessons.findIndex(set => set.id === sessionLesson?.id);
  return index >= 0 ? lessons[index + 1] : null;
}
function scopedSettings(candidate = settings) { return { ...candidate, scope: 'all' }; }
function renderHome() {
  const lessons = allConversationLessons(), variations = allVariationLessons('variation'), reviewLessons=allVariationLessons('han-review');
  const lessonById = new Map([...lessons,...variations,...reviewLessons].map(lesson => [lesson.id, lesson]));
  const matchingIds = inConversation() ? new Set(filterConversationLessons(lessons, { filters: conversationFilters }).map(lesson => lesson.id)) : null;
  const courses = ['kanji','vocabulary','sentence'].map(id => {
    const raw = deckData.get(id)?.cards || [];
    const source = id==='sentence' ? sentenceCollectionCards(raw,'core') : raw;
    return { id, label: id === 'kanji' ? '한漢' : getDeck(id).label, count: source.length, available: deckData.has(id), progress: setProgress(source, records, settings.mode) };
  });
  const reviewCards=sentenceCollectionCards(deckData.get('sentence')?.cards || [],'han-review');
  courses.push({id:'han-review',label:'han復習',count:reviewCards.length,available:deckData.has('sentence'),progress:setProgress(reviewCards,records,settings.mode)});
  const sets = availableStudySets().filter(set => !matchingIds || matchingIds.has(set.id)).map(set => {
    const lesson = lessonById.get(set.id);
    const members = inOrderedLesson() ? lesson?.cards || [] : cardsForStudySet(cards, set);
    const searchText = lesson ? set.kind === 'variation' ? variationSearchText(lesson) : conversationLessonSearchText(lesson) : '';
    const progress = setProgress(members, records, settings.mode);
    return { ...set, searchText, ...progress, unpracticed: progress.attempted === 0, eligibleCount: inOrderedLesson() ? members.length : practicePool(members, records, scopedSettings()).length };
  });
  const extraProgress=setProgress(sentenceCollectionCards(deckData.get('sentence')?.cards || [],'extra'),records,settings.mode);
  const conversationCards = sentenceCollectionCards(deckData.get('sentence')?.cards || [], 'conversation');
  const conversationProgress = { ...setProgress(conversationCards, records, settings.mode), lessonCount: lessons.length };
  const variationProgress = { ...setProgress(sentenceCollectionCards(deckData.get('sentence')?.cards || [], 'variation'), records, settings.mode), lessonCount: variations.length };
  const hanReviewProgress = {...setProgress(sentenceCollectionCards(deckData.get('sentence')?.cards || [],'han-review'),records,settings.mode),lessonCount:reviewLessons.length};
  const numberProgress = {...setProgress(numberPracticeCards(),records,settings.mode),lessonCount:filterVariationLessons(variations,{group:'scene:numbers'}).length};
  $('#home-view').innerHTML = renderStudyHome({ courses, activeDeck, mode: settings.mode, sets, query: homeQuery, group: homeGroup, sentenceCollection, extraProgress, conversationProgress, variationProgress, hanReviewProgress, numberProgress, allRandomCount:wholeCourseCards().length, conversationFilters, conversationFilterOptions: conversationFilterOptions(lessons), conversationDetailsOpen, canResume: !!(answers.size || submitted) && position < session.length });
}
function switchSentenceCollection(next) {
  if (!['core','extra','conversation','variation','han-review'].includes(next) || next===sentenceCollection) return;
  sentenceSelections[sentenceCollection]=selectedSetIds.sentence;
  sentenceCollection=next;
  libraryScope=null;
  selectedSetIds.sentence=sentenceSelections[next] || 'default:all';
  homeQuery=''; homeGroup='all'; selected.clear(); revealedRows.clear(); rankFilter='all'; page=0;
  $('#library-search').value='';
  syncSettingsForm(); startSession(); renderLibrary(); savePreferences();
}
function openSentenceCollection(next) {
  if(!['core','extra','conversation','variation','han-review'].includes(next)||!deckData.has('sentence'))return;
  libraryScope=null;
  setView('home');
  switchDeck('sentence');switchSentenceCollection(next);
  homeScrollPosition=0;window.scrollTo(0,0);renderHome();updateCourseChrome();
}
function openGroupLibrary(group) {
  if(!inOrderedLesson())return;
  clearTimeout(homeSearchTimer);
  const label=inVariation()?variationSceneOptions(availableStudySets(),group).find(scene=>scene.id===group)?.label:group;
  const scope={collection:sentenceCollection,group,query:homeQuery,filters:{...conversationFilters},label:group==='all'?'すべて':label||group};
  const data=buildLessonLibrary({...scope,lessons:inConversation()?allConversationLessons():allVariationLessons()});
  if(!data.cards.length){toast('該当する例文がありません。');return;}
  homeGroup=group;libraryScope=scope;
  selected.clear();revealedRows.clear();rankFilter='all';page=0;
  $('#library-search').value='';setView('library');
}
function returnToLessonHome() {
  libraryScope=null;selected.clear();setView('home');
  $('#home-sets-title')?.focus({preventScroll:true});
}
function chooseStudySet(id, { list = false } = {}) {
  const set = availableStudySets().find(item => item.id === id);
  if (!set) return;
  libraryScope=null;
  selectedSetIds[activeDeck] = id;
  if (inConversation() && !list) lastConversationLessonId = id;
  if (inVariation() && !list) lastVariationLessonId = id;
  settings.sessionType = 'practice'; settings.scope = 'all';
  selected.clear(); revealedRows.clear(); rankFilter = 'all'; page = 0;
  $('#library-search').value = '';
  savePreferences(); syncSettingsForm(); startSession(); setView(list ? 'library' : 'study');
  if (!list) speakQuestion();
}
function startRandomConversationLesson() {
  if (!inConversation()) return;
  const candidates = unpracticedConversationLessons(matchingConversationLessons(), records, settings.mode);
  const lesson = randomConversationLesson(candidates, { excludeId: lastConversationLessonId });
  if (lesson) chooseStudySet(lesson.id);
}
function startRandomVariationLesson() {
  if (!inVariation()) return;
  const candidates = unpracticedVariationLessons(matchingVariationLessons(), records, settings.mode);
  const lesson = randomVariationLesson(candidates, { excludeId: lastVariationLessonId });
  if (lesson) chooseStudySet(lesson.id);
}
function startRandomHanReview() {
  if (activeDeck === 'sentence' && sentenceCollection === 'han-review') startAllRandomPractice();
}
function startAllRandomPractice() {
  if (!wholeCourseCards().length) return;
  libraryScope=null;
  selectedSetIds[activeDeck]=activeDeck==='sentence'?`${sentenceCollection}:random`:'random:all';
  settings.sessionType='practice'; settings.scope='all';
  selected.clear(); revealedRows.clear(); rankFilter='all'; page=0;
  $('#library-search').value='';
  savePreferences(); syncSettingsForm(); startSession(); setView('study'); speakQuestion();
}
function startRandomNumberPractice() {
  if (activeDeck!=='sentence' || sentenceCollection!=='variation' || !numberPracticeCards().length) return;
  libraryScope=null;
  selectedSetIds.sentence='variation:numbers:random';
  settings.sessionType='practice';settings.scope='all';
  selected.clear();revealedRows.clear();rankFilter='all';page=0;
  $('#library-search').value='';
  savePreferences();syncSettingsForm();startSession();setView('study');speakQuestion();
}
function startDefaultPractice() {
  if (inConversation()) {
    startRandomConversationLesson();
    return;
  }
  if (inVariation()) {
    startRandomVariationLesson();
    return;
  }
  const all = availableStudySets().find(set => set.kind === 'all');
  // A whole-course session is an explicit action, never a fallback for a missing set.
  const id = all?.id || 'default:all';
  selectedSetIds[activeDeck] = id;
  settings.sessionType = 'practice'; settings.scope = 'all';
  selected.clear(); revealedRows.clear(); rankFilter = 'all'; page = 0;
  $('#library-search').value = '';
  savePreferences(); syncSettingsForm(); startSession(); setView('study'); speakQuestion();
}
function counts(source=studyCards()) {
  const result = Object.fromEntries(STATUSES.map(item => [item.id, 0]));
  source.forEach(card => { result[rank(card)] += 1; }); return result;
}
function pool() { return practicePool(studyCards(), records, scopedSettings()); }
function updateCourseChrome() {
  const deck = getDeck(activeDeck), target = deck.answerLabel;
  $('#open-global-settings').disabled = !loaded;
  $('#library-back').textContent=inConversation()?'← レッスン選択に戻る':'← セット選択に戻る';
  $('.brand strong').textContent = view === 'home' ? '한と漢' : inOrderedLesson() ? sentenceCollectionTitle() : activeDeck === 'kanji' ? '한漢' : deck.label;
  $$('[data-practice-type]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.practiceType === settings.sessionType)));
  $$('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === settings.mode)));
  $('#settings-course-label').textContent = inOrderedLesson() ? sentenceCollectionTitle() : activeDeck === 'kanji' ? '한漢' : deck.label;
  $('.practice-type-switch').hidden = inOrderedLesson();
  $('#read-mode-label').innerHTML = activeDeck === 'sentence' ? '읽기<span class="mode-direction">（한→日）</span>' : activeDeck === 'vocabulary' ? '읽기<span class="mode-direction">（단어→単語）</span>' : '읽기（한→漢）';
  $('#write-mode-label').innerHTML = activeDeck === 'sentence' ? '쓰기<span class="mode-direction">（日→한）</span>' : activeDeck === 'vocabulary' ? '쓰기<span class="mode-direction">（単語→단어）</span>' : '쓰기（漢→한）';
  $('#library-answer-label').textContent = target;
  const searchText = activeDeck === 'sentence' ? '例文・単語を検索' : activeDeck === 'vocabulary' ? '韓国語・日本語・英語を検索' : 'ハングル・漢字・意味を検索';
  $('#library-search').placeholder = searchText; $('#library-search').setAttribute('aria-label', searchText);
  $('.study-set-context').hidden = inConversation();
  $('#active-set-label').textContent = inConversation() ? '' : `${activeDeck==='sentence' && sentenceCollection!=='core'?`${sentenceCollectionTitle()} · `:''}${activeStudySet()?.label || 'セット未選択'}`;
  document.title = view === 'home' ? '한と漢 — ホーム' : `한と漢 — ${inOrderedLesson() ? sentenceCollectionTitle() : activeDeck === 'kanji' ? '한漢' : getDeck(activeDeck).label}`;
}
function renderOverview() {
  const members = studyCards(), totals = counts(), mastered = totals.good + totals.solid;
  const libraryMembers=libraryCards(),libraryTotals=counts(libraryMembers),groupData=libraryGroupData();
  $('#nav-count').textContent = members.length.toLocaleString('ja-JP');
  $('#library-total').textContent = libraryMembers.length.toLocaleString('ja-JP');
  $('#library-title').textContent = groupData?`${sentenceCollectionTitle()} · ${libraryScope.label}の例文`:`${activeDeck==='sentence' && sentenceCollection!=='core'?`${sentenceCollectionTitle()} · `:''}${activeStudySet()?.label || 'カード一覧'}`;
  $('#library-scope-summary').hidden=!groupData;
  $('#library-scope-summary').textContent=groupData?`${groupData.lessons.length}${inConversation()?'レッスン':'セット'}の例文をまとめて表示しています。`:'';
  $('#settled-count').textContent = mastered.toLocaleString('ja-JP');
  $('#settled-percent').textContent = `${members.length ? Math.round(mastered / members.length * 100) : 0}%`;
  $('#rank-distribution').innerHTML = STATUSES.filter(item => totals[item.id]).map(item => `<span class="rating-${item.id}" style="width:${totals[item.id] / members.length * 100}%;background:var(--rating-line)" title="${esc(item.symbol)} ${totals[item.id]}枚"></span>`).join('');
  $('#rank-distribution').setAttribute('role', 'img');
  $('#rank-distribution').setAttribute('aria-label', STATUSES.map(item => `${item.label}${totals[item.id]}枚`).join('、'));
  $('#rank-board').innerHTML = STATUSES.map(item => `<button class="rank-tile rating-${item.id}" data-rank-tile="${item.id}">${badge(item.id)}<strong>${totals[item.id].toLocaleString('ja-JP')}<small>枚</small></strong></button>`).join('');
  $('#rank-filters').innerHTML = `<button data-rank-filter="all" aria-pressed="${rankFilter === 'all'}">すべて <strong>${libraryMembers.length.toLocaleString('ja-JP')}</strong></button>` + STATUSES.map(item => `<button class="rating-${item.id}" data-rank-filter="${item.id}" aria-pressed="${rankFilter === item.id}" aria-label="${esc(item.label)} ${libraryTotals[item.id]}枚"><span class="rating-symbol">${item.symbol}</span>${item.id === 'unseen' ? '<span>未回答</span>' : ''}<strong>${libraryTotals[item.id].toLocaleString('ja-JP')}</strong></button>`).join('');
  renderSessionStats();
  if (view === 'home') renderHome();
}
function renderSessionStats() {
  const right = [...answers.values()].filter(answer => answer.passed).length;
  $('.session-label').textContent = inRandomNumbers() ? '数字特訓・シャッフル' : inAllRandomPractice() ? '全部シャッフル' : inVariation() ? '変形練習' : sessionLesson ? 'レッスン' : settings.sessionType === 'review' ? '復習' : activeDeck === 'kanji' && sessionScope === 'essential' ? '1周目' : '進捗';
  $('#session-done').textContent = answers.size; $('#session-total').textContent = session.length;
  $('#session-score').textContent = `${settings.mode === 'write' ? '正解' : '○・◎'} ${right}`;
  $('#session-progress').style.width = `${session.length ? answers.size / session.length * 100 : 0}%`;
  $('.session-progress').setAttribute('aria-valuemax', String(session.length));
  $('.session-progress').setAttribute('aria-valuenow', String(answers.size));
}
function syncSettingsForm() { draftSettings = { ...settings, ratings: [...settings.ratings] }; }
function choiceButtons(field, options) {
  return options.map(([value, label]) => `<button type="button" class="choice-chip" data-choice="${field}" data-choice-value="${value}" aria-pressed="${String(draftSettings[field]) === String(value)}">${label}</button>`).join('');
}
function renderSettings() {
  if (!draftSettings) syncSettingsForm();
  const scopedCards = studyCards();
  const totals = Object.fromEntries(STATUSES.map(item => [item.id, 0]));
  scopedCards.forEach(card => { totals[rank(card)] += 1; });
  const common = settingsTarget === 'common';
  const lesson = (inOrderedLesson() || inAllRandomPractice()) && !common;
  const reviewing = !common && draftSettings.sessionType === 'review';
  $$('[data-settings-target]').forEach(button => { button.setAttribute('aria-pressed', String(button.dataset.settingsTarget === settingsTarget)); });
  $('[data-settings-target="course"]').textContent = `${activeDeck === 'kanji' ? '한漢' : getDeck(activeDeck).label}のみ`;
  $('#settings-normal-presets').hidden = reviewing || lesson;
  $('#settings-normal-ratings').hidden = reviewing || lesson;
  $('#settings-advanced').hidden = reviewing || lesson;
  $('#settings-review-period').hidden = lesson || (!reviewing && !common);
  $('#settings-limit-section').hidden = lesson;
  $('#settings-order-section').hidden = lesson;
  $('#conversation-settings-note').hidden = !inOrderedLesson() && !inAllRandomPractice();
  $('#conversation-settings-note').textContent = inAllRandomPractice() ? `${inRandomNumbers()?'数字特訓':activeDeck==='sentence'&&sentenceCollection!=='core'?sentenceCollectionTitle():getDeck(activeDeck).label}の全問題を、セット・ジャンルに関係なくシャッフルします。練習済みも含め、1周で各問題を1回ずつ出題します。` : inVariation() ? `${sentenceCollectionTitle()}は元の文から順番に、1セットずつ練習します。評価・枚数・復習待ちで途中の文を省きません。` : 'conversationは会話順に、1レッスンずつ進みます。';
  $('#settings-review-days').innerHTML = choiceButtons('reviewDays', [[1,'24時間'],[7,'7日'],[30,'30日'],[0,'履歴すべて']]);
  const presets = [{id:'default', label:'未演習・❌以下', ratings:['hard','again','unseen']}, {id:'all', label:'すべて', ratings:STATUSES.map(item => item.id)}, {id:'weak', label:'苦手を集中', ratings:['hard','again','unsure']}, {id:'new', label:'未演習から', ratings:['unseen']}];
  $('#settings-presets').innerHTML = presets.map(item => `<button type="button" class="preset-button" data-preset="${item.id}" aria-pressed="${!draftSettings.recentMistakesDays && !draftSettings.excludeRecentDays && item.ratings.length === draftSettings.ratings.length && item.ratings.every(id => draftSettings.ratings.includes(id))}">${item.label}</button>`).join('');
  $('#settings-ratings').innerHTML = STATUSES.map(item => `<button type="button" class="rating-choice rating-${item.id}" data-settings-rating="${item.id}" aria-pressed="${draftSettings.ratings.includes(item.id)}" aria-label="${esc(item.label)}${common ? '' : ` ${totals[item.id]}枚`}"><span class="rating-symbol">${item.symbol}</span><span class="rating-label">${ratingLabels[item.id]}</span>${common ? '' : `<span class="rating-count">${totals[item.id].toLocaleString('ja-JP')}枚</span>`}</button>`).join('');
  $('#settings-limit').innerHTML = choiceButtons('limit', [['10','10枚'],['20','20枚'],['30','30枚'],['50','50枚'],['all','すべて']]);
  $('#settings-scope-section').hidden = true;
  const requiredCount = cards.filter(essentialKanji).length;
  $('#settings-scope').innerHTML = choiceButtons('scope', [['essential',`1周目・必須文字 ${requiredCount}枚`],['all',`全問題 ${cards.length}枚`]]);
  $('#settings-due').checked = draftSettings.includeDue;
  $('#settings-order').innerHTML = choiceButtons('shuffle', [[true,`${icon('shuffle')}ランダム`],[false,`${icon('layers')}順番に`]]);
  $('#settings-mistakes').innerHTML = choiceButtons('recentMistakesDays', [[0,'指定しない'],[7,'1週間'],[14,'2週間'],[30,'1か月'],[90,'3か月']]);
  $('#settings-recent').innerHTML = choiceButtons('excludeRecentDays', [[0,'除外しない'],[3,'3日以内'],[7,'1週間以内'],[14,'2週間以内'],[30,'1か月以内'],[90,'3か月以内']]);
  const matching = lesson ? studyCards().length : practicePool(studyCards(), records, scopedSettings(draftSettings)).length;
  const amount = lesson || draftSettings.limit === 'all' ? matching : Math.min(matching, Number(draftSettings.limit));
  $('#settings-match').textContent = matching.toLocaleString('ja-JP');
  $('#settings-match-label').hidden = common;
  $('#settings-common-label').hidden = !common;
  $('#save-settings').hidden = common;
  $('#apply-settings').textContent = common ? '設定を保存' : amount ? inAllRandomPractice() ? 'シャッフル演習を開始' : lesson ? 'レッスンを開始' : `${amount.toLocaleString('ja-JP')}枚で始める` : '対象がありません';
  $('#apply-settings').disabled = !common && !amount;
}

function speakQuestion() {
  return speakReadingQuestion({ speaker, card: loaded ? session[position] : null, mode: settings.mode, view, visible: document.visibilityState === 'visible' });
}
function startSession(custom = null, { all = false, autoplay = false } = {}) {
  if (custom !== null && inAllRandomPractice()) { selectedSetIds[activeDeck]='default:all';savePreferences(); }
  clearLibrarySentence();sentenceWordMode=null;
  composing = false; compositionEndedAt = 0;
  sessionCards = cards;
  sessionLesson = null;
  if (inAllRandomPractice()) {
    // Explicit whole-course recall: every sentence once, independently of set order or ratings.
    session = makeSession(studyCards(), {limit:'all',shuffle:true});
  } else if (inVariation()) {
    if (activeStudySet()?.kind !== 'variation') selectedSetIds.sentence = defaultVariationSet()?.id || '';
    sessionLesson = buildVariationLessons(studyCards()).find(lesson => lesson.id === selectedSetIds.sentence) || null;
    session = sessionLesson ? [...sessionLesson.cards] : [];
  } else if (inConversation()) {
    if (activeStudySet()?.kind !== 'conversation') selectedSetIds.sentence = defaultConversationSet()?.id || '';
    sessionLesson = buildConversationLessons(studyCards()).find(lesson => lesson.id === selectedSetIds.sentence) || null;
    // A dialogue is the unit of practice. Never shuffle, trim or omit its turns.
    session = sessionLesson ? [...sessionLesson.cards] : [];
    if (sessionLesson && view === 'study') lastConversationLessonId = sessionLesson.id;
  } else {
    const eligible = (custom ?? pool()).filter(card => settings.sessionType === 'review' || !mistakeCoolingDown(card, records, settings.mode));
    session = makePracticeSession(eligible, records, { ...settings, limit: all ? 'all' : settings.limit });
  }
  initialCount = session.length; sessionScope = activeStudySet()?.kind === 'essential' ? 'essential' : 'all';
  hintSeeds = new Map(session.map(card => [card.id, Math.floor(Math.random() * Math.max(1, kanjiPromptChoices(card).length))]));
  position = 0; revealed = false; writeResult = null; submitted = ''; answers = new Map(); cardViews = new Map(); advancedPositions = new Set();
  updateCourseChrome(); renderOverview(); renderCard();
  if (autoplay) speakQuestion();
}
function switchDeck(id) {
  if (!DECKS.some(deck => deck.id === id) || id === activeDeck || !deckData.has(id)) return;
  libraryScope=null;
  savePreferences(); activeDeck = id; settings = practiceSettings(preferences.courses[id], id);
  cards = deckData.get(id).cards; selected.clear(); revealedRows.clear(); rankFilter = 'all'; page = 0;
  homeQuery = ''; homeGroup = 'all';
  $('#library-search').value = ''; syncSettingsForm(); startSession(null, { autoplay: view === 'study' }); renderLibrary(); savePreferences();
}
function switchMode(mode) {
  if (!['read', 'write'].includes(mode) || mode === settings.mode) return;
  settings.mode = mode; savePreferences(); rankFilter = 'all'; page = 0; startSession(null, { autoplay: view === 'study' }); renderLibrary();
}
function switchPracticeType(type) {
  if (!['practice', 'review'].includes(type) || settings.sessionType === type) return;
  settings.sessionType = type; savePreferences(); startSession(); setView('study'); renderLibrary(); speakQuestion();
}
function answerRows(card) {
  const main = settings.mode === 'write'
    ? `<div class="answer-row"><span class="answer-label">韓国語</span><p class="answer-value hangul" lang="ko">${esc(card.han)}${speechButton(card.han)}</p></div>`
    : answerFields(card, activeDeck).map(field => `<div class="answer-row"><span class="answer-label">${esc(field.label)}</span><p class="answer-value" lang="${field.lang}">${esc(field.text)}</p></div>`).join('');
  const otherHints = activeDeck === 'kanji' && settings.mode === 'write' ? answerFields(card, activeDeck).map(field => `<div class="answer-row"><span class="answer-label">${esc(field.label)}</span><p class="answer-value" lang="ja">${esc(field.text)}</p></div>`).join('') : '';
  const alternatives = activeDeck === 'kanji' && settings.mode === 'write' ? kanjiAnswersForPrompt(sessionCards, currentKanjiHint(card)).filter(answer => answer !== card.han) : [];
  const wordNotes = activeDeck === 'vocabulary'
    ? [{label:'正解表記',text:card.answerVariants?.join('\n'),lang:'ko'}, {label:'類語',text:card.synonyms,lang:'ko'}]
      .filter(field => field.text).map(field => `<div class="answer-row"><span class="answer-label">${field.label}</span><p class="answer-value" lang="${field.lang}">${esc(field.text)}</p></div>`).join('')
    : '';
  const translation2 = activeDeck === 'sentence' ? renderSentenceTranslation2(card) : '';
  return main + (alternatives.length ? `<div class="answer-row"><span class="answer-label">別の対応</span><p class="answer-value" lang="ko">${alternatives.map(answer => `<span class="spoken-alternative">${esc(answer)}${speechButton(answer)}</span>`).join('')}</p></div>` : '') + otherHints + wordNotes + translation2;
}
function currentKanjiHint(card) {
  const hints = kanjiPromptChoices(card);
  const repeats = session.slice(0, position).filter(item => item.id === card.id).length;
  return hints.length ? hints[((hintSeeds.get(card.id) || 0) + repeats) % hints.length] : '';
}
function questionMarkup(card) {
  if (activeDeck === 'sentence') return settings.mode === 'read'
    ? `<div class="question-with-speech"><p class="question-word sentence-question" lang="ko">${esc(card.han)}</p>${speechButton(card.han)}</div>`
    : `<p class="question-word reverse sentence-question" lang="ja">${esc(card.kanji)}</p>`;
  if (settings.mode === 'read') return `<div class="question-with-speech"><p class="question-word${card.han.length > 4 ? ' long' : ''}" lang="ko">${esc(card.han)}</p>${speechButton(card.han)}</div>`;
  if (activeDeck === 'vocabulary') {
    const japanese = card.kanji, english = card.english || card.meaning;
    return `<p class="question-word reverse" lang="${japanese ? 'ja' : 'en'}">${esc(japanese || english)}</p>${japanese && english ? `<p class="question-english" lang="en">${esc(english)}</p>` : ''}`;
  }
  return `<p class="question-word reverse" lang="ja">${esc(currentKanjiHint(card))}</p>`;
}
function assessmentButtons(selectedRating = null) {
  return `<div class="assessment-buttons" role="group" aria-label="今回の自己評価">${STATUSES.map(item => `<button type="button" class="assessment-button rating-${item.id}" data-rating="${item.id}" aria-label="${esc(item.symbol)} ${esc(item.label)}"${selectedRating ? ` aria-pressed="${item.id === selectedRating}"` : ''}><span class="rating-symbol">${item.symbol}</span><span class="rating-label">${ratingLabels[item.id]}</span></button>`).join('')}</div>`;
}
function cardNavigation() {
  return `<div class="card-navigation"><button type="button" class="button secondary previous-button" data-action="previous"${position === 0 ? ' disabled' : ''}>${icon('arrow')}前へ</button><button type="button" id="next-writing" class="button primary next-button" data-action="advance"${answers.has(position) ? '' : ' disabled'}>次へ${icon('arrow')}</button></div>`;
}
function saveCardView() {
  if (!session[position]) return;
  if (!revealed) submitted = ($('#hangul-input') || $('#recall-input'))?.value || submitted;
  cardViews.set(position, { revealed, writeResult, submitted });
}
function restoreCardView() {
  const saved = cardViews.get(position);
  revealed = saved?.revealed || false; writeResult = saved?.writeResult ?? null; submitted = saved?.submitted || '';
  composing = false; compositionEndedAt = 0;
}
function focusCard() {
  ($('#hangul-input') || $('#reveal-card') || $('.next-button:not(:disabled)') || $('.complete-actions .button'))?.focus({ preventScroll: true });
}
function renderCard() {
  speaker.stop();
  const el = $('#flashcard'); el.setAttribute('aria-busy', String(!loaded)); el.dataset.mode = settings.mode; el.classList.toggle('revealed', revealed);
  if (!loaded) return;
  if (!cards.length) { el.innerHTML = activeDeck === 'sentence' ? '<div class="empty-state"><h2>例文がまだありません</h2><button class="button primary" data-view="home">ホームに戻る</button></div>' : '<div class="empty-state"><h2>データを読み込めませんでした</h2><button class="button primary" data-action="reload">再読み込み</button></div>'; return; }
  if (!session.length) {
    const scoped = studyCards();
    const scheduled = settings.sessionType !== 'review' && settings.includeDue && !settings.recentMistakesDays && !settings.excludeRecentDays ? scoped.map(card => nextReviewFor(record(card), settings.mode).dueAt).filter(at => at && Date.parse(at) > Date.now()).sort()[0] : null;
    el.innerHTML = `<div class="empty-state"><h2>${settings.sessionType === 'review' ? 'この期間の復習履歴はありません' : scheduled ? '今日の演習は完了' : 'この条件のカードはありません'}</h2><button class="button primary" data-view="home">ホームに戻る</button></div>`; return;
  }
  if (position >= session.length) { renderComplete(el); return; }
  const card = session[position], writing = settings.mode === 'write';
  const selectedRating = answers.has(position) ? rank(card) : undefined;
  let actions;
  if (writing && !revealed) actions = '<button type="submit" form="write-form" class="reveal-button" id="check-writing">答えを見る・採点</button>';
  else if (!revealed) actions = '<button id="reveal-card" class="reveal-button" data-action="reveal">答えを見る</button>';
  else actions = assessmentButtons(selectedRating);
  actions += cardNavigation();
  const input = writing && !revealed ? `<form id="write-form" class="write-form"><label class="writing-input-label" for="hangul-input">韓国語で書く</label>${activeDeck === 'sentence' ? `<textarea id="hangul-input" rows="3" placeholder="韓国語の例文を入力" lang="ko" autocomplete="off" autocapitalize="off" spellcheck="false">${esc(submitted)}</textarea>` : `<input id="hangul-input" placeholder="ここに韓国語を入力" lang="ko" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(submitted)}">`}</form>` : !writing && !revealed ? `<div class="write-form recall-form"><label class="writing-input-label" for="recall-input">答えを書いてみる</label><textarea id="recall-input" rows="2" placeholder="${esc(getDeck(activeDeck).answerLabel)}を入力（任意）" autocomplete="off">${esc(submitted)}</textarea></div>` : '';
  const result = revealed && (writing || submitted) ? `<div class="result-banner${writeResult === null ? ' unanswered' : writeResult ? '' : ' wrong'}" role="status">${writeResult === null ? '<span class="rating-symbol">ー</span>' : icon(writeResult ? 'check-circle' : 'repeat')}<strong>${writeResult === null ? '未回答' : writeResult ? '正解' : '不正解'}</strong>${writeResult === null ? '' : '<span>自動採点</span>'}</div>${writing && submitted ? `<p class="write-submission">あなたの解答：<span lang="ko">${esc(submitted)}</span></p>` : ''}` : '';
  const sentenceReference = revealed && activeDeck === 'sentence' ? renderSentenceWords(card, deckData.get('vocabulary')?.cards || [], records, sentenceWordMode||settings.mode,sentenceWordSheet.inlineState()) + (inConversation() ? renderConversationNotes(card) : '') : '';
  const variationLesson = inVariation() ? sessionLesson || allVariationLessons().find(lesson=>lesson.cards.some(item=>item.id===card.id)) : null;
  const conversationLesson = inConversation() ? sessionLesson || allConversationLessons().find(lesson=>lesson.cards.some(item=>item.id===card.id)) : null;
  const lessonPosition = sessionLesson ? position : variationLesson?.cards.findIndex(item=>item.id===card.id);
  const conversationPosition = sessionLesson ? position : conversationLesson?.cards.findIndex(item=>item.id===card.id);
  const lessonPrompt = variationLesson ? renderVariationPrompt(variationLesson, lessonPosition, { mode: settings.mode, randomized: !sessionLesson }) : conversationLesson ? renderConversationPrompt(conversationLesson, conversationPosition, {collapsed:!sessionLesson}) : '';
  const variationAnswer = revealed && inVariation() ? renderVariationAnswer(card, variationLesson?.baseCard) : '';
  el.innerHTML = `<div class="card-topline">${conversationLesson ? renderConversationSpeaker(card) : ''}${badge(selectedRating || rank(card))}</div>${lessonPrompt}<div class="question-area">${questionMarkup(card)}${input}</div>${result}${!writing && revealed && submitted ? `<p class="write-submission">あなたの解答：${esc(submitted)}</p>` : ''}${revealed ? `<div class="answer-panel${activeDeck === 'sentence' ? ' sentence-answer' : ''}">${answerRows(card)}</div>${variationAnswer}` : ''}<div class="card-action-area">${actions}</div>${sentenceReference ? `<div class="sentence-reference">${sentenceReference}</div>` : ''}${revealed && activeDeck !== 'sentence' ? (activeDeck === 'vocabulary' ? renderVocabularyExample(card, findWordKanjiReferences(wordKanjiReferences, card.han)) : renderTopikUsage(topikExamples, card.han, topikState)) : ''}`;
  sentenceWordSheet.refresh();
}
function renderComplete(el) {
  const right = [...answers.values()].filter(answer => answer.passed).length;
  if (inAllRandomPractice()) {
    const unit=activeDeck==='sentence'?'文':'枚';
    el.innerHTML = `<div class="complete-state"><h2>シャッフル演習完了</h2><p>全${session.length}${unit} / ${right}${unit}${settings.mode === 'write' ? '正解' : 'が○・◎'}</p><div class="complete-actions"><button class="button secondary previous-button" data-action="previous">${icon('arrow')}前へ</button><button class="button secondary" data-view="home">セット一覧</button><button class="button primary" data-action="reshuffle-all">もう一度シャッフルして練習</button></div></div>`;
    return;
  }
  if (inVariation() && sessionLesson) {
    el.innerHTML = `<div class="complete-state"><h2>一文の練習完了</h2><p>${esc(sessionLesson.label)} · ${session.length}文</p><div class="complete-actions"><button class="button secondary previous-button" data-action="previous">${icon('arrow')}前へ</button><button class="button secondary" data-view="home">セット一覧</button><button class="button primary" data-action="repeat-variation">同じ文でもう一度</button>${nextVariationSet() ? '<button class="button secondary" data-action="next-set">次の文へ →</button>' : ''}</div></div>`;
    return;
  }
  if (sessionLesson) {
    el.innerHTML = `<div class="complete-state"><h2>レッスン完了</h2><p>${esc(sessionLesson.label)} · ${session.length}発話</p><div class="complete-actions"><button class="button secondary previous-button" data-action="previous">${icon('arrow')}前へ</button><button class="button secondary" data-view="home">レッスン一覧</button>${nextConversationSet() ? '<button class="button primary" data-action="next-set">次のレッスン →</button>' : ''}</div></div>`;
    return;
  }
  el.innerHTML = `<div class="complete-state"><h2>セット完了</h2><p>${initialCount}枚${session.length > initialCount ? `＋復習${session.length - initialCount}回` : ''} / ${session.length}回中 ${right}枚${settings.mode === 'write' ? '正解' : 'が○・◎'}</p><div class="complete-actions"><button class="button secondary previous-button" data-action="previous">${icon('arrow')}前へ</button><button class="button secondary" data-view="home">セット一覧</button><button class="button primary" data-action="next-set">次のセット</button></div></div>`;
}
function reveal() {
  const card = session[position];
  if (!card || revealed || settings.mode !== 'read') return;
  submitted = $('#recall-input')?.value.trim() || '';
  const { correct } = readingAssessment(card, submitted, activeDeck);
  const { rating, ratingRetained } = assessmentForAttempt(card, records, settings.mode, correct);
  records[card.id] = applyReviewSchedule(recordAssessment(record(card), 'read', rating, { correct, ratingRetained }), 'read', rating);
  answers.set(position, { cardId: card.id, passed: correct === true, correct, rating });
  writeResult = correct; revealed = true;
  saveRecords(); saveCardView(); renderOverview(); renderCard(); $('#next-writing')?.focus({ preventScroll: true });
}
function rateCard(rating) {
  const card = session[position];
  if (!card || !revealed || !ratingById.has(rating)) return;
  const writing = settings.mode === 'write';
  const revisiting = advancedPositions.has(position);
  records[card.id] = applyReviewSchedule(recordAssessment(record(card), settings.mode, rating, { correct: null, countAttempt: !answers.has(position) }), settings.mode, rating);
  const passed = writing ? answers.get(position)?.passed === true : ['good','solid'].includes(rating);
  answers.set(position, { ...answers.get(position), cardId: card.id, passed, rating });
  saveRecords();
  if (revisiting) {
    saveCardView(); renderOverview(); renderCard();
    $(`#flashcard [data-rating="${rating}"]`)?.focus({ preventScroll: true });
    toast('評価を更新しました');
  } else advance();
}
function checkWriting() {
  const card = session[position]; if (!card || revealed || composing || settings.mode !== 'write') return;
  submitted = $('#hangul-input')?.value.trim() || '';
  const correct = submitted ? (activeDeck === 'sentence' ? inVariation() ? matchVariationAnswer(submitted, card) : matchSentenceAnswer(submitted, card.han) : activeDeck === 'vocabulary' ? matchVocabularyAnswer(submitted, card) : kanjiAnswersForPrompt(sessionCards, currentKanjiHint(card)).some(answer => matchHangul(submitted, answer))) : null;
  const { rating, ratingRetained } = assessmentForAttempt(card, records, settings.mode, correct);
  records[card.id] = applyReviewSchedule(recordAssessment(record(card), 'write', rating, { correct, ratingRetained }), 'write', rating);
  answers.set(position, { cardId: card.id, passed: correct === true, correct, rating });
  writeResult = correct; revealed = true; saveRecords(); saveCardView(); renderOverview(); renderCard(); $('#next-writing')?.focus({ preventScroll: true });
  if (view === 'study' && document.visibilityState === 'visible') speaker.toggle(card.han);
}
function advance() {
  sentenceWordSheet.close();
  if (!session[position] || !answers.has(position)) return;
  saveCardView();
  advancedPositions.add(position);
  position += 1; restoreCardView();
  renderOverview(); renderCard(); focusCard(); speakQuestion();
}
function previous() {
  sentenceWordSheet.close();
  if (position <= 0) return;
  saveCardView(); position -= 1; restoreCardView();
  renderOverview(); renderCard(); focusCard(); speakQuestion();
}
function setView(next, { hash = true } = {}) {
  const previousView=view,nextView=['home','study','library','progress'].includes(next)?next:'home';
  if(previousView==='home'&&nextView!=='home')homeScrollPosition=window.scrollY;
  if(previousView==='library'&&nextView!=='library')libraryScope=null;
  clearLibrarySentence();
  speaker.stop();
  if ($('#practice-settings').open) $('#practice-settings').close();
  if ($('#bulk-rating-dialog').open) $('#bulk-rating-dialog').close();
  if (view === 'study' && next !== 'study' && loaded && session[position]) saveCardView();
  view = nextView;
  document.body.dataset.view = view;
  $$('.view').forEach(el => { el.hidden = el.id !== `${view}-view`; });
  $$('.main-nav [data-view]').forEach(button => {
    const active = button.dataset.view === view; button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  if (hash && location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  updateCourseChrome();
  if (view === 'home') renderHome(); else if (view === 'library') {renderOverview();renderLibrary();} else if (view === 'study') renderCard();
  if(previousView!==view)window.scrollTo(0,view==='home'?homeScrollPosition:0);
}
function renderLibrary() {
  if (view === 'library') speaker.stop();
  const query = $('#library-search').value.normalize('NFC').trim().toLowerCase();
  const groupData=libraryGroupData();
  const matching = libraryCards().filter(card => (rankFilter === 'all' || rank(card) === rankFilter)
    && (!query || [groupData?.lessonByCard.get(card.id)?.label,card.id, card.han, card.kanji, card.hanja, card.meaning, card.english, card.tags, card.topikCategory, card.notes, card.mainKorean, card.variation?.type, card.variation?.instruction, ...(card.sentenceRefs || []).map(ref=>ref.korean), card.sourceWord?.han, card.sourceWord?.kanji, card.sourceWord?.english].some(text => String(text || '').normalize('NFC').toLowerCase().includes(query))));
  page = Math.max(0, Math.min(page, Math.ceil(matching.length / pageSize) - 1));
  pageCards = matching.slice(page * pageSize, (page + 1) * pageSize);
  const hide = $('#library-hide').checked;
  if(expandedLibrarySentenceId && !librarySentenceCard())clearLibrarySentence();
  let previousLessonId='';
  $('#library-body').innerHTML = pageCards.length ? pageCards.map(card => {
    const lesson=groupData?.lessonByCard.get(card.id),heading=lesson&&lesson.id!==previousLessonId?renderLibraryLessonHeading(lesson,sentenceCollection):'';
    previousLessonId=lesson?.id||'';
    const id = esc(card.id), current = rank(card), mask = hide && !revealedRows.has(card.id);
    const hideHan = mask && settings.libraryDirection === 'han-ko', hideMean = mask && settings.libraryDirection === 'ko-han';
    const accessibleName = hideHan ? 'このカード' : esc(card.han);
    const revealButton = `<button class="masked-answer" data-reveal-row="${id}">表示</button>`;
    const fields = answerFields(card, activeDeck);
    const text = fields.map((field, index) => index ? `<small lang="${field.lang}">${esc(field.text)}</small>` : `<span lang="${field.lang}">${esc(field.text)}</span>`).join('');
    const expanded=expandedLibrarySentenceId===card.id;
    const detailId=`library-sentence-detail-${encodeURIComponent(card.id)}`;
    const sentence=activeDeck==='sentence' && !mask?`<button type="button" class="library-sentence-toggle" data-library-sentence="${id}" aria-expanded="${expanded}"${expanded?` aria-controls="${esc(detailId)}"`:''} aria-label="${esc(card.han)}の単語・解説"><span lang="ko">${esc(card.han)}</span><span class="library-sentence-arrow" aria-hidden="true">⌄</span></button>`:`<span lang="ko">${esc(card.han)}</span>`;
    const detail=expanded?`<tr class="library-sentence-detail"><td colspan="5"><section id="${esc(detailId)}" data-library-sentence-detail="${id}" aria-label="${esc(card.han)}の単語・解説">${renderLibrarySentenceDetails(card)}</section></td></tr>`:'';
    return `${heading}<tr${expanded?' class="library-sentence-expanded"':''}><td><input type="checkbox" data-select-card="${id}" aria-label="${accessibleName}を選ぶ"${selected.has(card.id) ? ' checked' : ''}></td><td class="han-cell">${hideHan ? revealButton : `${sentence}${speechButton(card.han)}`}</td><td class="meaning-cell">${hideMean ? revealButton : text}</td><td>${badge(current)}</td><td><button class="table-queue" data-queue-card="${id}" aria-label="${accessibleName}で演習">演習</button></td></tr>${detail}`;
  }).join('') : '<tr><td colspan="5" class="empty-row">該当するカードがありません</td></tr>';
  $('#page-info').textContent = matching.length ? `${page * pageSize + 1} – ${Math.min((page + 1) * pageSize, matching.length)} / ${matching.length}枚` : '0枚';
  $('#prev-page').disabled = page === 0; $('#next-page').disabled = (page + 1) * pageSize >= matching.length;
  $('#library-direction').textContent = settings.libraryDirection === 'ko-han' ? `韓 → ${getDeck(activeDeck).answerShort}` : `${getDeck(activeDeck).answerShort} → 韓`;
  updateSelection();
  sentenceWordSheet.refresh();
}
function updateSelection() {
  const present = new Set(libraryCards().map(card => card.id)); selected = new Set([...selected].filter(id => present.has(id)));
  $('#selection-count').textContent = `${selected.size}枚選択`; $('#queue-selected').disabled = !selected.size;
  $('#queue-selected').hidden = inOrderedLesson();
  $('#open-bulk-rating').disabled = !selected.size; $('#clear-selection').disabled = !selected.size;
  $('#undo-bulk-rating').hidden = !lastBulkRatingEdit || lastBulkRatingEdit.deckId !== activeDeck || lastBulkRatingEdit.mode !== settings.mode;
  $('#select-page').checked = !!pageCards.length && pageCards.every(card => selected.has(card.id));
  $('#select-page').indeterminate = pageCards.some(card => selected.has(card.id)) && !$('#select-page').checked;
}
function renderBulkRating() {
  if (!bulkRatingDraft) return;
  const { ids, mode, rating } = bulkRatingDraft;
  $('#bulk-rating-context').textContent = `${activeDeck === 'kanji' ? '한漢' : getDeck(activeDeck).label} · ${mode === 'read' ? '읽기' : '쓰기'} · ${ids.size}枚`;
  $('#bulk-rating-options').innerHTML = STATUSES.map(item => `<button type="button" class="rating-choice rating-${item.id}" data-bulk-rating="${item.id}" aria-label="${esc(item.symbol)} ${ratingLabels[item.id]}" aria-pressed="${rating === item.id}"><span class="rating-symbol">${item.symbol}</span><span class="rating-label">${ratingLabels[item.id]}</span></button>`).join('');
  $('#apply-bulk-rating').disabled = !rating;
  $('#apply-bulk-rating').textContent = `${ids.size}枚を変更`;
}
function openBulkRating() {
  updateSelection();
  if (!selected.size) return;
  speaker.stop();
  $('#bulk-rating-error').hidden = true;
  bulkRatingDraft = { ids: new Set(selected), deckId: activeDeck, mode: settings.mode, rating: null };
  renderBulkRating(); $('#bulk-rating-dialog').showModal();
}
function commitBulkRating() {
  const draft = bulkRatingDraft;
  if (!draft?.rating || draft.deckId !== activeDeck || draft.mode !== settings.mode) return;
  const result = applyBulkRating(libraryCards(), records, draft.ids, draft.mode, draft.rating);
  if (!result.edits.length) { $('#bulk-rating-dialog').close(); return; }
  if (!safeWrite(RECORD_KEY, { version: 3, records: result.records })) {
    $('#bulk-rating-error').textContent = 'ステータスを保存できませんでした。変更は適用していません。';
    $('#bulk-rating-error').hidden = false; return;
  }
  records = result.records;
  lastBulkRatingEdit = { deckId: activeDeck, mode: settings.mode, edits: result.edits };
  selected.clear(); $('#bulk-rating-dialog').close();
  renderOverview(); renderLibrary();
  toast(`${result.edits.length}枚を${ratingById.get(draft.rating).symbol} ${ratingLabels[draft.rating]}に変更しました`);
}
function revertBulkRating() {
  if (!lastBulkRatingEdit || lastBulkRatingEdit.deckId !== activeDeck || lastBulkRatingEdit.mode !== settings.mode) return;
  const result = undoBulkRating(records, lastBulkRatingEdit.edits);
  if (!safeWrite(RECORD_KEY, { version: 3, records: result.records })) { toast('変更を元に戻せませんでした', true); return; }
  records = result.records; lastBulkRatingEdit = null;
  renderOverview(); renderLibrary();
  toast(result.restored ? `${result.restored}枚の変更を元に戻しました` : '変更後に演習・編集したカードはそのまま残しました');
}
function practiceSelected(ids) {
  const selectedCards = libraryCards().filter(card => ids.has(card.id)); if (!selectedCards.length) return;
  if (inOrderedLesson()) {
    const lesson=(inConversation()?allConversationLessons():allVariationLessons()).find(lesson=>lesson.cards.some(card=>card.id===selectedCards[0].id));
    if(lesson)chooseStudySet(lesson.id);
    return;
  }
  const reviewing = settings.sessionType === 'review';
  const eligible = reviewing ? practicePool(selectedCards, records, { ...settings, scope: 'all' }) : selectedCards.filter(card => !mistakeCoolingDown(card, records, settings.mode));
  if (!eligible.length) { toast(reviewing ? '選んだカードは、この期間の復習履歴がありません。' : '通常演習では、間違えたカードは2日後から出題します。'); return; }
  if (eligible.length < selectedCards.length) toast(reviewing ? 'この期間に演習したカードを選びました。' : '間違えてから2日未満のカードは除外しました。');
  selected.clear(); startSession(eligible, { all: true }); setView('study'); renderLibrary(); speakQuestion();
}
function filteredLibrary(id) { rankFilter = id; page = 0; selected.clear(); renderOverview(); setView('library'); }
function courseConfig(id) {
  if (id === 'variation') return {
    csvUrl: config.variation?.csvUrl || '',
    fallbackCsvUrl: config.variation?.fallbackCsvUrl || './data/variation.csv',
  };
  const course = config.decks?.[id] || {};
  return { csvUrl: course.csvUrl || (id === 'kanji' ? config.csvUrl : '') || '', fallbackCsvUrl: course.fallbackCsvUrl || (id === 'kanji' ? config.fallbackCsvUrl : '') || getDeck(id).path };
}
function updateWordKanjiReferences() {
  wordKanjiReferences = parseWordKanjiReferences(deckData.get('kanji')?.text || '');
}
function updateSentenceDeck() {
  const sentence=deckData.get('sentence');
  if (!sentence && !variationData && !hanReviewCards.length && !numberCourseCards.length) return;
  const rawCards=sentence?.rawCards || sentence?.cards || [];
  const linked=linkSentenceWords(enrichConversationCards(combineSentenceSources(rawCards,[...(variationData?.cards || []),...hanReviewCards,...numberCourseCards])),deckData.get('vocabulary')?.cards || []);
  deckData.set('sentence',{source:'unavailable',text:'',...sentence,rawCards,cards:linked.cards,referenceWarnings:linked.warnings});
  if (activeDeck === 'sentence') cards=linked.cards;
}
function sourceContent(id) { return id === 'variation' ? variationData : deckData.get(id); }
function parseContent(id, text) { return id === 'variation' ? parseVariationContent(text) : parseDeck(id, text); }

async function fetchText(url, deckId) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), config.fetchTimeoutMs || 10000);
  try {
    const target = new URL(url, location.href);
    if (target.protocol !== 'https:' && target.origin !== location.origin) throw new Error('取得先を確認してください。');
    const response = await fetch(target, { signal: controller.signal, cache: 'no-store', credentials: target.origin === location.origin ? 'same-origin' : 'omit' });
    if (!response.ok) throw Object.assign(new Error('学習データを取得できませんでした。'), { status: response.status });
    const text = await response.text(); if (text.length > 3 * 1024 * 1024) throw new Error('学習データを読み込めませんでした。');
    const parsed=parseContent(deckId,text);
    if (deckId === 'sentence' && !parsed.cards.length) throw new Error('sentenceシートに有効な文章がありません。');
    return { text, ...parsed, httpStatus: response.status };
  } finally { clearTimeout(timer); }
}
function restoreRecords() {
  records = restoreLearningRecords(readJSON(RECORD_KEY, null), readJSON('han-hanja:learning:v2', null), readJSON('han-hanja:progress:v1', {})); saveRecords();
}
function restorePersonalPreferences() {
  preferences = restorePracticePreferences(readJSON(PREF_KEY, null), readJSON('han-hanja:preferences:v3', null));
  activeDeck = getDeck(preferences.deckId || config.defaultDeck).id; settings = practiceSettings(preferences.courses[activeDeck], activeDeck);
  selectedSetIds={kanji:preferences.courses.kanji?.scope==='all'?'all':'essential',vocabulary:'all',sentence:'default:all'};
  sentenceCollection='core';sentenceSelections={core:'default:all',extra:'all',conversation:'',variation:'','han-review':''};
  conversationFilters={};conversationDetailsOpen=false;
  const setPreferences=readJSON(SET_PREF_KEY,null);
  if(setPreferences?.version===1 && setPreferences.selected && typeof setPreferences.selected==='object') {
    for(const id of ['kanji','vocabulary','sentence'])if(typeof setPreferences.selected[id]==='string')selectedSetIds[id]=setPreferences.selected[id];
    if(['extra','conversation','variation','han-review'].includes(setPreferences.sentenceCollection))sentenceCollection=setPreferences.sentenceCollection;
    for(const collection of ['core','extra','conversation','variation','han-review'])if(typeof setPreferences.sentenceSelections?.[collection]==='string')sentenceSelections[collection]=setPreferences.sentenceSelections[collection];
    conversationFilters=normalizeConversationFilters(setPreferences.conversationFilters);
    conversationDetailsOpen=Object.values(conversationFilters).some(Boolean);
  }
}
function reloadRestoredLearning(kind) {
  sentenceWordSheet.close();clearLibrarySentence();speaker.stop();
  // Read the newly committed snapshot without writing it again: keep undo available.
  records=restoreLearningRecords(readJSON(RECORD_KEY,null));restorePersonalPreferences();
  if(!deckData.has(activeDeck)&&deckData.size){activeDeck=deckData.keys().next().value;settings=practiceSettings(preferences.courses[activeDeck],activeDeck);}
  cards=deckData.get(activeDeck)?.cards||[];
  selected.clear();revealedRows.clear();rankFilter='all';page=0;lastBulkRatingEdit=null;
  homeQuery='';homeGroup='all';lastConversationLessonId='';lastVariationLessonId='';
  $('#library-search').value='';syncSettingsForm();startSession();setView('home');renderLibrary();
  toast(kind==='undo'?'取り込み前の履歴に戻しました':'履歴を取り込みました');
}
async function loadTopikExamples() {
  const vocabulary = deckData.get('vocabulary');
  if (config.referencesFromVocabulary && vocabulary?.source && (vocabulary.source !== 'bundled' || vocabulary.hasTopikColumn)) return examplesFromVocabulary(vocabulary.cards);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), config.fetchTimeoutMs || 10000);
  try {
    const response = await fetch('./data/topik1.csv', { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('使用参考例を取得できませんでした。');
    const text = await response.text();
    if (text.length > 3 * 1024 * 1024) throw new Error('使用参考例のサイズを確認してください。');
    const result = parseTopikExamples(text);
    if (!result.examples.length) throw new Error('使用参考例がありません。');
    return result.examples;
  } finally { clearTimeout(timer); }
}
async function retryTopikExamples() {
  if (topikState === 'loading') return;
  topikState = 'loading'; renderCard();
  try { topikExamples = await loadTopikExamples(); topikState = 'ready'; }
  catch { topikState = 'error'; }
  renderCard();
}
async function loadCourse(id) {
  const source = courseConfig(id);
  try {
    const parse=text=>{
      const parsed=parseContent(id,text);
      if(!parsed.cards.length) throw new Error('有効な教材がありません。');
      return parsed;
    };
    const result=await loadInitialContent({storage:{getItem:key=>localStorage.getItem(key)},id,url:source.csvUrl,bundledUrl:source.fallbackCsvUrl,parse,fetchText:url=>fetchText(url,id)});
    if(result.source==='remote' && !['sentence','variation'].includes(id)) cacheContent(id,source.csvUrl,result.text,result.fetchedAt);
    trackContent(id,result);
    return result;
  } catch (error) {
    trackContent(id, { source: 'unavailable' }, error);
    throw error;
  }
}
function applyCategorySheet(text) {
  const result = parseCategorySheet(text);
  if (!result.sets.length) throw new Error(result.warnings.length ? '有効な演習セットがありません。' : '演習セットの条件行がまだありません。');
  const changed = !sheetSetsLoaded || text !== categorySheetText;
  sheetSets = result.sets; categorySheetText = text; sheetSetsLoaded = true;
  if (result.warnings.length) console.warn('[演習セット]', ...result.warnings);
  return changed;
}
function trackCategoryContent(source, error = null, fetchedAt = null) {
  try {
    recordContentDiagnostics(localStorage, 'category_enshu', {
      source, cardCount: sheetSets.length, lastSuccessAt: fetchedAt,
      httpStatus: error ? error.status : source === 'remote' ? 200 : null,
      error: error instanceof Error ? error.message : '',
    });
  } catch { /* Set diagnostics never interrupt practice or change learning records. */ }
}
async function loadCategorySets({initial=false}={}) {
  const url = config.categorySetsCsvUrl;
  if (!url) return false;
  if(initial) {
    try {
      const parse=text=>{const parsed=parseCategorySheet(text);if(!parsed.sets.length)throw new Error('演習セットがありません。');return parsed;};
      const result=await loadInitialContent({storage:{getItem:key=>localStorage.getItem(key)},id:'category_enshu',url,bundledUrl:config.categorySetsFallbackCsvUrl || './data/category-sets.csv',parse,fetchText:async target=>{
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),config.fetchTimeoutMs||20000);
        try {
          const destination=new URL(target,location.href);
          if(destination.protocol!=='https:' && destination.origin!==location.origin)throw new Error('セットの取得先を確認してください。');
          const response=await fetch(destination,{signal:controller.signal,cache:'no-store',credentials:destination.origin===location.origin?'same-origin':'omit'});
          if(!response.ok)throw new Error('演習セットを取得できませんでした。');
          const text=await response.text();if(text.length>3*1024*1024)throw new Error('演習セットのサイズを確認してください。');
          return {text,...parse(text)};
        } finally {clearTimeout(timer);}
      }});
      const changed=applyCategorySheet(result.text);trackCategoryContent(result.source,null,result.fetchedAt);
      return changed;
    } catch(error) {trackCategoryContent('unavailable',error);return false;}
  }
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), config.fetchTimeoutMs || 20000);
  try {
    const target = new URL(url, location.href);
    if (target.protocol !== 'https:' && target.origin !== location.origin) throw new Error('セットの取得先を確認してください。');
    const response = await fetch(target, { signal: controller.signal, cache: 'no-store', credentials: target.origin === location.origin ? 'same-origin' : 'omit' });
    if (!response.ok || /text\/html/i.test(response.headers.get('content-type') || '')) throw Object.assign(new Error('演習セットを取得できませんでした。'), { status: response.status });
    const text = await response.text();
    if (text.length > 3 * 1024 * 1024) throw new Error('演習セットのサイズを確認してください。');
    const changed = applyCategorySheet(text);
    const fetchedAt = new Date().toISOString();
    cacheContent('category_enshu', url, text, fetchedAt);
    trackCategoryContent('remote', null, fetchedAt);
    return changed;
  } catch (error) {
    console.warn('[演習セット]', error instanceof Error ? error.message : '取得に失敗しました。');
    try {
      const snapshot = readContentSnapshot(localStorage, 'category_enshu', url);
      if (snapshot) {
        const changed = applyCategorySheet(snapshot.text);
        trackCategoryContent('cached', error, snapshot.fetchedAt);
        return changed;
      }
    } catch { /* Keep the previous valid set definitions. */ }
    trackCategoryContent(sheetSetsLoaded ? 'cached' : 'unavailable', error);
    return false;
  } finally { clearTimeout(timer); }
}
function trackContent(id, result, error = null) {
  try {
    recordContentDiagnostics(localStorage, id, {
      source: result.source, cardCount: (result.rawCards || result.cards)?.length, warningCount: result.warnings?.length,
      lastSuccessAt: result.fetchedAt, httpStatus: error ? error.status : result.source === 'remote' ? result.httpStatus : null,
      error: error instanceof Error ? error.message : '',
    });
  } catch { /* Diagnostics must never interrupt practice or alter learning records. */ }
}
function cacheContent(id, url, text, fetchedAt) {
  try { writeContentCache(localStorage, id, url, text, fetchedAt); } catch { /* Keep learning usable without storage. */ }
}
async function refreshRemote() {
  if (polling || document.visibilityState !== 'visible') return; polling = true;
  try {
    const categoryTask = loadCategorySets();
    const remoteIds = CONTENT_SOURCE_IDS.filter(id => courseConfig(id).csvUrl);
    const results = await Promise.allSettled(remoteIds.map(id => fetchText(courseConfig(id).csvUrl, id)));
    const candidates = new Map(remoteIds.map((id,index) => [id, results[index].status === 'fulfilled' ? results[index].value : sourceContent(id)]));
    const sentenceCandidate = candidates.get('sentence') || sourceContent('sentence');
    const variationCandidate = candidates.get('variation') || variationData;
    let sourceConflict = null;
    try { combineSentenceSources(sentenceCandidate?.rawCards || sentenceCandidate?.cards || [], [...(variationCandidate?.cards || []),...hanReviewCards,...numberCourseCards]); }
    catch (error) { sourceConflict = error; }
    let changed = false, referencesChanged = false;
    results.forEach((response, index) => {
      const id = remoteIds[index];
      const error = response.status === 'rejected' ? response.reason : ['sentence','variation'].includes(id) ? sourceConflict : null;
      if (error) {
        const previous = sourceContent(id);
        trackContent(id, { ...previous, source: previous?.source === 'bundled' ? 'bundled' : previous?.source && previous.source !== 'unavailable' ? 'cached' : 'unavailable' }, error);
        console.warn('[教材更新]', id, error instanceof Error ? error.message : '取得に失敗しました。');
        return;
      }
      const result = { ...response.value, source: 'remote', fetchedAt: new Date().toISOString() };
      cacheContent(id, courseConfig(id).csvUrl, result.text, result.fetchedAt);
      trackContent(id, result);
      const contentChanged = result.text !== sourceContent(id)?.text;
      // Unchanged responses still refresh diagnostics, while retaining linked words
      // and conversation grouping added after parsing the original CSV.
      const next = contentChanged ? result : { ...sourceContent(id), source: result.source, fetchedAt: result.fetchedAt };
      if (id === 'variation') variationData = next;
      else deckData.set(id, next);
      if (contentChanged) {
        changed = true;
        if (id === activeDeck) cards = result.cards;
        referencesChanged = true;
        if (id === 'vocabulary' && config.referencesFromVocabulary) {
          topikExamples = examplesFromVocabulary(result.cards); topikState = 'ready'; referencesChanged = true;
        }
      }
    });
    const categoriesChanged = await categoryTask;
    if(referencesChanged) updateSentenceDeck();
    if (changed || categoriesChanged) {
      updateWordKanjiReferences();
      updateCourseChrome(); renderOverview(); renderLibrary();
      if (revealed && referencesChanged) renderCard();
    }
  } catch (error) { console.warn('[教材更新]', error instanceof Error ? error.message : '更新を確認できませんでした。'); }
  finally { polling = false; }
}
function openSettings(target = 'course') {
  speaker.stop(); syncSettingsForm();
  settingsDrafts = { course: draftSettings, common: { ...settings, ...sharedPracticeSettings(preferences.commonPractice) } };
  settingsTarget = target === 'common' ? 'common' : 'course';
  draftSettings = settingsDrafts[settingsTarget];
  renderSettings(); learningBackupControls?.refresh(); $('#practice-settings').showModal();
}
function persistSettings({ start = false } = {}) {
  preferences = applyPracticeSettings(preferences, draftSettings, { target: settingsTarget, deckId: activeDeck });
  settings = practiceSettings(preferences.courses[activeDeck], activeDeck);
  if (!savePreferences()) { toast('設定を保存できませんでした', true); return; }
  $('#practice-settings').close();
  if (start) { startSession(); setView('study'); renderLibrary(); speakQuestion(); }
  else {
    updateCourseChrome(); renderOverview(); renderLibrary();
    toast(settingsTarget === 'common' ? '全教材の基本設定を保存しました' : 'この教材の設定を保存しました');
  }
}
function handleCardAction(action) {
  if (action === 'reveal') reveal();
  else if (action === 'advance') advance();
  else if (action === 'previous') previous();
  else if (action === 'reload') location.reload();
  else if (action === 'reload-examples') retryTopikExamples();
  else if (action === 'settings') openSettings();
  else if (action === 'reshuffle-all' && inAllRandomPractice()) startSession(null, { autoplay: true });
  else if (action === 'repeat-variation' && inVariation()) startSession(null, { autoplay: true });
  else if (action === 'next-set') {
    if (sessionLesson) {
      const next = inVariation() ? nextVariationSet() : nextConversationSet();
      if (next) chooseStudySet(next.id); else setView('home');
    } else startSession(null, { autoplay: true });
  }
}
function bind() {
  learningBackupControls=createLearningBackupControls({storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)},onRestored:reloadRestoredLearning,stopSpeech:()=>speaker.stop()});
  document.addEventListener('click', event => {
    $$('[data-home-picker][open]').forEach(picker => { if (!picker.contains(event.target)) picker.open = false; });
    if(sentenceWordSheet.inlineState() && !event.target.closest('.sentence-word'))sentenceWordSheet.close();
    const usageRow = event.target.closest('[data-usage-example-row]');
    const usageToggle = event.target.closest('[data-usage-toggle]') || (!event.target.closest('button,a,input,select,textarea') && usageRow?.querySelector('[data-usage-toggle]'));
    if (usageToggle) {
      const example = document.getElementById(usageToggle.getAttribute('aria-controls'));
      if (!example) return;
      const expanded = usageToggle.getAttribute('aria-expanded') !== 'true';
      usageToggle.setAttribute('aria-expanded', String(expanded));
      usageToggle.closest('[data-usage-example-row]').classList.toggle('usage-expanded', expanded);
      example.hidden = !expanded;
      if (!expanded) speaker.stop();
      return;
    }
    const target = event.target.closest('button,a'); if (!target) return;
    if(target.hasAttribute('data-sentence-word-open')) { sentenceWordSheet.open(Number(target.dataset.sentenceWordOpen));return; }
    if(target.hasAttribute('data-sentence-word-status')) { sentenceWordSheet.open(Number(target.dataset.sentenceWordStatus),{status:true});return; }
    if(target.dataset.sentenceWordRating) { sentenceWordSheet.rateInline(target.dataset.sentenceWordRating);return; }
    if(target.dataset.sentenceWordMode) { sentenceWordSheet.setMode(target.dataset.sentenceWordMode);return; }
    if(target.dataset.librarySentence) { toggleLibrarySentence(target.dataset.librarySentence);return; }
    if (target.dataset.homeDeck && loaded) { switchDeck(target.dataset.homeDeck); if(target.dataset.homeDeck==='sentence') switchSentenceCollection('core'); return; }
    if (target.dataset.sentenceCollection && loaded) { openSentenceCollection(target.dataset.sentenceCollection); return; }
    if (target.hasAttribute('data-library-back')) { returnToLessonHome(); return; }
    if (target.dataset.homeMode && loaded) { switchMode(target.dataset.homeMode); return; }
    if (target.hasAttribute('data-start-practice') && loaded) { startDefaultPractice(); return; }
    if (target.hasAttribute('data-start-all-random') && loaded) { startAllRandomPractice(); return; }
    if (target.hasAttribute('data-start-random-review') && loaded) { startRandomHanReview(); return; }
    if (target.hasAttribute('data-start-random-numbers') && loaded) { startRandomNumberPractice(); return; }
    if (target.hasAttribute('data-open-number-course') && loaded) { homeGroup='scene:numbers';homeQuery='';renderHome();return; }
    if (target.hasAttribute('data-reset-conversation-filters') && inConversation()) {
      conversationFilters = normalizeConversationFilters({}); savePreferences(); renderHome(); return;
    }
    if (target.hasAttribute('data-start-set') && loaded) { chooseStudySet(target.dataset.startSet); return; }
    if (target.hasAttribute('data-list-set') && loaded) { chooseStudySet(target.dataset.listSet, { list: true }); return; }
    if (target.hasAttribute('data-list-group') && loaded) { openGroupLibrary(target.dataset.listGroup); return; }
    if (target.hasAttribute('data-set-group')) { homeGroup = target.dataset.setGroup; renderHome(); $$('[data-set-group]').find(button=>button.dataset.setGroup===homeGroup)?.focus({preventScroll:true}); return; }
    if (target.hasAttribute('data-resume-study')) { setView('study'); speakQuestion(); return; }
    if (target.dataset.speak) { speaker.toggle(target.dataset.speak); return; }
    if (target.dataset.bulkRating && bulkRatingDraft) {
      bulkRatingDraft.rating = target.dataset.bulkRating; renderBulkRating();
      $(`[data-bulk-rating="${bulkRatingDraft.rating}"]`)?.focus({ preventScroll: true }); return;
    }
    if (target.closest('#practice-settings') && (target.dataset.practiceType || target.dataset.mode || target.dataset.view)) $('#practice-settings').close();
    if (target.dataset.practiceType && loaded) switchPracticeType(target.dataset.practiceType);
    if (target.dataset.mode && loaded) switchMode(target.dataset.mode);
    if (target.dataset.view) { setView(target.dataset.view); if (target.dataset.view === 'study') speakQuestion(); }
    if (target.dataset.action) handleCardAction(target.dataset.action);
    if (target.dataset.rating) rateCard(target.dataset.rating);
    if (target.dataset.rankFilter) filteredLibrary(target.dataset.rankFilter);
    if (target.dataset.rankTile) filteredLibrary(target.dataset.rankTile);
    if (target.dataset.revealRow) { revealedRows.add(target.dataset.revealRow); renderLibrary(); }
    if (target.dataset.queueCard) practiceSelected(new Set([target.dataset.queueCard]));
  });
  $('#home-view').addEventListener('input', event => {
    if (event.target.id !== 'set-search') return;
    homeQuery = event.target.value;
    clearTimeout(homeSearchTimer);
    homeSearchTimer = setTimeout(() => {
      const focused = document.activeElement?.id === 'set-search';
      renderHome();
      if (focused) $('#set-search')?.focus({ preventScroll: true });
    }, 140);
  });
  $('#home-view').addEventListener('change', event => {
    const field = event.target.dataset.conversationFilter;
    if (!inConversation() || !Object.hasOwn(normalizeConversationFilters({}), field)) return;
    conversationFilters = normalizeConversationFilters({ ...conversationFilters, [field]: event.target.value });
    savePreferences(); renderHome();
    $(`[data-conversation-filter="${field}"]`)?.focus({ preventScroll: true });
  });
  $('#home-view').addEventListener('toggle', event => {
    if (event.target.id === 'conversation-filters' && event.target.isConnected) conversationDetailsOpen = event.target.open;
  }, true);
  $('#flashcard').addEventListener('input', event => {
    if (['hangul-input', 'recall-input'].includes(event.target.id)) submitted = event.target.value;
  });
  $('#flashcard').addEventListener('compositionstart', () => { composing = true; });
  $('#flashcard').addEventListener('compositionend', () => { composing = false; compositionEndedAt = performance.now(); });
  $('#flashcard').addEventListener('keydown', event => {
    if (event.target.id !== 'hangul-input' || event.key !== 'Enter') return;
    if (event.isComposing || composing || event.keyCode === 229 || (compositionEndedAt > 0 && performance.now() - compositionEndedAt < 120)) { event.preventDefault(); return; }
    if (activeDeck === 'sentence' && !event.shiftKey) { event.preventDefault(); checkWriting(); }
  });
  $('#flashcard').addEventListener('submit', event => {
    if (event.target.id === 'write-form') { event.preventDefault(); if (!composing) checkWriting(); }
  });
  $('#new-session').onclick = () => startSession(null, { autoplay: true });
  $('#open-global-settings').onclick = () => openSettings('common');
  $('#close-settings').onclick = () => $('#practice-settings').close();
  $('#settings-form').onclick = event => {
    const target = event.target.closest('button'); if (!target) return;
    let focusSelector;
    if (target.dataset.settingsTarget) {
      settingsDrafts[settingsTarget] = draftSettings;
      settingsTarget = target.dataset.settingsTarget;
      draftSettings = settingsDrafts[settingsTarget];
      focusSelector = `[data-settings-target="${settingsTarget}"]`;
    } else if (target.dataset.settingsRating) {
      const id = target.dataset.settingsRating;
      draftSettings.ratings = draftSettings.ratings.includes(id) ? draftSettings.ratings.filter(value => value !== id) : [...draftSettings.ratings, id];
      focusSelector = `[data-settings-rating="${id}"]`;
    } else if (target.dataset.preset) {
      draftSettings.ratings = target.dataset.preset === 'default' ? ['hard','again','unseen'] : target.dataset.preset === 'weak' ? ['hard','again','unsure'] : target.dataset.preset === 'new' ? ['unseen'] : STATUSES.map(item => item.id);
      draftSettings.recentMistakesDays = 0; draftSettings.excludeRecentDays = 0;
      focusSelector = `[data-preset="${target.dataset.preset}"]`;
    } else if (target.dataset.choice) {
      const field = target.dataset.choice, raw = target.dataset.choiceValue;
      draftSettings[field] = field === 'shuffle' ? raw === 'true' : ['limit','scope'].includes(field) ? raw : Number(raw);
      focusSelector = `[data-choice="${field}"][data-choice-value="${raw}"]`;
    } else if (target.id === 'reset-settings') {
      draftSettings = practiceSettings({ mode: settings.mode, sessionType: settings.sessionType, libraryDirection: settings.libraryDirection }, activeDeck);
      focusSelector = '#reset-settings';
    } else return;
    renderSettings(); $(focusSelector)?.focus({ preventScroll: true });
  };
  $('#settings-due').onchange = event => { draftSettings.includeDue = event.target.checked; renderSettings(); };
  $('#save-settings').onclick = () => persistSettings();
  $('#settings-form').onsubmit = event => {
    event.preventDefault();
    if (settingsTarget === 'common') { persistSettings(); return; }
    if (!(inOrderedLesson() ? studyCards().length : practicePool(studyCards(), records, scopedSettings(draftSettings)).length)) return;
    persistSettings({ start: true });
  };
  $('#library-search').oninput = () => { clearLibrarySentence(); page = 0; renderLibrary(); };
  $('#library-hide').onchange = () => { clearLibrarySentence(); revealedRows.clear(); renderLibrary(); };
  $('#library-direction').onclick = () => { clearLibrarySentence(); settings.libraryDirection = settings.libraryDirection === 'ko-han' ? 'han-ko' : 'ko-han'; savePreferences(); revealedRows.clear(); renderLibrary(); };
  $('#library-body').onchange = event => {
    const el = event.target;
    if (el.dataset.selectCard) { if (el.checked) selected.add(el.dataset.selectCard); else selected.delete(el.dataset.selectCard); updateSelection(); }

  };
  $('#select-page').onchange = event => { pageCards.forEach(card => { if (event.target.checked) selected.add(card.id); else selected.delete(card.id); }); renderLibrary(); };
  $('#queue-selected').onclick = () => practiceSelected(new Set(selected));
  $('#clear-selection').onclick = () => { selected.clear(); renderLibrary(); };
  $('#open-bulk-rating').onclick = openBulkRating;
  $('#apply-bulk-rating').onclick = commitBulkRating;
  $('#undo-bulk-rating').onclick = revertBulkRating;
  $('#close-bulk-rating').onclick = $('#cancel-bulk-rating').onclick = () => $('#bulk-rating-dialog').close();
  $('#bulk-rating-dialog').addEventListener('close', () => { bulkRatingDraft = null; });
  $('#prev-page').onclick = () => { clearLibrarySentence(); page -= 1; renderLibrary(); }; $('#next-page').onclick = () => { clearLibrarySentence(); page += 1; renderLibrary(); };
  window.addEventListener('pagehide', () => speaker.stop());
  document.addEventListener('visibilitychange', () => { if (document.hidden) speaker.stop(); else if (loaded) refreshRemote(); });
  window.addEventListener('hashchange', () => setView(location.hash.slice(1), { hash: false }));
  document.addEventListener('keydown', event => {
    if(event.key==='Escape') {
      const picker=$$('[data-home-picker][open]')[0];
      if(picker){event.preventDefault();picker.open=false;picker.querySelector('summary').focus({preventScroll:true});return;}
    }
    if(event.key==='Escape' && sentenceWordSheet.isOpen()){event.preventDefault();sentenceWordSheet.close();return;}
    if (view !== 'study' || settings.mode !== 'read' || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || $('#practice-settings').open || $('#bulk-rating-dialog').open || $('#learning-restore-dialog').open || sentenceWordSheet.isOpen()) return;
    const target = event.target; if (target.closest('input,select,textarea,[contenteditable=true]')) return;
    if (event.code === 'Space' && !revealed && (!target.closest('button,a') || target.closest('#reveal-card'))) { event.preventDefault(); reveal(); }
    else if (revealed && /^[1-6]$/.test(event.key)) { event.preventDefault(); rateCard(STATUSES[Number(event.key) - 1].id); }
  });
}
async function init() {
  $$('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); }); bind();
  restorePersonalPreferences();
  syncSettingsForm(); updateCourseChrome(); setView(location.hash.slice(1), { hash: false });
  const results = await Promise.allSettled([...CONTENT_SOURCE_IDS.map(id => loadCourse(id)), loadCategorySets({initial:true})]);
  results.slice(0, CONTENT_SOURCE_IDS.length).forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    const id = CONTENT_SOURCE_IDS[index];
    if (id === 'variation') variationData = result.value;
    else deckData.set(id, result.value);
  });
  try { updateSentenceDeck(); }
  catch (error) {
    trackContent('variation', {source:'unavailable'}, error);
    variationData = null; updateSentenceDeck();
  }
  // Persist startup sentence sources only after their combined IDs are valid.
  for (const id of ['sentence','variation']) {
    const result = sourceContent(id);
    if (result?.source === 'remote') cacheContent(id,courseConfig(id).csvUrl,result.text,result.fetchedAt);
  }
  updateWordKanjiReferences();
  // A live word snapshot supplies its own references; bundled decks retain the legacy fallback.
  loadTopikExamples().then(examples => { topikExamples = examples; topikState = 'ready'; })
    .catch(() => { topikState = 'error'; })
    .finally(() => { if (loaded && revealed) renderCard(); });
  if (!deckData.has(activeDeck) && deckData.size) {
    activeDeck = deckData.keys().next().value; settings = practiceSettings(preferences.courses[activeDeck], activeDeck);
    notice('選んだ教材を開けなかったため、別の教材を表示しています。', true);
  }
  cards = deckData.get(activeDeck)?.cards || []; restoreRecords(); loaded = true; syncSettingsForm(); startSession(); renderLibrary(); savePreferences();
  if(pendingTransferKey){openSettings('common');learningBackupControls.openTransferKey(pendingTransferKey);}
  if (!cards.length) notice('学習データを読み込めませんでした。通信を確認して再読み込みしてください。', true);
  if (config.categorySetsCsvUrl || CONTENT_SOURCE_IDS.some(id => courseConfig(id).csvUrl)) {
    void refreshRemote();
    setInterval(refreshRemote, config.refreshIntervalMs || 60000);
  }
}
init().catch(() => { loaded = true; notice('画面を開けませんでした。再読み込みしてください。', true); renderCard(); });
