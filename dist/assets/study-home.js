import { normalizeConversationFilters } from './conversation-filters.js?v=3';
import { matchesVariationScene, variationSceneOptions } from './variation-scenes.js?v=20261225-2';
import { conversationGenreOptions } from './conversation-genres.js';
import { renderSentenceNavigation } from './sentence-navigation.js?v=20261217';

const STATUSES = Object.freeze([
  { id: 'solid', symbol: '◎', label: '完璧' },
  { id: 'good', symbol: '○', label: 'できた' },
  { id: 'unsure', symbol: '△', label: 'あいまい' },
  { id: 'again', symbol: '❌', label: 'もう一度' },
  { id: 'hard', symbol: '❌❌❌', label: '全然' },
  { id: 'unseen', symbol: 'ー', label: '未回答' },
]);
const GROUPS = ['基本', 'カテゴリ', 'TOPIK1', 'セット', 'カスタム'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const count = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const number = value => count(value).toLocaleString('ja-JP');
const percentage = value => Number.isFinite(Number(value)) ? Math.round(Math.max(0, Math.min(100, Number(value)))) : 0;
const searchValue = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('ja-JP');
const CONVERSATION_FILTER_FIELDS = Object.freeze([
  ['speechStyle', '話し方'], ['audience', '距離感・対象'], ['priority', '学習優先度'],
  ['role', '会話の役割'], ['speaker', '話者'], ['wordTag', '単語由来タグ'],
]);

function conversationFilterControls(filters, options, open) {
  const normalized = normalizeConversationFilters(filters);
  const active = CONVERSATION_FILTER_FIELDS.filter(([key]) => normalized[key]).length;
  const fields = CONVERSATION_FILTER_FIELDS.map(([key, label]) => {
    const optionKey = value => searchValue(normalizeConversationFilters({ [key]: value })[key]).trim();
    const byValue = new Map();
    if (Array.isArray(options?.[key])) for (const value of options[key]) {
      const shown = String(value ?? '').trim(), identity = optionKey(shown);
      if (identity && !byValue.has(identity)) byValue.set(identity, shown);
    }
    const choices = [...byValue.values()];
    if (!choices.length) return '';
    const selected = byValue.get(optionKey(normalized[key])) ?? normalized[key];
    const stale = selected && !choices.includes(selected) ? `<option value="${esc(selected)}" selected>${esc(selected)}（対象なし）</option>` : '';
    return `<label class="home-conversation-filter" for="conversation-filter-${key}"><span>${label}</span><select id="conversation-filter-${key}" data-conversation-filter="${key}"><option value=""${selected ? '' : ' selected'}>すべて</option>${stale}${choices.map(value => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(value)}</option>`).join('')}</select></label>`;
  }).join('');
  return `<details id="conversation-filters" class="home-conversation-filters" data-conversation-details${open ? ' open' : ''}><summary>詳細な絞り込み${active ? `<span class="home-filter-count" aria-label="${active}件の条件を選択中">${active}</span>` : ''}</summary><div class="home-conversation-filter-grid">${fields}</div><div class="home-conversation-filter-footer"><button type="button" class="home-filter-reset" data-reset-conversation-filters${active ? '' : ' disabled'}>条件をクリア</button></div></details>`;
}

function progressFor(source = {}) {
  const total = count(source.total ?? source.count);
  const counts = Object.fromEntries(STATUSES.map(status => [status.id, count(source.counts?.[status.id])]));
  const ratedTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);
  if (ratedTotal < total) counts.unseen += total - ratedTotal;
  const denominator = Math.max(total, ratedTotal);
  const mastered = counts.solid + counts.good;
  return {
    total,
    counts,
    denominator,
    masteredPercent: percentage(source.masteredPercent ?? (total ? mastered / total * 100 : 0)),
    attemptedPercent: percentage(source.attemptedPercent ?? (total ? (total - counts.unseen) / total * 100 : 0)),
  };
}

function distribution(progress, label, compact = false, unit = '枚') {
  const summary = STATUSES.map(status => `${status.symbol} ${status.label} ${number(progress.counts[status.id])}${unit}`).join('、');
  return `<div class="home-distribution${compact ? ' home-distribution-compact' : ''}" role="img" aria-label="${esc(label)}の評価：${esc(summary)}">${STATUSES.filter(status => progress.counts[status.id]).map(status => {
    const amount = progress.counts[status.id];
    const width = progress.denominator ? amount / progress.denominator * 100 : 0;
    return `<span class="home-distribution-segment home-rating-${status.id}" style="width:${width}%" title="${esc(status.symbol)} ${esc(status.label)} ${number(amount)}${unit}" aria-hidden="true">${!compact && width >= 8 ? `<span>${number(amount)}</span>` : ''}</span>`;
  }).join('')}</div>`;
}

function courseCard(course, activeDeck) {
  const selected = course.id === activeDeck;
  const progress = progressFor({ ...course, ...course.progress });
  const loaded = course.available !== false;
  return `<button type="button" class="home-course${selected ? ' is-selected' : ''}" ${course.id==='han-review'?'data-sentence-collection="han-review"':`data-home-deck="${esc(course.id)}"`} aria-pressed="${selected}" aria-label="${esc(course.label)}の学習セット、${loaded ? `${number(progress.total)}枚、習得 ${progress.masteredPercent}%` : '読み込み中'}">
    <span class="home-course-top"><strong class="home-course-label">${esc(course.label)}</strong><span class="home-course-check" aria-hidden="true">${selected ? '✓' : activeDeck === 'sentence' ? '' : '→'}</span></span>
    <span class="home-course-bottom"><span class="home-course-count">${loaded ? `<strong>${number(progress.total)}</strong> 枚` : '読み込み中…'}</span><span class="home-course-percent">○・◎ <strong>${loaded ? progress.masteredPercent : '—'}%</strong></span></span>
    ${distribution(progress, course.label, true)}
  </button>`;
}

function setRow(set, canCreate) {
  const progress = progressFor(set);
  const label = String(set.label ?? '');
  const custom = set.group === 'カスタム' || set.kind === 'custom';
  const conversation = set.kind === 'conversation';
  const variation = set.kind === 'variation';
  const unit = conversation ? '発話' : variation ? '文' : '枚';
  return `<li class="home-set-row">
    <div class="home-set-main">
      <div class="home-set-title"><h3>${esc(label)}</h3><span class="home-set-group">${esc(set.group)}</span><span class="home-set-count">${number(progress.total)}${unit}</span></div>
      <div class="home-set-progress">${distribution(progress, label, false, unit)}<span class="home-set-percent" aria-label="○・◎の割合 ${progress.masteredPercent}%"><span>○・◎</span> <strong>${progress.masteredPercent}<small>%</small></strong></span></div>
    </div>
    <div class="home-set-actions"><button type="button" class="home-button home-button-primary" data-start-set="${esc(set.id)}" aria-label="${esc(label)}${conversation ? 'のレッスンを開始' : variation ? 'で変形を練習' : 'で演習'}"${progress.total ? '' : ' disabled'}>${conversation ? '開始' : variation ? '練習' : '演習'}<span aria-hidden="true">→</span></button><button type="button" class="home-button home-button-secondary" data-list-set="${esc(set.id)}" aria-label="${esc(label)}のカード一覧">一覧</button>${canCreate && custom ? `<button type="button" class="home-delete" data-delete-set="${esc(set.id)}" aria-label="${esc(label)}を削除" title="セットを削除"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6M14 10v6"/></svg></button>` : ''}</div>
  </li>`;
}

function variationSceneControls(options,total,selected) {
  const button=(id,label,count,all=false)=>`<div class="home-scene-option${all?' home-scene-option-all':''}${selected===id?' is-selected':''}"><button type="button" class="home-scene-choice${all?' home-scene-all':''}" data-set-group="${esc(id)}" aria-pressed="${selected===id}" aria-label="${esc(label)}、${number(count)}セット"><strong>${esc(label)}</strong><span>${number(count)}セット</span></button><button type="button" class="home-scene-list" data-list-group="${esc(id)}" aria-label="${esc(label)}の例文をまとめて一覧"${count?'':' disabled'}>一覧</button></div>`;
  return `<section class="home-variation-scenes" aria-labelledby="variation-scenes-heading"><div class="home-scene-heading"><h3 id="variation-scenes-heading">シーンで選ぶ</h3>${button('all','すべて',total,true)}</div><div class="home-scene-grid" role="group" aria-label="練習するシーン">${options.map(option=>button(option.id,option.label,option.count)).join('')}</div></section>`;
}

function conversationGenreControls(options,total,selected) {
  const button = (id,label,total,all=false) => `<div class="home-scene-option${all?' home-scene-option-all':''}${selected===id?' is-selected':''}"><button type="button" class="home-scene-choice${all?' home-scene-all':''}" data-set-group="${esc(id)}" aria-pressed="${selected===id}" aria-label="${esc(label)}、${number(total)}レッスン"><strong>${esc(label)}</strong><span>${number(total)}レッスン</span></button><button type="button" class="home-scene-list" data-list-group="${esc(id)}" aria-label="${esc(label)}の例文をまとめて一覧"${total?'':' disabled'}>一覧</button></div>`;
  return `<section class="home-variation-scenes home-conversation-genres" aria-labelledby="conversation-genres-heading"><div class="home-scene-heading"><h3 id="conversation-genres-heading">ジャンルで選ぶ</h3>${button('all','すべて',total,true)}</div><div class="home-scene-grid" role="group" aria-label="会話のジャンル">${options.map(option=>button(option.id,option.label,option.count)).join('')}</div></section>`;
}

/** Render the home screen. The caller owns state, event handling, and the set builder dialog. */
export function renderStudyHome({ courses = [], activeDeck = 'kanji', mode = null, sets = [], query = '', group = 'all', canResume = false, canCreate = false, sentenceCollection='core', extraProgress={}, conversationProgress={}, variationProgress={}, hanReviewProgress={}, numberProgress={}, allRandomCount=null, conversationFilters={}, conversationFilterOptions={}, conversationDetailsOpen=false } = {}) {
  const selectedCourse = courses.find(course => course.id === (activeDeck==='sentence' && sentenceCollection==='han-review'?'han-review':activeDeck)) || courses.find(course=>course.id===activeDeck);
  const available = selectedCourse?.available !== false;
  const normalizedQuery = searchValue(query).trim();
  const filteredSets = sets.filter(set => {
    const haystack = activeDeck === 'sentence' && sentenceCollection === 'conversation' && typeof set.searchText === 'string'
      ? set.searchText : `${set.label ?? ''} ${set.group ?? ''} ${set.searchText ?? ''} ${activeDeck==='sentence'&&['variation','han-review'].includes(sentenceCollection)?(set.scenes||[]).map(scene=>scene.label).join(' '):''}`;
    return matchesVariationScene(set,group) && (!normalizedQuery || searchValue(haystack).includes(normalizedQuery));
  });
  const groups = [...new Set([...GROUPS, ...sets.map(set => String(set.group ?? ''))])].filter(Boolean);
  const shownGroups = groups.filter(value => value === group || sets.some(set => set.group === value));
  const modes = [{ id: 'read', label: '읽기', direction: activeDeck === 'sentence' ? '한→日' : activeDeck === 'vocabulary' ? '단어→単語' : '한→漢' }, { id: 'write', label: '쓰기', direction: activeDeck === 'sentence' ? '日→한' : activeDeck === 'vocabulary' ? '単語→단어' : '漢→한' }];
  const selectedMode = mode === 'read' || mode === 'write' ? mode : activeDeck === 'kanji' ? 'write' : 'read';
  const extra=activeDeck==='sentence' && sentenceCollection==='extra';
  const conversation=activeDeck==='sentence' && sentenceCollection==='conversation';
  const hanReview=activeDeck==='sentence' && sentenceCollection==='han-review';
  const variation=activeDeck==='sentence' && ['variation','han-review'].includes(sentenceCollection);
  const scenes=variation?variationSceneOptions(sets,group):[];
  const genres=conversation?conversationGenreOptions(sets):[];
  const selectedScene=scenes.find(scene=>scene.id===group);
  const additional=progressFor(extraProgress);
  const collectionPicker=activeDeck==='sentence'&&!hanReview?renderSentenceNavigation({active:sentenceCollection,available,core:selectedCourse?.count,extra:extraProgress.total,conversation:conversationProgress.lessonCount,variation:variationProgress.lessonCount,hanReview:hanReviewProgress.lessonCount}):'';
  const collectionTitle=hanReview?'han復習':conversation?'conversation':variation?'variation':extra?'extra':selectedCourse?.label ?? (activeDeck === 'vocabulary' ? '単語' : '한漢');
  const itemLabel=conversation?'レッスン':'セット';
  const canStart=available && (!extra || additional.total) && (!(conversation || variation) || filteredSets.some(set => progressFor(set).total && set.unpracticed !== false));
  const noUnpracticed=(conversation || variation) && available && filteredSets.some(set => progressFor(set).total) && !canStart;
  const searchLabel=conversation?'場面・使い方メモを検索':`${itemLabel}を検索`;
  const compact=activeDeck==='sentence';
  const modeSwitch=`<div class="home-mode-switch" role="group" aria-label="演習モード">${modes.map(item => `<button type="button" data-home-mode="${item.id}" aria-pressed="${selectedMode === item.id}" title="${esc(item.direction)}"><strong lang="ko">${item.label}</strong><span>${esc(item.direction)}</span></button>`).join('')}</div>`;
  const setsTitle=`<h2 id="home-sets-title"${compact?' class="sr-only"':''} tabindex="-1">${esc(collectionTitle)}<span>の${itemLabel}</span></h2>`;
  const startButton=`<button type="button" class="home-button home-button-primary home-start" ${conversation ? 'title="未演習のシーンをランダムに選んで開始" ' : variation ? 'title="未演習のセットをランダムに選んで開始" ' : ''}data-start-practice${canStart ? '' : ' disabled'}>${conversation?(noUnpracticed?'未演習のシーンはありません':'レッスンを開始する'):variation?(noUnpracticed?'未演習のセットはありません':selectedScene?`${esc(selectedScene.label)}で練習する`:'練習を開始する'):extra?'extraの演習を開始する':'演習を開始する'}</button>`;
  const randomSource=hanReview?hanReviewProgress:conversation?conversationProgress:variation?variationProgress:extra?extraProgress:selectedCourse;
  const randomCount=count(allRandomCount ?? (progressFor(randomSource).total || (hanReview?selectedCourse?.count:0)));
  const randomButton=`<button type="button" class="home-button home-button-secondary home-start" data-start-all-random${available && randomCount ? '' : ' disabled'}>全部シャッフルで演習</button>`;
  const randomChoice=`<div class="home-start-choice">${randomButton}<p>${esc(collectionTitle)}の全${number(randomCount)}${activeDeck==='sentence'?'文':'枚'}・セットを混ぜて出題</p></div>`;
  const lessonStart=`<div class="home-start-choice">${startButton}<p>${conversation?'未演習のレッスンを選び、会話の順番に':'未演習のセットを選び、元の文から順番に'}</p></div>${randomChoice}`;
  const numbers=progressFor(numberProgress);
  const numberCourse=activeDeck==='sentence' && sentenceCollection==='variation' && numbers.total ? `<section class="home-number-course" aria-label="数字特訓"><div><h2>数字特訓 <span>${number(numberProgress.lessonCount)}セット・${number(numbers.total)}文</span></h2><p>時刻・金額・距離・年齢から、注文数・日付・電話番号まで。数字をハングルで答えよう。</p></div><div class="home-number-actions"><button type="button" class="home-button home-button-secondary" data-open-number-course aria-pressed="${group==='scene:numbers'}">セットを選ぶ</button><button type="button" class="home-button home-button-primary" data-start-random-numbers${available?'':' disabled'}>数字を全部シャッフル</button><button type="button" class="home-button home-button-secondary" data-list-group="scene:numbers">一覧</button><a href="./data/number-course.csv" download>教材CSV</a></div></section>`:'';
  return `<div class="study-home${compact?'':' study-home-cards'}">
    <h1 class="sr-only">ホーム</h1>
    ${compact?`<div class="home-toolbar">
      <div class="home-pickers"><details class="home-picker home-course-picker" data-home-picker><summary aria-label="教材を変更、現在 ${esc(selectedCourse?.label||activeDeck)}"><strong>${esc(selectedCourse?.label||activeDeck)}</strong></summary><div class="home-picker-options home-courses" role="group" aria-label="教材を選ぶ">${courses.map(course => courseCard(course, selectedCourse?.id||activeDeck)).join('')}</div></details>${collectionPicker}</div>
      ${modeSwitch}
    </div>`:`<div class="home-courses" role="group" aria-label="教材を選ぶ">${courses.map(course => courseCard(course, activeDeck)).join('')}</div>`}
    ${hanReview?'<section class="home-review-intro" aria-label="han復習"><div><h2>han復習</h2><p>旅行で使った文を、言い換えて覚える。セット順でも、全文章を混ぜても練習できます。</p></div><a href="./data/han-review.csv" download>教材CSV</a></section>':''}
    ${numberCourse}
    ${!(variation||conversation)||canResume?`<div class="home-start-actions">${variation||conversation?'':`<div class="home-start-choice">${startButton}<p>出題設定に合わせて演習</p></div>${randomChoice}`}${canResume ? '<button type="button" class="home-resume" data-resume-study>演習を続ける</button>' : ''}</div>`:''}
    <section class="home-sets" aria-labelledby="home-sets-title">
      ${compact?setsTitle:`<div class="home-sets-heading">${setsTitle}${modeSwitch}</div>`}
      ${scenes.length?variationSceneControls(scenes,sets.length,group):''}
      ${genres.length?conversationGenreControls(genres,sets.length,group):''}
      ${variation||conversation?`<div class="home-variation-start home-review-start">${lessonStart}</div>`:''}
      <div class="home-set-tools"><label class="home-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input id="set-search" type="search" value="${esc(query)}" aria-label="${searchLabel}" placeholder="${searchLabel}" autocomplete="off"></label>${canCreate ? '<button type="button" class="home-button home-create" data-create-set aria-haspopup="dialog"><span aria-hidden="true">＋</span>セットを作成</button>' : ''}</div>
      ${scenes.length||genres.length?'':`<div class="home-set-tabs" role="group" aria-label="${itemLabel}の種類"><button type="button" data-set-group="all" aria-pressed="${group === 'all'}">すべて</button>${shownGroups.map(value => `<button type="button" data-set-group="${esc(value)}" aria-pressed="${group === value}">${esc(value)}</button>`).join('')}</div>`}
      <div class="home-list-heading"><span class="home-set-results">${available ? `${number(filteredSets.length)} ${itemLabel}` : '読み込み中…'}</span><div class="home-legend" aria-label="評価の色">${STATUSES.map(status => `<span class="home-legend-item home-rating-${status.id}" title="${esc(status.label)}" aria-label="${esc(status.symbol)} ${esc(status.label)}"><i aria-hidden="true"></i><span aria-hidden="true">${status.symbol}</span></span>`).join('')}</div></div>
      ${!available ? '<div class="home-empty" role="status"><span class="home-loading-dot" aria-hidden="true"></span><p>学習セットを読み込み中…</p></div>' : filteredSets.length ? `<ul class="home-set-list">${filteredSets.map(set => setRow(selectedScene?{...set,group:selectedScene.label}:set, canCreate)).join('')}</ul>` : `<div class="home-empty" role="status"><p>${query || group !== 'all' ? `該当する${itemLabel}がありません` : `${itemLabel}がありません`}</p>${canCreate && group === 'カスタム' && !query ? '<button type="button" class="home-button home-button-secondary" data-create-set aria-haspopup="dialog">セットを作成</button>' : ''}</div>`}
      ${conversation ? conversationFilterControls(conversationFilters, conversationFilterOptions, conversationDetailsOpen) : ''}
    </section>
  </div>`;
}
