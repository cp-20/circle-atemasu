// 割合の表を直す道具。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addLike, format, parse, setRates } from '../scripts/table.mjs';
import { SCALE } from '../data/index.js';

const text = readFileSync(new URL('../data/rates.js', import.meta.url), 'utf8');

test('読んで書くと、元の表に戻る', () => assert.equal(format(parse(text)), text));

test('指した所だけを直す', () => {
  const [before, table] = [parse(text), parse(text)];
  const at = table.order.indexOf('nomikai');
  setRates(table, 'nomikai', ['tennis=62']);
  for (const [id, row] of table.rates) {
    const old = before.rates.get(id);
    assert.equal(row, id === 'tennis' ? old.slice(0, at) + SCALE[30] + old.slice(at + 1) : old);
  }
});

test('質問とサークルを足す', () => {
  const table = addLike(setRates(parse(text), 'newquestion', ['tennis=98', 'rest=2']), 'newcircle', 'tennis');
  assert.equal(table.order.at(-1), 'newquestion');
  assert.equal(table.rates.get('tennis').at(-1), SCALE.at(-1));
  assert.equal(table.rates.get('chess')?.at(-1) ?? '0', '0');
  assert.equal(table.rates.get('newcircle'), table.rates.get('tennis'));
  assert.ok([...table.rates.values()].every((row) => row.length === table.order.length));
});

test('表を壊す書き方は断る', () => {
  for (const [question, pairs] of [['newquestion', ['tennis=50']], ['nomikai', ['nobody=50']], ['nomikai', ['tennis=101']], ['nomikai', ['tennis=']], ['nomikai', ['tennis']]]) {
    assert.throws(() => setRates(parse(text), question, pairs), Error);
  }
  assert.throws(() => addLike(parse(text), 'tennis', 'event'), Error);
  assert.throws(() => addLike(parse(text), 'newcircle', 'nobody'), Error);
});
