import { speechButton } from './speech-view.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function renderConversationSpeaker(card) {
  if (card?.conversation?.format === 'response-patterns') {
    const turn = Number(card.conversation.turn);
    const label = turn === 1 ? '質問' : Number.isSafeInteger(turn) && turn > 1 ? `返答パターン ${turn - 1}` : '返答パターン';
    return `<span class="conversation-speaker">${label}</span>`;
  }
  return `<span class="conversation-speaker">話者 ${esc(card?.conversation?.speaker || '—')}</span>`;
}

/** Replies share the opening question; ordinary dialogues keep the preceding turn. */
export function renderConversationPrompt(lesson, position, {collapsed=false} = {}) {
  const card = lesson?.cards?.[position];
  if (!card) return '';
  const responses = lesson.format === 'response-patterns' || lesson.cards[0]?.conversation?.format === 'response-patterns';
  const previous = position > 0 ? responses ? lesson.cards[0] : lesson.cards[position - 1] : null;
  const context = previous ? `<aside class="conversation-context" aria-label="${responses ? '元の質問' : '直前の発話'}"><span class="conversation-context-speaker">${responses ? '元の質問' : `話者 ${esc(previous.conversation?.speaker || '—')}`}</span><div><p lang="ko">${esc(previous.han)}${speechButton(previous.han)}</p><p lang="ja">${esc(previous.kanji)}</p></div></aside>` : '';
  return collapsed && context ? `<details class="conversation-random-context"><summary>${responses?'元の質問を見る':'会話の流れを見る'}</summary>${context}</details>` : context;
}

export function renderConversationNotes(card) {
  const meta = card?.conversation;
  if (!meta) return '';
  const labels = [meta.role, meta.speechStyle].filter(Boolean);
  if (!labels.length && !meta.usageNote) return '';
  return `<div class="conversation-notes">${labels.length ? `<div>${labels.map(label => `<span>${esc(label)}</span>`).join('')}</div>` : ''}${meta.usageNote ? `<p>${esc(meta.usageNote)}</p>` : ''}</div>`;
}
