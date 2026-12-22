// 割合の表を直す道具。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addLike, format, parse, setRates } from '../scripts/table.mjs';
import { LETTERS, LEVELS } from '../data/levels.js';

const text = readFileSync(new URL('../data/rates.js', import.meta.url), 'utf8');

test('読んで書くと、元の表に戻る', () => assert.equal(format(parse(text)), text));

test('指した所だけを直す', () => {
  const [before, table] = [parse(text), parse(text)];
  const at = table.order.indexOf('tennis');
  setRates(table, 'nomikai', ['tennis=62']); // いちばん近い段階の60%になる
  for (const [id, row] of table.rates) {
    const old = before.rates.get(id);
    assert.equal(row, id === 'nomikai' ? old.slice(0, at) + LETTERS[LEVELS.indexOf(0.6)] + old.slice(at + 1) : old);
  }
});

test('質問とサークルを足す', () => {
  const table = addLike(setRates(parse(text), 'newquestion', ['tennis=98', 'rest=2']), 'newcircle', 'tennis');
  const at = table.order.indexOf('tennis');
  assert.equal(table.order[at + 1], 'newcircle');
  assert.equal([...table.rates.keys()].at(-1), 'newquestion');
  assert.equal(table.rates.get('newquestion')[at], LETTERS.at(-1));
  assert.equal(table.rates.get('newquestion')[table.order.indexOf('chess')], '0');
  for (const row of table.rates.values()) {
    assert.equal(row.length, table.order.length);
    assert.equal(row[at + 1], row[at]);
  }
});

test('表を壊す書き方は断る', () => {
  for (const [question, pairs] of [['newquestion', ['tennis=50']], ['nomikai', ['nobody=50']], ['nomikai', ['tennis=101']], ['nomikai', ['tennis=']], ['nomikai', ['tennis']]]) {
    assert.throws(() => setRates(parse(text), question, pairs), Error);
  }
  assert.throws(() => addLike(parse(text), 'tennis', 'event'), Error);
  assert.throws(() => addLike(parse(text), 'newcircle', 'nobody'), Error);
});
