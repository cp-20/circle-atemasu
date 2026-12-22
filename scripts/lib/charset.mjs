// 画面に出る文字の一覧。書体の切り出しと、切り出し忘れの検査で使う。
import { readFileSync } from 'node:fs';
import * as data from '../../data/index.js';
import { privacyHtml } from '../../src/metadata.js';

/** コメントは画面に出ないので除く。 */
export const strip = (text) => text
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const unique = (text) => [...new Set(text)].filter((ch) => ch > ' ').sort().join('');

/** receipt: 紙と表示器の字。keycap: キーの刻印の字。 */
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
  const receipt = html.replace(/<[^>]+>/g, '') + app.replace(/[\x00-\x7f]/g, '') + read('public/share.js').replace(/[\x00-\x7f]/g, '') + read('src/metadata.js').replace(/[\x00-\x7f]/g, '') + privacyHtml
    + data.CIRCLES.map((c) => c.name + (c.memo ?? '')).join('') + data.QUESTIONS.map((q) => q.q + q.k).join('') + ascii + '¥←→↓';
  return { receipt: unique(receipt), keycap: unique(legends) };
}
