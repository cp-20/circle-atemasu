// サークルと質問の表。画面・推論・Worker・テストが同じものを読む。
import { CIRCLES as LIST } from './circles.js';
import { ROWS } from './questions.js';
import { ORDER, RATES } from './rates.js';
import { MEMOS } from './memos.js';

export { NEAR } from './near.js';

export const DATA_VERSION = '2026-12-23.2';

/** 収録していないサークルとして受けとる字数。入力欄・ブラウザ・Worker で共通。 */
export const OTHER_MAX = 16;

export const CIRCLES = LIST.map((c) => ({ ...c, memo: MEMOS[c.id] }));

// 割合は1字に1つ。0-9A-Za-z の並びで、0 が2%、1つ進むごとに2%増える。
export const SCALE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklm';
const rateOf = [];
[...SCALE].forEach((s, i) => { rateOf[s.charCodeAt(0)] = (2 + i * 2) / 100; });
const column = new Map(ORDER.split(' ').map((id, i) => [id, i]));

export const QUESTIONS = ROWS.map(([id, q, k, topic, opt = {}]) => {
  const at = column.get(id);
  if (at === undefined) throw new Error(`${id}: 割合の表に無い質問`);
  return {
    id, q, k, topic,
    p: CIRCLES.map((c) => {
      const rate = rateOf[RATES[c.id]?.charCodeAt(at)];
      if (rate === undefined) throw new Error(`${id}: ${c.id} の割合が無い`);
      return rate;
    }),
    w: opt.w ?? 1,
    x: opt.x ?? null, // 同じ名前の質問は、1回の遊びに1つだけ
    implies: opt.implies ?? null, // この経験があれば必ず「はい」と答えられる、より広い質問の id
    hook: opt.hook ?? false, // 1問目に出す、大学サークルの看板の偏見
    direct: opt.direct ?? false, // 答えが見えやすい質問。はじめの3問には出さない
  };
});

/** 質問文から改行位置の印を外した文字列。 */
export const plain = (q) => q.replaceAll('|', '');
