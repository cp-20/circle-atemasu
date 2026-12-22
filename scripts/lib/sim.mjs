// 遊びの模擬実験。テストと scripts/simulate.mjs で使う。
import { readFileSync } from 'node:fs';
import * as data from '../../data/index.js';
import { buildModel, Game, LIMITS, mulberry32, survey, NO, UNK, YES } from '../../public/engine.js';
import { addToTally, emptyTally } from '../../src/tally.js';

const { CIRCLES, QUESTIONS } = data;
const logit = (p) => Math.log(p / (1 - p));
const logistic = (x) => 1 / (1 + Math.exp(-x));

/** 1回分を最後まで進める。say(質問の番号) は YES / NO / UNK を返す。 */
export function play(model, truth, say, rng) {
  const game = new Game(model, rng);
  let first = 0;
  while (game.state !== 'done' && game.state !== 'giveup') {
    if (game.state === 'ask') game.answer(say(game.question));
    else {
      if (!game.guesses.length) first = game.answers.length;
      game.confirm(model.circles[game.guess].id === truth);
    }
  }
  return { game, first };
}

export function summarize(results) {
  const n = results.length;
  const rate = (f) => results.filter(f).length / n;
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const edges = (from, to) => mean(results.flatMap(({ game }) => game.answers.slice(from, to).map(({ q }) => QUESTIONS[q].edge)));
  return { n, hit1: rate((r) => r.game.hit === 1), hit: rate((r) => r.game.hit > 0), questions: mean(results.map((r) => r.first)), edge: edges(0), opening: edges(0, LIMITS.opening) };
}

/** 割合の表を見せずに答えさせた、仮想のサークル経験者。 */
export function people() {
  const order = readFileSync(new URL('../../test/fixtures/question-order.txt', import.meta.url), 'utf8').trim().split('\n');
  const at = new Map(order.map((id, i) => [id, i]));
  const column = QUESTIONS.map((q) => at.get(q.id));
  return readFileSync(new URL('../../test/fixtures/people.txt', import.meta.url), 'utf8').trim().split('\n').slice(1).map((line) => {
    const [by, circle, answers] = line.split(' ');
    // あとから足した質問には「わからない」と答える
    return { by, circle, say: (q) => ({ y: YES, n: NO })[answers[column[q]]] ?? UNK };
  });
}

/** 仮想のサークル経験者に遊ばせる。slip は、押しまちがいや思いちがいの割合。by は、演じたモデルで絞るとき。 */
export function evaluate({ times = 4, slip = 0, by = null, model = buildModel(data) } = {}) {
  return summarize(people().filter((p) => !by || p.by === by).flatMap(({ circle, say }, i) => Array.from({ length: times }, (_, r) => {
    const wrong = mulberry32(i * 77 + r + 3);
    return play(model, circle, (q) => {
      const a = say(q);
      return a !== UNK && wrong() < slip ? 1 - a : a;
    }, mulberry32(i * 977 + r * 13 + 5));
  })));
}

/** はじめに置いた割合から、ばらばらにずれた世界。drift はずれの大きさ (対数オッズの標準偏差)。 */
export function driftedWorld(rng, drift) {
  const normal = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  return QUESTIONS.map((q) => q.p.map((p) => logistic(logit(p) + drift * normal())));
}

/**
 * 回答が集まるほど当たるようになるかを試す。はじめに置いた割合が実際とずれている世界を作り、
 * その世界の人に遊ばせて、本番と同じ集計で学ぶ。
 */
export function learn({ rounds = 4, size = 2500, drift = 2, seed = 1, onRound = () => {} } = {}) {
  const rng = mulberry32(seed);
  const world = driftedWorld(rng, drift);
  const total = CIRCLES.reduce((s, c) => s + c.prior ** 0.6, 0);
  const pick = () => {
    let t = rng() * total;
    return Math.max(0, CIRCLES.findIndex((c) => (t -= c.prior ** 0.6) <= 0));
  };
  const tally = emptyTally();
  const out = [];
  for (let round = 0; round < rounds; round++) {
    const model = buildModel(data, tally.n ? tally : null);
    const results = [];
    for (let i = 0; i < size; i++) {
      const c = pick();
      const say = (q) => (rng() < world[q][c] ? YES : NO);
      const result = play(model, CIRCLES[c].id, say, rng);
      const { answers, guesses, hit } = result.game;
      results.push(result);
      const [g1, g2 = null] = guesses.map((g) => CIRCLES[g].id);
      // 外れた人のうち、正解を教えてくれるのは6割とする
      const truth = hit || rng() < 0.6 ? CIRCLES[c].id : null;
      addToTally(tally, { hit, g1, g2, truth, truth_other: null, suggested_name: null, answers: JSON.stringify(answers.map(({ q, a }) => [QUESTIONS[q].id, a])) });
      // アンケートは、当たった人の3割が3問とも答える
      if (hit && rng() < 0.3) for (const q of survey(model, answers, c, rng)) ((tally.cells[QUESTIONS[q].id] ??= {})[CIRCLES[c].id] ??= [0, 0])[say(q) ? 0 : 1]++;
    }
    out.push({ plays: round * size, ...summarize(results) });
    onRound(out.at(-1));
  }
  return out;
}
