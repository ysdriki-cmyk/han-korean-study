import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDeck } from '../dist/assets/decks.js';
import { enrichConversationCards, buildConversationLessons } from '../dist/assets/conversations.js';
import { buildStudySets, cardsForStudySet } from '../dist/assets/study-sets.js';
import { conversationGenre, conversationGenreOptions } from '../dist/assets/conversation-genres.js';
import { filterConversationLessons } from '../dist/assets/conversation-filters.js';

test('travel preparation and conversations at a destination have distinct genres', () => {
  assert.equal(conversationGenre({sourceId:'06-02',category:'日本・韓国の文化'}),'旅行の準備・おすすめを聞く');
  assert.equal(conversationGenre({sourceId:'06-07',category:'日本・韓国の文化'}),'旅先で使う');
  assert.equal(conversationGenre({sourceId:'conv_answers_20261203_20',category:'日本・韓国の文化'}),'旅行の準備・おすすめを聞く');
  assert.equal(conversationGenre({sourceId:'06-02',category:'ホテル・宿泊'}),'ホテル・宿泊');
  assert.equal(conversationGenre({sourceId:'unknown'}),'その他の会話');
  assert.equal(conversationGenre({sourceId:'different-id',category:'日本・韓国の文化',label:'初めての韓国旅行'}),'文化・習慣');
});

test('genre list and random selection select the same complete lessons without changing IDs', () => {
  const cards=enrichConversationCards(parseDeck('sentence',readFileSync(new URL('../dist/data/startup/sentence.csv',import.meta.url),'utf8')).cards);
  const lessons=buildConversationLessons(cards),sets=buildStudySets('sentence',cards,[],{collection:'conversation'});
  const options=conversationGenreOptions(sets);
  assert.equal(options.reduce((sum,option)=>sum+option.count,0),158);
  assert.equal(new Set(sets.map(set=>set.id)).size,158);
  for(const option of options){
    const visible=sets.filter(set=>set.group===option.id);
    const eligible=filterConversationLessons(lessons,{group:option.id});
    assert.deepEqual(eligible.map(lesson=>lesson.id),visible.map(set=>set.id));
    for(const set of visible)assert.equal(cardsForStudySet(cards,set).length,7);
  }
});
