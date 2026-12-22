// 共有リンクの符号と、Xの下書き。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../data/index.js';
import { LIMITS, mulberry32 } from '../public/engine.js';
import { communityFromToken, itemName, ITEMS, packShare, postText, postWeight, slugCode, TOKEN, unpackShare, yen } from '../public/share.js';
import catalog from '../src/catalog.js';
import { SHARE_SLUGS } from '../src/ids.js';

const Q = catalog.items.length;
const rng = mulberry32(7);
const int = (n) => Math.floor(rng() * n);
const items = (n = ITEMS) => Array.from({ length: n }, () => ({ q: int(Q), a: int(2), yen: int(120) * 10 }));

test('どの結果も、符号にして元に戻せる', () => {
  assert.equal(new Set(SHARE_SLUGS.map(slugCode)).size, SHARE_SLUGS.length, 'サークルの番号が重なっている。id を変える');
  for (const slug of SHARE_SLUGS) {
    for (const count of [LIMITS.minQ, 13, LIMITS.maxQ + LIMITS.extraQ]) {
      const result = { hit: slug === 'miss' ? 0 : 1 + int(2), slug, count, total: int(900) * 10, items: items(int(ITEMS + 1)) };
      const token = packShare(result);
      assert.match(token, TOKEN);
      assert.deepEqual(unpackShare(token, SHARE_SLUGS, Q), result);
    }
  }
});

test('投稿から入荷したサークルは、番号を付けて運ぶ', () => {
  const result = { hit: 1, slug: 'u42', count: 9, total: 1200, items: items() };
  const token = packShare(result);
  assert.match(token, /^u42-/);
  assert.equal(communityFromToken(token), 'u42');
  assert.deepEqual(unpackShare(token, ['u42'], Q), result);
  assert.equal(unpackShare(token.replace('u42', 'u43'), ['u43'], Q), null, '番号だけを書きかえても読めない');
});

test('質問が1つちがうだけで別の符号になり、書きかえた符号は読まない', () => {
  const result = { hit: 1, slug: 'tennis', count: 12, total: 2000, items: [{ q: 5, a: 1, yen: 400 }, { q: 9, a: 0, yen: 300 }, { q: 30, a: 1, yen: 200 }] };
  const token = packShare(result);
  const near = packShare({ ...result, count: 13 });
  assert.ok([...token].filter((ch, i) => ch === near[i]).length <= 4);
  let read = 0;
  for (let i = 0; i < token.length; i++) {
    for (const ch of 'aZ9q') if (ch !== token[i] && unpackShare(token.slice(0, i) + ch + token.slice(i + 1), SHARE_SLUGS, Q)) read++;
  }
  for (let i = 0; i < 5000; i++) if (unpackShare(Array.from({ length: 20 + int(2) }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456789'[int(46)]).join(''), SHARE_SLUGS, Q)) read++;
  assert.equal(read, 0);
});

test('質問が4,095問までだった版で配った20字のリンクは、引退した質問が入っていても同じ品名で読める', () => {
  assert.ok(packShare({ hit: 1, slug: 'tennis', count: 14, total: 2340, items: items() }).length === 21);
  const old = unpackShare('mDgwKzIkh4HsRAtXKXSG', SHARE_SLUGS, Q);
  assert.deepEqual(old.items.map(({ q, a, yen }) => [catalog.items[q], a, yen]), [['飲み会', 1, 480], ['賞金', 0, 380], ['食材の避難', 1, 280]]);
});

test('質問の数より大きい番号は読まない', () => {
  const token = packShare({ hit: 1, slug: 'tennis', count: 12, total: 100, items: [{ q: Q - 1, a: 1, yen: 100 }] });
  assert.ok(unpackShare(token, SHARE_SLUGS, Q));
  assert.equal(unpackShare(token, SHARE_SLUGS, Q - 1), null);
});

test('Xの下書きは、いちばん長い名前でもリンクを足して280に収まる', () => {
  const longest = (list) => list.toSorted((a, b) => [...b].length - [...a].length);
  const names = longest([...data.CIRCLES.map((c) => c.name), 'あ'.repeat(data.OTHER_MAX)]);
  const lines = longest(data.QUESTIONS.map((q) => itemName(q.k, 0))).slice(0, 3).map((name) => ({ name, yen: -1230 }));
  const hit = postText({ hit: 1, circle: names[0], count: 20, total: 2480, lines });
  const miss = postText({ hit: 0, count: 23, guesses: names.slice(0, 2), answer: names[0] });
  for (const text of [hit, miss]) assert.ok(postWeight(text) + 1 + 23 <= 280, `${postWeight(text)}\n${text}`);
  assert.match(hit, /合計 ¥2,480/);
  assert.match(postText({ hit: 0, count: 9, guesses: ['A', 'B'] }), /正解は教えていません/);
});

test('値段と品名の書き方', () => {
  assert.deepEqual([yen(1230), yen(-90), yen(0), yen(null)], ['¥1,230', '-¥90', '¥0', '時価']);
  assert.equal(itemName('飲み会', 0), '飲み会 抜き');
  assert.equal(itemName('飲み会', 1), '飲み会');
});
