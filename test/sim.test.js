// 的中率の下限。質問や定数を直したときに、当たらなくなっていないかを見る。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../data/index.js';
import { buildModel, mulberry32 } from '../public/engine.js';
import { driftedWorld, evaluate, people, play, summarize } from '../scripts/lib/sim.mjs';
import { emptyTally } from '../src/tally.js';

const { CIRCLES, QUESTIONS } = data;

// 演じたモデルごとに下限を置く。片方のモデルの思いこみに寄せると、もう片方が当たらなくなる
const FLOORS = {
  claude: { n: 16, hit1: 0.71, hit: 0.84, slipped: 0.8 },
  gpt: { n: 16, hit1: 0.77, hit: 0.87, slipped: 0.77 },
};
for (const [by, floor] of Object.entries(FLOORS)) {
  test(`割合の表を見せずに答えさせた人 (${by}) を、1回目で${floor.hit1 * 100}%、2回のうちに${floor.hit * 100}%以上当てる`, () => {
    assert.equal(people().filter((p) => p.by === by).length, floor.n);
    const r = evaluate({ times: 2, by });
    assert.ok(r.hit1 >= floor.hit1, `1回目 ${r.hit1}`);
    assert.ok(r.hit >= floor.hit, `2回目まで ${r.hit}`);
    assert.ok(r.questions <= 23.5, `平均${r.questions}問`);
    assert.ok(r.edge >= 5.8 && r.opening >= 6.5, `毒の平均 ${r.edge}、出だし ${r.opening}。当てやすさに寄せて、行儀のよい質問ばかりになっている`);
  });

  test(`答えの5%がまちがっていても、${by} の人を2回のうちに${floor.slipped * 100}%以上当てる`, () => {
    assert.ok(evaluate({ times: 2, slip: 0.05, by }).hit >= floor.slipped);
  });
}

test('はじめの割合がずれていても、回答が集まると当たるようになる', () => {
  const rng = mulberry32(3);
  const world = driftedWorld(rng, 2.4);
  const tally = { ...emptyTally(), circles: Object.fromEntries(CIRCLES.map((c) => [c.id, [60, 50]])) };
  // どのますにも30人分の回答が集まったとする
  QUESTIONS.forEach((q, i) => {
    tally.cells[q.id] = Object.fromEntries(CIRCLES.map((c, j) => {
      let yes = 0;
      for (let n = 0; n < 30; n++) yes += rng() < world[i][j];
      return [c.id, [yes, 30 - yes]];
    }));
  });
  const measure = (model) => summarize(CIRCLES.map((c, j) => [c.id, j]).filter(([, j]) => j % 3 === 0).map(([id, j]) => {
    const own = mulberry32(j + 11);
    return play(model, id, (q) => (own() < world[q][j] ? 1 : 0), mulberry32(j + 1));
  }));
  const before = measure(buildModel(data));
  const after = measure(buildModel(data, tally));
  assert.ok(after.hit1 >= before.hit1 + 0.1, `${before.hit1} → ${after.hit1}`);
});
