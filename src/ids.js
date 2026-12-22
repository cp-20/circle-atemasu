// 記録と共有で受けつける id。
import catalog from '#catalog';
import { additions, communityId } from './learned.js';

export const CIRCLE_IDS = new Set([...catalog.CIRCLES.map((c) => c.id), ...additions.keys()]);
export const QUESTION_IDS = new Set(catalog.questionIds);
export const SHARE_SLUGS = [...CIRCLE_IDS, 'miss']; // 共有リンクが指せる結果
export const validId = (id) => CIRCLE_IDS.has(id) || communityId(id);
