// 記録と共有で受けつける id。
import catalog from '#catalog';
import { additions, communityId } from './learned.js';

export const CIRCLE_IDS = new Set([...catalog.CIRCLES.map((c) => c.id), ...additions.keys()]);
export const QUESTION_IDS = new Set(catalog.questionIds); // いま出している質問。学習に使う
export const RECORDED_IDS = new Set([...catalog.questionIds, ...catalog.retiredIds]); // 前の版の画面から届く、引退した質問も受けつける
export const SHARE_SLUGS = [...CIRCLE_IDS, 'miss']; // 共有リンクが指せる結果
export const validId = (id) => CIRCLE_IDS.has(id) || communityId(id);
