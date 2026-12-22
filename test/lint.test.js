// 見た目と文言の決まり。検査そのものが、違反を見つけられることも確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { columns, lintAll, lintCss, lintHtml, lintJs, lintWords } from '../scripts/lint-design.mjs';

const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

test('いまの画面は決まりに合っている', () => {
  assert.deepEqual(lintAll(), []);
});

test('見た目の決まりを破ると見つかる', () => {
  for (const [rule, message] of [
    ['.row { color: #ff0000 }', /色は :root/],
    ['.total { color: var(--red) }', /--red の使いみち/],
    ['.key-low { background: var(--go) }', /--go の使いみち/],
    ['.row { color: var(--pen) }', /--pen の使いみち/],
    ['.row { padding: 0 13px }', /4px の倍数でない/],
    ['.key { height: 45px }', /4px の倍数でない/],
    ['.small { font-size: 14px }', /8pxの倍数/],
    ['.paper { transition: height 200ms }', /動かしてよいのは/],
    ['.paper { transition: all 200ms }', /動かしてよいのは/],
    ['.vfd { animation: blink 1s infinite }', /くり返す動き/],
    ['.roll { filter: drop-shadow(0 2px 2px rgb(0 0 0 / 0.2)) }', /固まる/],
    ['.vfd { text-shadow: 0 0 8px var(--glow) }', /飾りの効果/],
  ]) assert.match(lintCss(css + rule).join('\n'), message, rule);
  assert.match(lintCss(css.replace(/--ink-3: #[0-9a-f]+/, '--ink-3: #b0b0b0')).join('\n'), /明るさの比/);
});

test('動きと部品の決まりを破ると見つかる', () => {
  assert.match(lintJs("node.animate([{ transform: 'none', height: '20px' }], 100)")[0], /transform と opacity/);
  assert.match(lintJs('node.animate(f, { iterations: Infinity })')[0], /くり返す/);
  assert.match(lintJs('node.innerHTML = name')[0], /textContent/);
  assert.match(lintHtml('<button class="key">押す</button>')[0], /type/);
  assert.match(lintHtml('<button type="button" aria-pressed="false">音 切</button>')[0], /role="switch"/);
  assert.match(lintJs("b.setAttribute('aria-pressed', on)")[0], /type="radio"/);
  assert.match(lintJs('svg(`<g filter="url(#ink)">`)')[0], /固まる/);
  assert.match(lintHtml('<svg viewBox="0 0 1 1"></svg>')[0], /読み上げ/);
});

test('文言の決まりを破ると見つかる', () => {
  assert.equal(columns('PC部'), 2);
  assert.deepEqual(lintWords('洗ってない|ビブスが|誰かの家にある'), []);
  for (const [text, message] of [
    ['飲み会（大人数）', /全角の丸かっこ/], ['最高！', /感嘆符/], ['人が 5 人いる', /空白/], ['1限に出る。', /句点/],
    ['早稲田にある', /実在の大学/], ['好きな話題になると、|早口になる', /1行に入らない/], ['一|二|三|四|五', /4行より長い/],
  ]) assert.match(lintWords(text).join('\n'), message, text);
});
