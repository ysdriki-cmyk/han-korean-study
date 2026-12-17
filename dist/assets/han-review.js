import csv from './han-review-data.js?v=20261217';
import { parseVariationContent } from './variation-content.js?v=20261217';
import { sentenceCollectionCards } from './sentence-collections.js?v=20261217';

// A bundled course remains available independently of the two published sheets.
export const hanReviewCards = parseVariationContent(csv).cards;
if (sentenceCollectionCards(hanReviewCards,'han-review').length !== hanReviewCards.length) {
  throw new Error('han復習の教材の所属を確認してください。');
}
