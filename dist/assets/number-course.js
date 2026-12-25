import csv from './number-course-data.js?v=20261225-2';
import {parseVariationContent} from './variation-content.js?v=20261217';
import {sentenceCollectionCards} from './sentence-collections.js?v=20261217';

const parsed=parseVariationContent(csv);
if(parsed.warnings.length || sentenceCollectionCards(parsed.cards,'variation').length!==parsed.cards.length)throw new Error('数字特訓の教材を確認してください。');
export const numberCourseCards=parsed.cards;
