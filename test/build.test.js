// 配信する一式、書体、転送量。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { usedChars } from '../scripts/lib/charset.mjs';
import { writeSite } from '../scripts/lib/assets.mjs';
import { ORIGIN, POLICY } from '../src/metadata.js';

const out = mkdtempSync(join(tmpdir(), 'circle-build-'));
const html = writeSite(out);
test.after(() => rmSync(out, { recursive: true, force: true }));
const read = (name) => readFileSync(join(out, name));

test('画面が使うファイルは、すべて配信する一式に入っている', () => {
  const paths = [...html.matchAll(/(?:href|src)="(\/[^"?#]+)/g)].map((m) => m[1]).concat([...read('style.css').toString().matchAll(/url\("?(\/[^"?)]+)/g)].map((m) => m[1]));
  for (const path of ['/og/hit.bin', '/og/miss.bin', '/og/glyphs.bin', '/og/default.png', '/activities.json', '/robots.txt', '/sitemap.xml', '/_headers', '/fonts/DotGothic16-OFL.txt', '/fonts/MPLUSRounded1c-OFL.txt', ...paths]) {
    if (path === '/') continue;
    assert.ok(existsSync(join(out, path)), `${path} が無い`);
  }
});

test('中身の変わるファイルには版数を付け、置きかえの印を残さない', () => {
  assert.match(html, /src="\/app\.js\?v=[0-9a-f]{12}"/);
  assert.match(html, /href="\/style\.css\?v=[0-9a-f]{12}"/);
  assert.equal(html.match(/rel="preload"/g).length, 2);
  assert.doesNotMatch(html, /<!--privacy-->/);
  assert.match(read('_headers').toString(), /immutable/);
  assert.match(read('sitemap.xml').toString(), new RegExp(ORIGIN));
});

test('CSP に反する書き方が画面に無い', () => {
  assert.doesNotMatch(POLICY, /unsafe/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/);
  assert.doesNotMatch(html, /\son[a-z]+=| style=/);
  assert.doesNotMatch(html + read('style.css'), /https?:\/\/(?!circle\.cp20\.dev|schema\.org|www\.w3\.org|policies\.google\.com|tools\.google\.com)/, 'ほかのサイトから読みこまない');
});

test('はじめの表示に要る転送量は120KBに収まり、質問の表は別に読む', () => {
  const size = ['index.html', 'style.css', 'app.js'].reduce((sum, name) => sum + brotliCompressSync(read(name)).length, 0)
    + ['fonts/receipt.woff2', 'fonts/keycap.woff2'].reduce((sum, name) => sum + read(name).length, 0);
  assert.ok(size < 120_000, `${size}バイト`);
  const [, table] = html.match(/<link rel="modulepreload" href="\/(data-[0-9A-Z]{8}\.js)">/);
  assert.match(read('app.js').toString(), new RegExp(`import\\("\\./${table}"\\)`), '先に読む表と、画面が使う表がちがう');
  assert.ok(brotliCompressSync(read(table)).length < 400_000);
});

test('画面に出る字が、すべて書体に入っている', () => {
  const have = JSON.parse(readFileSync(new URL('../public/fonts/charset.json', import.meta.url), 'utf8'));
  const need = usedChars(new URL('..', import.meta.url).pathname);
  for (const face of ['receipt', 'more', 'keycap']) {
    const missing = [...need[face]].filter((ch) => !have[face].includes(ch));
    assert.deepEqual(missing, [], `${face}: node scripts/subset-fonts.mjs で切り出し直す`);
  }
});
