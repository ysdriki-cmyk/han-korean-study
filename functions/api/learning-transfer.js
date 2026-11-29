import { handleLearningTransfer } from '../_lib/learning-transfer.js';

export function onRequest(context) {
  return handleLearningTransfer(context);
}
