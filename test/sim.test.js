// 的中率の下限。質問や定数を直したときに、当たらなくなっていないかを見る。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../data/index.js';
import { buildModel, mulberry32 } from '../public/engine.js';
import { driftedWorld, evaluate, people, play, summarize } from '../scripts/lib/sim.mjs';
import { emptyTally } from '../src/tally.js';

const { CIRCLES, QUESTIONS } = data;

test('割合の表を見せずに答えさせた人を、1回目で88%、2回のうちに94%以上当てる', () => {
  assert.equal(people().length, 136);
  const r = evaluate({ times: 1 });
  assert.ok(r.hit1 >= 0.88, `1回目 ${r.hit1}`);
  assert.ok(r.hit >= 0.94, `2回目まで ${r.hit}`);
  assert.ok(r.questions <= 18.5, `平均${r.questions}問`);
});

test('答えの5%がまちがっていても、2回のうちに85%以上当てる', () => {
  assert.ok(evaluate({ times: 1, slip: 0.05 }).hit >= 0.85);
});

test('はじめの割合がずれていても、回答が集まると当たるようになる', () => {
  const rng = mulberry32(3);
  const world = driftedWorld(rng, 1.6);
  const tally = { ...emptyTally(), circles: Object.fromEntries(CIRCLES.map((c) => [c.id, [60, 50]])) };
  // どのますにも30人分の回答が集まったとする
  QUESTIONS.forEach((q, i) => {
    tally.cells[q.id] = Object.fromEntries(CIRCLES.map((c, j) => {
      let yes = 0;
      for (let n = 0; n < 30; n++) yes += rng() < world[i][j];
      return [c.id, [yes, 30 - yes]];
    }));
  });
  const measure = (model) => summarize(CIRCLES.map((c, j) => {
    const own = mulberry32(j + 11);
    return play(model, c.id, (q) => (own() < world[q][j] ? 1 : 0), mulberry32(j + 1));
  }));
  const before = measure(buildModel(data));
  const after = measure(buildModel(data, tally));
  assert.ok(after.hit1 >= before.hit1 + 0.1, `${before.hit1} → ${after.hit1}`);
});
