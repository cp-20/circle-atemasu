// 画面に出る文字の一覧。書体の切り出しと、切り出し忘れの検査で使う。
import { readFileSync } from 'node:fs';
import * as data from '../../data/index.js';
import { RETIRED } from '../../data/retired.js';
import { privacyHtml } from '../../src/metadata.js';

/** コメントは画面に出ないので除く。 */
export const strip = (text) => text
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const unique = (text) => [...new Set(text)].filter((ch) => ch > ' ').sort().join('');

/** receipt: はじめの画面から要る、紙と表示器の字。more: 質問や品名が出てから要る残りの字。keycap: キーの刻印の字。 */
export function usedChars(root = '.') {
  const read = (path) => strip(readFileSync(`${root}/${path}`, 'utf8'));
  const html = read('public/index.html');
  const app = read('public/app.js');
  const legends = [...html.matchAll(/<(?:button|a) class="key[^"]*"[^>]*>([\s\S]*?)<\/(?:button|a)>/g)].map((m) => m[1].replace(/<[^>]+>/g, '')).join('')
    + [...html.matchAll(/<label class="proposal"[^>]*>([\s\S]*?)<\/label>/g)].map((m) => m[1].replace(/<[^>]+>/g, '')).join('')
    // 刻印を差しかえるところは、行の終わりに印を付けてある
    + readFileSync(`${root}/public/app.js`, 'utf8').split('\n').filter((line) => /\/\/ 刻印$/.test(line)).map((line) => strip(line).replace(/[\x00-\x7f]/g, '')).join('')
    + '自分も会計するX';
  const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  const receipt = unique(html.replace(/<[^>]+>/g, '') + app.replace(/[\x00-\x7f]/g, '') + read('public/share.js').replace(/[\x00-\x7f]/g, '') + read('src/metadata.js').replace(/[\x00-\x7f]/g, '') + privacyHtml
    + data.QUESTIONS.filter((q) => q.hook).map((q) => q.q + q.k).join('') + ascii + '¥←→↓');
  const more = unique(data.CIRCLES.map((c) => c.name + c.memo).join('') + data.QUESTIONS.map((q) => q.q + q.k).join('')
    + RETIRED.map(([, , k]) => k).join('')); // 引退した品名は、前に配った共有リンクで出る
  return { receipt, more: [...more].filter((ch) => !receipt.includes(ch)).join(''), keycap: unique(legends) };
}
