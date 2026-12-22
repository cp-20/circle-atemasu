// 共有に使うレシートの画像。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import * as data from '../data/index.js';
import catalog from '../src/catalog.js';
import { AREA, composeCard, measure } from '../src/card.js';
import { CARD, COVER } from '../src/metadata.js';
import { itemName, yen } from '../public/share.js';
import { makeEnv } from '../scripts/lib/app.mjs';

const { ASSETS } = makeEnv();
const origin = 'https://circle.example';
const bytes = inflateSync(readFileSync(new URL('../public/og/glyphs.bin', import.meta.url)));
const table = new Map();
for (let i = 0, at = 2; i < bytes.readUInt16BE(0); i++, at += 35) table.set(bytes.readUInt16BE(at), at + 2);
const width = (text) => measure(table, bytes, text);

/** PNG を読み、[幅, 高さ, 画素の色番号] を返す。フィルターは使っていない前提。 */
function decode(png) {
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const parts = {};
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    parts[png.toString('latin1', at + 4, at + 8)] = png.subarray(at + 8, at + 8 + size);
    at += size + 12;
  }
  return { w: parts.IHDR.readUInt32BE(0), h: parts.IHDR.readUInt32BE(4), colors: parts.PLTE.length / 3, raw: inflateSync(parts.IDAT) };
}
const items = [{ q: 0, a: 1, yen: 480 }, { q: 1, a: 0, yen: 350 }, { q: 2, a: 1, yen: 210 }];

test('当たりと外れの画像を、決めた大きさと重さで作る', async () => {
  for (const [name, result] of [
    ['当たり', { hit: 1, circle: data.CIRCLES[0], count: 14, total: 2340, items }],
    ['いちばん長い名前', { hit: 2, circle: { name: 'プログラミングコンテストサークル' }, count: 30, total: 9990, items }],
    ['品目なし', { hit: 1, circle: data.CIRCLES[1], count: 6, total: 0, items: [] }],
    ['外れ', { hit: 0, circle: null, count: 30, total: 0, items: [] }],
  ]) {
    const png = await composeCard(ASSETS, origin, result, catalog.items);
    const { w, h, colors, raw } = decode(Buffer.from(png));
    assert.deepEqual([w, h], [CARD.width, CARD.height], name);
    assert.equal(raw.length, (w + 1) * h);
    assert.ok(raw.every((v) => v < colors), '色の表に無い番号がある');
    assert.ok(png.length < 120_000, `${name}: ${png.length}バイト`);
  }
});

test('続けて作っても、前の客の印字が残らない', async () => {
  const one = { hit: 1, circle: data.CIRCLES[0], count: 14, total: 2340, items };
  const first = Buffer.from(await composeCard(ASSETS, origin, one, catalog.items));
  await composeCard(ASSETS, origin, { ...one, circle: data.CIRCLES[5], total: 990 }, catalog.items);
  assert.ok(first.equals(Buffer.from(await composeCard(ASSETS, origin, one, catalog.items))));
});

test('どのサークルの名前も品名も、字が欠けず、値段に重ならない', () => {
  const missing = new Set();
  const check = (text) => { for (const ch of text) if (!table.has(ch.codePointAt(0))) missing.add(ch); };
  const room = AREA.right - AREA.left;
  for (const { name } of data.CIRCLES) {
    check(name);
    const scale = Math.max(3, Math.min(7, Math.floor((room - 64) / width(name))));
    assert.ok(width(name) * scale + 64 <= room, `${name} が「様」に重なる`);
    assert.ok(scale >= 5, `${name} が小さすぎる`);
  }
  for (const k of catalog.items) for (const a of [0, 1]) {
    check(itemName(k, a));
    assert.ok((width(itemName(k, a)) + width(yen(1270)) + 16) * 3 <= room, itemName(k, a));
  }
  assert.deepEqual([...missing], [], 'node scripts/subset-fonts.mjs で切り出し直す');
});

test('表紙の共有画像に並べる品名は、いま出している看板の質問にある', () => {
  const hooks = data.QUESTIONS.filter((q) => q.hook).map((q) => q.k);
  assert.deepEqual(COVER.rows.map(([name]) => name).filter((name) => !hooks.includes(name)), []);
});
