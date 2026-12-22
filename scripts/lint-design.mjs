// 見た目と文言の決まりを検査する。決まりの理由は public/style.css の先頭と README を参照。
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as data from '../data/index.js';

/** 色を使ってよい場所。色の意味が増えると、赤い判子や黄色いキーが目印にならなくなる。 */
const ROLES = {
  '--red': /^$/, // 判子の絵だけ (scripts/make-og.mjs)
  '--pen': /^(\.pen|:focus-visible|\.box:hover|\.box:has\(:focus-visible\))$/,
  '--go': /^\.key-(yes|go)$/,
};
const CONTRAST = [
  ['--ink', '--paper', 7], ['--ink-2', '--paper', 4.5], ['--ink-3', '--paper', 4.5], ['--glow', '--glass', 7],
  ['--legend', '--cap', 7], ['--legend', '--low', 7], ['--legend', '--go', 4.5], ['--red', '--paper', 3], ['--pen', '--paper', 4.5],
];
const MOVABLE = new Set(['transform', 'opacity', 'box-shadow', 'stroke-dashoffset', 'color', 'none']);
const SIZES = /^(?:margin|padding|gap|width|height|min-height|max-width|top|right|bottom|left|inset|font-size|line-height|grid-template)/;

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/** [セレクタ, 宣言の一覧] に分ける。@media の中も外と同じに扱う。 */
function rules(css) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{/g, '');
  for (const [, selector, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]);
    out.push([selector.trim().replace(/\s+/g, ' '), declarations]);
  }
  return out;
}

export function lintCss(css) {
  const bad = [];
  const parsed = rules(css);
  const root = new Map(parsed.filter(([s]) => s === ':root').flatMap(([, d]) => d));
  for (const [fore, back, least] of CONTRAST) {
    const ratio = contrast(root.get(fore) ?? '#000000', root.get(back) ?? '#000000');
    if (ratio < least) bad.push(`${fore} と ${back} の明るさの比が ${ratio.toFixed(2)} (${least} 以上にする)`);
  }
  for (const [selector, declarations] of parsed) {
    if (selector === ':root' || selector === '@font-face') continue;
    const parts = selector.split(',').map((s) => s.trim());
    const key = /key|register|proposal/.test(selector);
    const face = declarations.find(([p]) => p === 'font-family')?.[1] ?? '';
    for (const [property, value] of declarations) {
      const at = `${selector} { ${property}: ${value} }`;
      if (/#[0-9a-f]{3,8}\b/i.test(value) && !/mask/.test(property)) bad.push(`色は :root で名前を付ける: ${at}`);
      for (const [name, allowed] of Object.entries(ROLES)) {
        if (value.includes(`var(${name})`) && !parts.every((p) => allowed.test(p))) bad.push(`${name} の使いみちが決まりと違う: ${at}`);
      }
      if (SIZES.test(property)) {
        for (const [, n] of value.matchAll(/(?<![\w.-])-?([\d.]+)px/g)) {
          // キーは下の6pxが側面なので、面の高さは4の倍数から6を引いた値になる
          const ok = n % 4 === 0 || (key && (Number(n) + 6) % 4 === 0) || property === 'max-width' && n > 400;
          if (!ok && !(property === 'font-size' && face.includes('--cap-face'))) bad.push(`4px の倍数でない: ${at}`);
        }
      }
      if (property === 'font-size' && !key && !face.includes('--cap-face') && parseFloat(value) % 8) bad.push(`印字の大きさは8pxの倍数: ${at}`);
      if (/^transition(-property)?$/.test(property)) {
        for (const item of value.replace(/\([^)]*\)/g, '').split(',')) if (!MOVABLE.has(item.trim().split(/\s+/)[0])) bad.push(`動かしてよいのは transform、opacity、色、線の出かただけ: ${at}`);
      }
      if (property === 'filter' && !/^brightness/.test(value)) bad.push(`動く物に重い効果を付けない (コマごとに描き直して固まる): ${at}`);
      if (/infinite/.test(value) || property.startsWith('animation')) bad.push(`くり返す動きは使わない: ${at}`);
      if (/background-clip|text-shadow|backdrop-filter/.test(property)) bad.push(`飾りの効果は使わない: ${at}`);
      if (property === 'text-transform' || property === 'letter-spacing') bad.push(`印字の字は等間隔のまま: ${at}`);
    }
  }
  return bad;
}

const PRESSED = '押した状態を残すキーは、今の状態か押した後の状態かを読み分けられない。入と切は role="switch"、1つ選ぶ物は input type="radio" にする (aria-pressed)';

export function lintJs(js) {
  const bad = [];
  if (/aria-pressed/.test(js)) bad.push(PRESSED);
  if (/iterations:\s*Infinity|setInterval\(/.test(js)) bad.push('くり返す動きは使わない');
  if (/\.innerHTML\s*=(?!\s*html;)/.test(js)) bad.push('文字は textContent で入れる (innerHTML は、固定の SVG を作る svg() の中だけ)');
  if (/filter="url\(|<filter\b/.test(js)) bad.push('SVG のフィルターは動きのコマごとに計算されて固まるので、先に描いた絵を使う');
  if (/\b(?:alert|confirm|prompt)\(['"`]/.test(js)) bad.push('ブラウザの吹き出しを使わず、表示器に出す');
  for (const [, frame] of js.matchAll(/\{((?:[^{}]|\$\{[^}]*\})*\btransform:(?:[^{}]|\$\{[^}]*\})*)\}/g)) {
    if (/\b(?:width|height|top|left|margin|padding|filter):/.test(frame)) bad.push(`動かしてよいのは transform と opacity だけ: ${frame.trim()}`);
  }
  return bad;
}

export function lintHtml(html) {
  const bad = [];
  for (const [tag] of html.matchAll(/<button\b[^>]*>/g)) if (!/\btype="/.test(tag)) bad.push(`type の無いボタン: ${tag}`);
  for (const [tag] of html.matchAll(/<svg\b[^>]*>/g)) if (!/aria-hidden|role="img"/.test(tag)) bad.push(`読み上げの指定が無い絵: ${tag}`);
  for (const [tag] of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) if (!/noopener/.test(tag)) bad.push(`noopener が無い: ${tag}`);
  if (/<filter\b|feTurbulence/.test(html)) bad.push('SVG のフィルターは動きのコマごとに計算されて固まるので、先に描いた絵を使う');
  if (/aria-pressed/.test(html)) bad.push(PRESSED);
  if (/ style="/.test(html)) bad.push('見た目は style.css に書く');
  return bad;
}

/** 印字の幅。半角は半分に数える。 */
export const columns = (text) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) < 128 ? 0.5 : 1), 0);

const SENSITIVE = /早稲田|慶[応應]|東大|京大|明治|青学|日大|宗教|勧誘された宗|自殺|障害者|ホモ|レズ|オカマ|外人|(?<!ビ)ブス|デブ|ハゲ|レイプ|セックス|童貞|処女|薬物|未成年|一気飲み|イッキ/;

/** 画面に出すことば。wide は1行の幅の上限 (32pxの字で、360pxの画面に入る数)。 */
export function lintWords(text, { wide = 9, lines = 4 } = {}) {
  const bad = [];
  if (/[（）！]/.test(text)) bad.push('全角の丸かっこと感嘆符は使わない');
  if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(text)) bad.push('絵文字は使わない');
  if (/。$/.test(text)) bad.push('短いことばの終わりに句点を付けない');
  if (/[ぁ-んァ-ヶ一-龠ー] ?\d+ [ぁ-んァ-ヶ一-龠]/.test(text)) bad.push('数字のあとに空白を入れない');
  if (SENSITIVE.test(text)) bad.push('実在の大学や、人を傷つけることばを使わない');
  const parts = text.split('|');
  if (parts.length > lines) bad.push(`${lines}行より長い`);
  for (const part of parts) if (columns(part) > wide) bad.push(`1行に入らない: ${part}`);
  return bad.map((message) => `${text}: ${message}`);
}

export function lintAll() {
  const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  return [
    ...lintCss(read('style.css')), ...lintJs(read('app.js')), ...lintHtml(read('index.html')),
    ...data.QUESTIONS.flatMap((q) => [...lintWords(q.q), ...lintWords(q.k, { wide: 10, lines: 1 })]),
    ...data.CIRCLES.flatMap((c) => lintWords(c.memo, { wide: 18, lines: 3 })),
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bad = lintAll();
  for (const message of bad) console.error(message);
  if (bad.length) process.exit(1);
  console.log('見た目と文言の決まりに合っている');
}
