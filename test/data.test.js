// サークルと質問の表。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as data from '../data/index.js';
import { LETTERS, LEVELS } from '../data/levels.js';
import { ORDER, RATES } from '../data/rates.js';
import { RETIRED } from '../data/retired.js';
import { LIMITS } from '../public/engine.js';
import { MAX_NUMBER } from '../public/share.js';
import { fold, nameKeys } from '../public/names.js';

const { CIRCLES, QUESTIONS, NEAR, plain } = data;
const duplicates = (list) => list.filter((v, i) => list.indexOf(v) !== i);

test('サークルは300種類以上あり、どれも名前・人数の見込み・ひとことを持つ', () => {
  assert.ok(CIRCLES.length >= 300);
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
  assert.equal(LEVELS.length, LETTERS.length);
  assert.deepEqual(LEVELS.toSorted((a, b) => a - b), LEVELS);
  assert.deepEqual(ORDER.split(' '), CIRCLES.map((c) => c.id));
  assert.deepEqual(Object.keys(RATES), QUESTIONS.map((q) => q.id));
  for (const q of QUESTIONS) {
    assert.equal(q.p.length, CIRCLES.length, q.id);
    assert.ok(q.p.every((v) => v >= 0.02 && v <= 0.98), `${q.id} に読めない字がある`);
  }
});

test('どのサークルにも、本人の多くが「はい」で、ほかでは珍しい質問がある', () => {
  // イベントサークルや旅行サークルのように、ほかと重なるところの多いサークルは、組み合わせで見分ける
  const rare = CIRCLES.length * 0.06; // 全体の6%までのサークルにしか当てはまらない質問を「珍しい」とみなす
  const weak = CIRCLES.filter((_, c) => QUESTIONS.filter((q) => q.p[c] >= 0.6 && q.p.filter((v) => v >= 0.4).length <= rare).length < 4);
  assert.deepEqual(weak.map((c) => c.id), []);
});

test('質問は偏見に振りきっていて、行儀のよい質問は少ない', () => {
  assert.ok(QUESTIONS.every((q) => q.edge >= 0 && q.edge <= 9));
  assert.ok(QUESTIONS.reduce((sum, q) => sum + q.edge, 0) / QUESTIONS.length >= 5.3);
  assert.deepEqual(QUESTIONS.filter((q) => q.edge < 3).map((q) => q.id), []);
});

test('質問の番号は、公開後に変えず、引退した質問の番号も使い回さない (共有リンクの符号が使う)', () => {
  const file = new URL('fixtures/question-order.txt', import.meta.url);
  const now = [];
  for (const [no, id] of [...QUESTIONS.map((q) => [q.no, q.id]), ...RETIRED]) {
    assert.ok(!(no in now), `${no}番が ${now[no]} と ${id} の両方にある`);
    now[no] = id;
  }
  assert.deepEqual(duplicates(now), []);
  assert.ok(now.every(Boolean) && Object.keys(now).length === now.length, '番号に抜けがある');
  // 質問を足したときだけ、UPDATE_ORDER=1 で書き直す
  if (process.env.UPDATE_ORDER || !existsSync(file)) writeFileSync(file, now.join('\n') + '\n');
  const fixed = readFileSync(file, 'utf8').trim().split('\n');
  assert.deepEqual(now.slice(0, fixed.length), fixed);
  assert.equal(fixed.length, now.length, 'UPDATE_ORDER=1 node --test test/data.test.js で、足した質問の番号を固定する');
  assert.ok(now.length <= MAX_NUMBER, '共有の符号に入る質問の数を超えた');
  assert.ok(LIMITS.maxQ + LIMITS.extraQ < 32, '共有の符号に入る点数を超えた');
});
