// 答え方の癖の推定。遊ばせる回数が多いので、ほかの検査と並行に走るよう分けてある。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../data/index.js';
import { buildModel, Game, mulberry32, NO, YES } from '../public/engine.js';

const { CIRCLES, QUESTIONS } = data;
const model = buildModel(data);

test('答え方に癖のある人でも、癖を考えに入れたほうがよく当たる', () => {
  // 何にでも「はい」と言う人と、「いいえ」が多い人
  const plain = { ...model, table: { ...model.table, styles: model.table.styles.filter(({ lean }) => lean === 0) } };
  const hits = (m) => {
    let n = 0;
    for (let c = 0; c < CIRCLES.length; c += 4) for (const lean of [1.4, -1.4]) {
      const rng = mulberry32(c * 31 + 5);
      const g = new Game(m, mulberry32(c + 1));
      while (g.state === 'ask') {
        const p = QUESTIONS[g.question].p[c];
        g.answer(rng() < 1 / (1 + ((1 - p) / p) * Math.exp(-lean)) ? YES : NO);
      }
      n += g.guess === c;
    }
    return n;
  };
  const [aware, naive] = [hits(model), hits(plain)];
  assert.ok(aware >= naive + 8, `${aware} / ${naive}`);
});
