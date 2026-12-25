import test from 'node:test';
import assert from 'node:assert/strict';
import { renderConversationSpeaker, renderConversationPrompt, renderConversationNotes } from '../dist/assets/conversation-view.js';

const lesson = { label: '初めての通話', cards: [
  { han:'잘 들려요?', kanji:'聞こえますか？', conversation:{speaker:'A'} },
  { han:'네, 잘 들려요.', kanji:'はい、聞こえます。', conversation:{speaker:'B'} },
  { han:'반가워요.', kanji:'うれしいです。', conversation:{speaker:'A'} },
] };
test('conversation context exposes only the preceding turn, never future or current answers', () => {
  const first = renderConversationPrompt(lesson, 0);
  assert.ok(renderConversationSpeaker(lesson.cards[0]).includes('話者 A'));
  assert.equal(first, '');
  const second = renderConversationPrompt(lesson, 1);
  assert.ok(renderConversationSpeaker(lesson.cards[1]).includes('話者 B'));
  assert.ok(second.includes('잘 들려요?'));
  assert.ok(second.includes('聞こえますか？'));
  assert.ok(!second.includes('네, 잘 들려요.'));
  assert.ok(!second.includes('반가워요.'));
  assert.equal(renderConversationPrompt(lesson, 3), '');
});
test('conversation labels and optional notes are escaped and omit empty content', () => {
  assert.equal(renderConversationNotes({}), '');
  assert.equal(renderConversationNotes({conversation:{}}), '');
  const html = renderConversationNotes({conversation:{role:'返答',speechStyle:'丁寧',usageNote:'<script>bad</script>'}});
  assert.ok(html.includes('返答'));
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(!html.includes('<script>'));
});

test('independent reply patterns always show their original question without leaking another answer', () => {
  const replies = { format: 'response-patterns', cards: [
    {han:'한국에 와 본 적이 있어요?',kanji:'韓国に来たことはありますか？',conversation:{format:'response-patterns',speaker:'A',turn:1}},
    {han:'아니요, 아직 없어요.',kanji:'いいえ、まだありません。',conversation:{format:'response-patterns',speaker:'B',turn:2}},
    {han:'이번에 처음 가요.',kanji:'今回初めて行きます。',conversation:{format:'response-patterns',speaker:'B',turn:3}},
  ]};
  assert.equal(renderConversationPrompt(replies,0),'');
  assert.ok(renderConversationSpeaker(replies.cards[0]).includes('質問'));
  assert.ok(renderConversationSpeaker(replies.cards[2]).includes('返答パターン 2'));
  for (const position of [1,2]) {
    const html=renderConversationPrompt(replies,position);
    assert.ok(html.includes('元の質問'));
    assert.ok(html.includes(replies.cards[0].han));
    assert.ok(html.includes(replies.cards[0].kanji));
    assert.ok(!html.includes(replies.cards[1].han));
    assert.ok(!html.includes(replies.cards[2].han));
  }
  assert.ok(renderConversationPrompt({cards:replies.cards},2).includes('元の質問'));
  assert.equal(renderConversationPrompt(replies,3),'');
});

test('shuffled dialogue context is optional and closed, while ordered practice retains visible context',()=>{
  const shuffled=renderConversationPrompt(lesson,1,{collapsed:true});
  assert.match(shuffled,/<details class="conversation-random-context">/u);
  assert.match(shuffled,/会話の流れを見る/u);
  assert.ok(!shuffled.includes('<details class="conversation-random-context" open'));
  assert.ok(shuffled.includes(lesson.cards[0].han));
  assert.ok(!shuffled.includes(lesson.cards[1].han));
  assert.ok(!renderConversationPrompt(lesson,1).includes('<details'));
});
