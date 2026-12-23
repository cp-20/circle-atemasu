// サークルと質問の表。画面・推論・Worker・テストが同じものを読む。
import { CIRCLES as LIST } from './circles.js';
import { ROWS } from './questions.js';
import { LETTERS, LEVELS } from './levels.js';
import { ORDER, RATES } from './rates.js';
import { MEMOS } from './memos.js';

export { NEAR } from './near.js';

export const DATA_VERSION = '2026-12-23.4';

/** 収録していないサークルとして受けとる字数。入力欄・ブラウザ・Worker で共通。 */
export const OTHER_MAX = 16;

export const CIRCLES = LIST.map((c) => ({ ...c, memo: MEMOS[c.id] }));

const levelOf = [];
LEVELS.forEach((rate, i) => { levelOf[LETTERS.charCodeAt(i)] = rate; });
if (ORDER !== LIST.map((c) => c.id).join(' ')) throw new Error('割合の表とサークルの並びが違う');

export const QUESTIONS = ROWS.map(([no, id, q, k, topic, edge, opt = {}]) => {
  const row = RATES[id];
  if (row?.length !== LIST.length) throw new Error(`${id}: 割合の表に無い質問か、サークルの数が合わない`);
  const p = new Float64Array(row.length);
  for (let c = 0; c < p.length; c++) p[c] = levelOf[row.charCodeAt(c)]; // 読めない字は NaN になり、テストで落ちる
  return {
    no, // 共有リンクの符号に使う番号
    id, q, k, topic,
    edge, // 毒の強さ (0〜9)。強い物を優先して出す
    p,
    x: opt.x ?? null, // 同じ名前の質問は、1回の遊びに1つだけ
    implies: opt.implies ?? null, // この経験があれば必ず「はい」と答えられる、より広い質問の id
    hook: opt.hook ?? false, // 1問目に出す、大学サークルの看板の偏見
    direct: opt.direct ?? false, // 答えが見えやすい質問。はじめの3問には出さない
  };
});

/** 質問文から改行位置の印を外した文字列。 */
export const plain = (q) => q.replaceAll('|', '');
