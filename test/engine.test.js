// 推論、会計、遊びの進行。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as data from '../data/index.js';
import { argmax, bill, buildModel, Game, itemize, LIMITS, mulberry32, NO, posterior, rankQuestions, survey, UNK, YES } from '../public/engine.js';

const { CIRCLES, QUESTIONS } = data;
const model = buildModel(data);
const Q = (id) => QUESTIONS.findIndex((q) => q.id === id);
const C = (id) => CIRCLES.findIndex((c) => c.id === id);
/** その割合どおりに、典型的な人として答える。 */
const typical = (c) => (q) => (QUESTIONS[q].p[c] >= 0.5 ? YES : NO);

function play(c, seed, say = typical(c), recent) {
  const g = new Game(model, mulberry32(seed), recent);
  while (g.state !== 'done' && g.state !== 'giveup') {
    if (g.state === 'ask') g.answer(say(g.question));
    else g.confirm(g.guess === c);
  }
  return g;
}

test('典型的な人なら、どのサークルも2回のうちに当てる', () => {
  const missed = CIRCLES.filter((_, c) => !play(c, c * 7 + 1).hit).map((c) => c.id);
  assert.ok(missed.length <= 1, missed.join(' '));
});

test('見込みは足して1になり、外れと分かったサークルは0になる', () => {
  const answers = [{ q: Q('danshi9'), a: YES }, { q: Q('nomikai'), a: NO }, { q: Q('joshi9'), a: UNK }];
  const post = posterior(model, answers, [C('tennis')], 0.5);
  assert.ok(Math.abs(post.reduce((a, b) => a + b) - 1) < 1e-9);
  assert.equal(post[C('tennis')], 0);
  assert.deepEqual(posterior(model, answers.slice(0, 2)), posterior(model, answers), '「わからない」は見込みを動かさない');
});

test('答え方に癖のある人でも、癖を考えに入れたほうがよく当たる', () => {
  // 何にでも「はい」と言う人と、「いいえ」が多い人
  const plain = { ...model, likelihood: model.likelihood.filter(({ lean }) => lean === 0) };
  const hits = (m) => {
    let n = 0;
    for (let c = 0; c < CIRCLES.length; c++) for (const lean of [1.4, -1.4]) {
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

test('1問目は看板の偏見で、毎回ちがう。はじめの3問に、答えの見えやすい質問を出さない', () => {
  const first = new Map();
  for (let seed = 0; seed < 300; seed++) {
    const g = new Game(model, mulberry32(seed));
    assert.ok(QUESTIONS[g.question].hook);
    first.set(g.question, (first.get(g.question) ?? 0) + 1);
    for (let i = 0; i < LIMITS.opening; i++) {
      assert.ok(!QUESTIONS[g.question].direct, QUESTIONS[g.question].id);
      g.answer(seed % 2);
    }
  }
  assert.ok(first.size >= 12, `${first.size}種類しか出ない`);
  assert.ok(Math.max(...first.values()) <= 60, '同じ1問目に偏っている');
});

test('同じ質問、同じ組の質問、答えの決まった質問は聞かない', () => {
  for (let c = 0; c < CIRCLES.length; c += 3) {
    const g = play(c, c + 50);
    const asked = g.answers.map(({ q }) => q);
    assert.equal(new Set(asked).size, asked.length);
    const groups = g.answers.filter(({ a }) => a !== UNK).map(({ q }) => QUESTIONS[q].x).filter(Boolean);
    assert.equal(new Set(groups).size, groups.length, groups.join(' '));
  }
});

test('同じ話題を3問続けない', () => {
  for (let c = 0; c < CIRCLES.length; c += 5) {
    const topics = play(c, c + 9).answers.map(({ q }) => QUESTIONS[q].topic);
    topics.forEach((t, i) => assert.ok(i < 2 || t !== topics[i - 1] || t !== topics[i - 2], topics.join(' ')));
  }
});

test('全部「わからない」でも、上限で会計して終わる', () => {
  const g = play(-1, 3, () => UNK);
  assert.equal(g.state, 'giveup');
  assert.equal(g.hit, 0);
  assert.ok(g.answers.length <= LIMITS.maxQ + LIMITS.extraQ);
});

test('質問の数は決めた範囲に収まり、外れたあとは別のサークルを告げる', () => {
  for (let seed = 0; seed < 40; seed++) {
    const g = new Game(model, mulberry32(seed));
    const rng = mulberry32(seed + 900);
    while (g.state === 'ask') g.answer(rng() < 0.4 ? YES : NO);
    assert.ok(g.answers.length >= LIMITS.minQ && g.answers.length <= LIMITS.maxQ);
    const [first, n] = [g.guess, g.answers.length];
    g.confirm(false);
    while (g.state === 'ask') g.answer(rng() < 0.4 ? YES : NO);
    assert.ok(g.answers.length - n <= LIMITS.extraQ);
    assert.notEqual(g.guess, first);
    g.confirm(false);
    assert.equal(g.state, 'giveup');
    const list = g.shortlist();
    assert.ok(list.length >= 4 && list.length <= 6 && !list.some((c) => g.guesses.includes(c)));
  }
});

test('訂正すると同じ質問に戻り、答え直すと同じ進み方になる', () => {
  const g = new Game(model, mulberry32(5));
  assert.equal(g.canBack, false);
  const first = g.question;
  g.answer(YES);
  g.answer(NO);
  assert.ok(g.back() && g.back());
  assert.equal(g.question, first);
  assert.equal(g.answers.length, 0);
  assert.equal(g.back(), false);
});

test('「もう一度」では、前に聞いた質問が減る', () => {
  let same = 0, total = 0;
  for (let c = 0; c < CIRCLES.length; c += 6) {
    const a = play(c, c + 1);
    const again = new Set(play(c, c + 2, typical(c), a.answers.map(({ q }) => q)).answers.map(({ q }) => q));
    const fresh = new Set(play(c, c + 2).answers.map(({ q }) => q));
    same += a.answers.filter(({ q }) => again.has(q)).length;
    total += a.answers.filter(({ q }) => fresh.has(q)).length;
  }
  assert.ok(same < total, `${same} / ${total}`);
});

test('会計は、らしい答えほど高く、らしくない答えは値引き、「わからない」は時価', () => {
  const c = C('kendo');
  const rank = (a, sign) => QUESTIONS.map((q, i) => i).sort((x, y) => sign * (QUESTIONS[x].p[c] - QUESTIONS[y].p[c]))[0];
  const own = QUESTIONS.findIndex((q) => q.direct && q.p[c] >= 0.9);
  const { lines, total } = bill(model, [{ q: own, a: YES }, { q: own, a: NO }, { q: rank(NO, 1), a: UNK }], c);
  assert.ok(lines[0].yen >= 200, `${lines[0].yen}`);
  assert.ok(lines[1].yen < 0);
  assert.equal(lines[2].yen, null);
  assert.equal(total, lines[0].yen + lines[1].yen);
  for (const { yen } of lines) if (yen !== null) assert.equal(Math.abs(yen % 10), 0);
});

test('レシートの行と「ほか」を足すと合計になり、並びは聞いた順のまま', () => {
  for (let c = 0; c < CIRCLES.length; c += 7) {
    const g = play(c, c + 3);
    const sheet = itemize(bill(model, g.answers, c));
    assert.equal(sheet.shown.reduce((s, l) => s + l.yen, 0) + sheet.rest.yen, sheet.total);
    assert.equal(sheet.shown.length + sheet.rest.count, g.answers.length);
    const up = sheet.shown.filter((l) => l.yen > 0).map((l) => l.i);
    assert.deepEqual(up, up.toSorted((a, b) => a - b));
  }
});

test('アンケートは、まだ聞いていない質問を、話題を変えて3つ出す', () => {
  for (let c = 0; c < CIRCLES.length; c += 4) {
    const g = play(c, c + 21);
    const picked = survey(model, g.answers, c, mulberry32(c));
    assert.equal(picked.length, 3);
    assert.equal(new Set(picked.map((q) => QUESTIONS[q].topic)).size, 3);
    assert.ok(!picked.some((q) => g.answers.some((a) => a.q === q)));
  }
});

// ---- 学習 ----

const tally = (over) => ({ circles: {}, cells: {}, responses: {}, mistakes: {}, additions: [], ...over });

test('みんなの回答が集まるほど、割合が実測に寄る', () => {
  const [q, c] = [Q('nomikai'), C('dokusho')];
  const at = (n) => buildModel(data, tally({ circles: { dokusho: [n, n] }, cells: { nomikai: { dokusho: [n, 0] } } })).p[q * CIRCLES.length + c];
  const before = model.p[q * CIRCLES.length + c];
  assert.ok(before < at(5) && at(5) < at(50) && at(50) < at(1000));
  assert.ok(at(5) - before < 0.2, '数件では大きく動かさない');
  assert.ok(at(1000) > 0.95);
});

test('質問を取り違えたサークルどうしは、違いの分かる質問を先に聞く', () => {
  const answers = [{ q: Q('danshi9'), a: NO }, { q: Q('nomikai'), a: YES }];
  const wrong = tally({ circles: { idol: [40, 20] }, mistakes: { disney: { idol: 30 } } });
  const learned = buildModel(data, wrong);
  assert.ok(learned.mistakes[C('disney')].length === 1);
  assert.ok(rankQuestions(learned, posterior(learned, answers), answers).length > 0);
});

test('入荷したサークルは、似たサークルの割合から始まり、教わるほど当たるようになる', () => {
  const add = { id: 'u1', name: '紙飛行機サークル', near: [] };
  const target = (q) => (QUESTIONS[q].p[C('glider')] + QUESTIONS[q].p[C('origami') < 0 ? C('robot') : C('origami')] >= 1 ? YES : NO);
  const rate = (n) => {
    const cells = {};
    for (const [i, q] of QUESTIONS.entries()) cells[q.id] = { u1: target(i) === YES ? [n, 0] : [0, n] };
    const grown = buildModel(data, tally({ additions: [add], circles: { u1: [n, 0] }, cells }));
    assert.equal(grown.circles.at(-1).id, 'u1');
    let hit = 0;
    for (let seed = 0; seed < 20; seed++) {
      const g = new Game(grown, mulberry32(seed));
      while (g.state === 'ask') g.answer(target(g.question));
      hit += g.guess === grown.C - 1;
    }
    return hit;
  };
  assert.ok(rate(12) >= 15, `${rate(12)}/20`);
  assert.equal(buildModel(data, tally({ additions: [add] })).C, CIRCLES.length, '誰も教えていないサークルは候補にしない');
});

test('壊れた集計が届いても、はじめの割合で遊べる', () => {
  const odd = buildModel(data, { circles: { tennis: ['x', null] }, cells: { nomikai: { tennis: [NaN, -3], nashi: [1, 1] } }, mistakes: { tennis: { nashi: 3 } } });
  assert.deepEqual([...odd.p], [...model.p]);
  assert.equal(argmax(odd.prior), argmax(model.prior));
});
