// サークルと質問の表。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as data from '../data/index.js';
import { ORDER, RATES } from '../data/rates.js';
import { LIMITS } from '../public/engine.js';
import { fold, nameKeys } from '../public/names.js';

const { CIRCLES, QUESTIONS, NEAR, plain } = data;
const duplicates = (list) => list.filter((v, i) => list.indexOf(v) !== i);

test('サークルは100種類以上あり、どれも名前・人数の見込み・ひとことを持つ', () => {
  assert.ok(CIRCLES.length >= 100);
  assert.deepEqual(duplicates(CIRCLES.map((c) => c.id)), []);
  assert.deepEqual(duplicates(CIRCLES.map((c) => c.memo)), []);
  for (const c of CIRCLES) {
    assert.match(c.id, /^[a-z]+$/);
    assert.ok(c.prior > 0, `${c.id} の人数の見込みが無い`);
    assert.ok(c.memo, `${c.id} のひとことが無い`);
    assert.ok([...c.name].length <= 11, `${c.name} は宛名に長すぎる`);
  }
  const keys = CIRCLES.flatMap((c) => nameKeys(c).map((k) => [k, c.id]));
  const owner = new Map();
  for (const [k, id] of keys) {
    assert.ok(!owner.has(k) || owner.get(k) === id, `「${k}」が ${owner.get(k)} と ${id} の両方にある`);
    owner.set(k, id);
  }
});

test('近いサークルの表は、収録したサークルだけを指し、同じ名前を2度書かない', () => {
  const ids = new Set(CIRCLES.map((c) => c.id));
  const known = new Set(CIRCLES.flatMap(nameKeys));
  const names = NEAR.flatMap(([words]) => words.split(' ').map(fold));
  assert.deepEqual(duplicates(names), []);
  assert.deepEqual(names.filter((n) => known.has(n)), [], '収録済みの名前が近いサークルの表にもある');
  for (const [words, near] of NEAR) for (const id of near.split(' ')) assert.ok(ids.has(id), `${words} → ${id}`);
});

test('質問と品名は重ならず、設定は実在する質問を指す', () => {
  assert.deepEqual(duplicates(QUESTIONS.map((q) => q.id)), []);
  assert.deepEqual(duplicates(QUESTIONS.map((q) => plain(q.q))), []);
  assert.deepEqual(duplicates(QUESTIONS.map((q) => q.k)), []);
  const ids = new Set(QUESTIONS.map((q) => q.id));
  const groups = new Map();
  for (const q of QUESTIONS) {
    assert.ok(q.implies === null || (ids.has(q.implies) && q.implies !== q.id), `${q.id} → ${q.implies}`);
    if (q.x) groups.set(q.x, (groups.get(q.x) ?? 0) + 1);
  }
  for (const [name, n] of groups) assert.ok(n >= 2, `「${name}」の組に質問が1つしか無い`);
});

test('1問目に出す看板の偏見がそろっていて、答えの見えやすい質問ではない', () => {
  const hooks = QUESTIONS.filter((q) => q.hook);
  assert.ok(hooks.length >= 20);
  assert.ok(new Set(hooks.map((q) => q.topic)).size >= 6);
  for (const id of ['nomikai', 'danshi9']) assert.ok(hooks.some((q) => q.id === id), `依頼で例に挙がった偏見 ${id} が無い`);
  for (const q of hooks) assert.ok(!q.direct, q.id);
});

test('割合の表は、すべてのサークルと質問の組を持つ', () => {
  assert.deepEqual(ORDER.split(' '), QUESTIONS.map((q) => q.id));
  assert.deepEqual(Object.keys(RATES), CIRCLES.map((c) => c.id));
  for (const [id, row] of Object.entries(RATES)) assert.equal(row.length, QUESTIONS.length, id);
  for (const q of QUESTIONS) for (const v of q.p) assert.ok(v >= 0.02 && v <= 0.98);
});

test('どのサークルにも、本人の多くが「はい」で、ほかでは珍しい質問がある', () => {
  // イベントサークルや旅行サークルのように、ほかと重なるところの多いサークルは、組み合わせで見分ける
  const weak = CIRCLES.filter((_, c) => QUESTIONS.filter((q) => q.p[c] >= 0.6 && q.p.filter((v) => v >= 0.4).length <= 20).length < 5);
  assert.deepEqual(weak.map((c) => c.id), []);
});

test('質問の並びは、公開後に変えない (共有リンクの符号が並びの番号を使う)', () => {
  const file = new URL('fixtures/question-order.txt', import.meta.url);
  const now = QUESTIONS.map((q) => q.id);
  // 末尾に足したときだけ、UPDATE_ORDER=1 で書き直す
  if (process.env.UPDATE_ORDER || !existsSync(file)) writeFileSync(file, now.join('\n') + '\n');
  const fixed = readFileSync(file, 'utf8').trim().split('\n');
  assert.deepEqual(now.slice(0, fixed.length), fixed);
  assert.ok(QUESTIONS.length < 4095, '共有の符号に入る質問の数を超えた');
  assert.ok(LIMITS.maxQ + LIMITS.extraQ < 32, '共有の符号に入る点数を超えた');
});
