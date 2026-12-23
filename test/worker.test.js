// 記録、アンケート、集計、入荷、共有ページ。
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_VOTE_ROWS, MAX_VOTES, parsePlay } from '../src/plays.js';
import { aggregate, emptyTally, writeSnapshot } from '../src/tally.js';
import worker from '../src/worker.js';
import * as data from '../data/index.js';
import { buildModel, LIMITS, rateOf } from '../public/engine.js';
import { packShare } from '../public/share.js';
import { packTally, unpackTally } from '../public/tally.js';
import { PROMOTE_AT } from '../src/learned.js';
import { makeEnv, rows } from '../scripts/lib/app.mjs';

const { CIRCLES, QUESTIONS } = data;
const ctx = { waitUntil() {} };
const call = (env, path, init) => worker.fetch(new Request(`https://circle.example${path}`, init), env, ctx);
const post = (env, path, body, headers = { 'content-type': 'application/json' }) =>
  call(env, path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const later = () => Date.now() + 10 * 60_000;
const model = async (env) => unpackTally(await (await call(env, '/api/model')).json());

let serial = 0;
const pid = () => (++serial).toString(16).padStart(32, '0');
const ids = QUESTIONS.map((q) => q.id);
/** 1問ずつ答えをずらして、ちがう人の答えにする。 */
const answers = (shift = 0) => ids.slice(0, 7).map((id, i) => [id, i === 6 ? -1 : (shift >> i) & 1]);
const hit = (over = {}) => ({ pid: pid(), v: data.DATA_VERSION, answers: answers(1), guesses: ['tennis'], hit: 1, truth: 'tennis', other: '', ...over });
const miss = (over = {}) => hit({ guesses: ['tennis', 'event'], hit: 0, truth: null, ...over });

test('当たった遊びを記録する。決めた項目のほかは保存しない', async () => {
  const env = makeEnv();
  assert.equal((await post(env, '/api/plays', { ...hit(), ip: '203.0.113.1', university: '架空大学' })).status, 200);
  const [row] = rows(env);
  assert.deepEqual([row.g1, row.truth, row.hit, row.n], ['tennis', 'tennis', 1, 7]);
  assert.deepEqual(Object.keys(row).sort(), ['answers', 'correction_id', 'created_at', 'g1', 'g2', 'hit', 'id', 'n', 'pid', 'suggested_name', 'truth', 'truth_other', 'v']);
  assert.ok(!JSON.stringify(row).includes('203.0.113.1') && !JSON.stringify(row).includes('架空大学'));
});

test('おかしな内容は受けつけない', async () => {
  const long = LIMITS.maxQ + LIMITS.extraQ + 1;
  for (const over of [
    { pid: 'short' }, { pid: 'G'.repeat(32) }, { v: 'x'.repeat(21) }, { answers: [] }, { answers: answers().slice(0, LIMITS.minQ - 1) },
    { answers: ids.slice(0, long).map((id) => [id, 1]) }, { answers: [['nope', 1], ...answers().slice(1)] },
    { answers: [answers()[0], ...answers().slice(0, 6)] }, { answers: [[ids[0], 2], ...answers().slice(1)] },
    { guesses: [] }, { guesses: ['nope'] }, { guesses: ['tennis', 'tennis'], hit: 2 }, { hit: 3 }, { hit: 1, truth: 'event' },
    { hit: 2 }, { hit: 0, truth: null }, { hit: 0, guesses: ['tennis', 'event'], truth: 'tennis' },
    { hit: 0, guesses: ['tennis', 'event'], truth: 'nope' }, { hit: 0, guesses: ['tennis', 'event'], truth: 'other', other: '  ' },
  ]) assert.equal(parsePlay(hit(over)), null, JSON.stringify(over));
  const env = makeEnv();
  assert.equal((await post(env, '/api/plays', hit({ hit: 3 }))).status, 400);
  assert.equal((await post(env, '/api/plays', '{')).status, 400);
  assert.equal((await post(env, '/api/plays', hit(), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(env, '/api/plays', JSON.stringify(hit()) + ' '.repeat(5000))).status, 413);
  assert.equal((await call(env, '/api/plays')).status, 405);
  assert.equal((await call(env, '/api/nope')).status, 404);
  assert.equal(rows(env).length, 0);
});

test('いちばん長い遊びも、本文の上限に収まる', () => {
  const longest = ids.toSorted((a, b) => b.length - a.length).slice(0, LIMITS.maxQ + LIMITS.extraQ).map((id) => [id, -1]);
  const body = miss({ answers: longest, truth: 'other', other: '𠮷'.repeat(data.OTHER_MAX), propose: true });
  assert.ok(JSON.stringify(body).length < 4096);
  assert.equal([...parsePlay(body).other].length, data.OTHER_MAX);
});

test('外れは先に記録し、あとから届いた正解を1度だけ足す', async () => {
  const env = makeEnv();
  const play = miss();
  await post(env, '/api/plays', play);
  assert.equal(rows(env)[0].truth, null);
  await post(env, '/api/plays', { ...play, answers: answers(3), truth: 'rakugo' }); // 答えが違えば別の人とみなす
  assert.equal(rows(env)[0].truth, null);
  await post(env, '/api/plays', { ...play, truth: 'rakugo' });
  await post(env, '/api/plays', { ...play, truth: 'kendo' });
  assert.equal(rows(env)[0].truth, 'rakugo');
  assert.equal(rows(env).length, 1);
});

test('会計のあとに戻ったら、数える前の記録とアンケートを消す。数えたあとの記録は残す', async () => {
  const env = makeEnv();
  const undo = async (p) => (await (await post(env, '/api/undo', { pid: p })).json()).ok;
  const [old, wrong, right] = [hit(), hit(), hit({ guesses: ['kendo'], truth: 'kendo' })];
  await post(env, '/api/plays', old);
  await aggregate(env, later());
  assert.equal(await undo(old.pid), false, '数えた記録を消すと、数え直したときに結果が変わる');
  await post(env, '/api/plays', wrong);
  await post(env, '/api/votes', { pid: wrong.pid, q: ids[40], a: 1 });
  // 遊びより先にアンケートだけを数えると、取り消したあとに答えだけが残る
  assert.equal(await aggregate(env), 0);
  assert.equal((await model(env)).cells[ids[40]], undefined);
  assert.equal(await undo(wrong.pid), true);
  assert.equal(await undo(wrong.pid), false);
  assert.equal(rows(env, 'votes').length, 0);
  await post(env, '/api/plays', right);
  await post(env, '/api/votes', { pid: right.pid, q: ids[40], a: 0 });
  assert.equal(await aggregate(env, later()), 2);
  const t = await model(env);
  assert.deepEqual([t.n, t.circles, t.cells[ids[40]]], [2, { tennis: [1, 1], kendo: [1, 1] }, { kendo: [0, 1] }]);
  assert.equal((await post(env, '/api/undo', { pid: 'x' })).status, 400);
  assert.equal((await call(env, '/api/undo')).status, 405);
});

test('続けて届いたら429で断り、記録しない', async () => {
  const env = makeEnv({ LIMIT: { limit: async () => ({ success: false }) } });
  assert.equal((await post(env, '/api/plays', hit())).status, 429);
  assert.equal((await post(env, '/api/votes', { pid: pid(), q: ids[9], a: 1 })).status, 429);
  assert.equal(rows(env).length, 0);
});

test('アンケートは、当たった遊びに、聞いていない質問だけを3つまで付ける', async () => {
  const env = makeEnv();
  const play = hit();
  const vote = async (q, a = 1, p = play.pid) => (await (await post(env, '/api/votes', { pid: p, q, a })).json()).ok;
  assert.equal(await vote(ids[20]), false, '遊びの記録より先に届いた答えは捨てる');
  await post(env, '/api/plays', play);
  assert.equal(await vote(ids[0]), false, '遊びの中で答えた質問は受けとらない');
  assert.equal(await vote(ids[20]), true);
  assert.equal(await vote(ids[20]), false, '同じ答えは2度残さない');
  assert.equal(await vote(ids[20], 0), true, '選び直せる');
  for (let i = 1; i < MAX_VOTES; i++) assert.equal(await vote(ids[20 + i]), true);
  assert.equal(await vote(ids[30]), false, '4つ目は受けとらない');
  assert.equal(await vote(ids[20]), true, '3つ答えた後も選び直せる');
  const lost = miss();
  await post(env, '/api/plays', lost);
  assert.equal(await vote(ids[20], 1, lost.pid), false, '外れた遊びには付けない');
  for (const bad of [{ q: 'nope', a: 1 }, { q: ids[0], a: -1 }, { q: ids[0] }]) assert.equal((await post(env, '/api/votes', { pid: play.pid, ...bad })).status, 400);
  assert.equal(rows(env, 'votes').length, MAX_VOTES + 2);
  for (let i = 0; i < MAX_VOTE_ROWS; i++) await vote(ids[20], i % 2);
  assert.equal(rows(env, 'votes').length, MAX_VOTE_ROWS, '送り続けても、残す行の数は増えない');
});

test('記録とアンケートを数え上げ、推論に混ぜられる形で返す', async () => {
  const env = makeEnv();
  assert.deepEqual(await model(env), emptyTally());
  for (let i = 0; i < 30; i++) {
    const play = hit({ answers: answers(1) });
    await post(env, '/api/plays', play);
    if (i < 12) await post(env, '/api/votes', { pid: play.pid, q: ids[40], a: 1 });
  }
  await post(env, '/api/plays', hit({ hit: 2, guesses: ['event', 'tennis'] }));
  await post(env, '/api/plays', miss({ truth: 'kendo' }));
  await post(env, '/api/plays', miss());
  // 届いたばかりの記録には正解が足されるかもしれないので、まだ数えない
  assert.equal((await model(env)).n, 0);
  assert.equal(await aggregate(env, later()), 33 + 12);
  assert.equal(await aggregate(env, later()), 0, '同じ記録を2度数えない');
  const t = await model(env);
  assert.deepEqual([t.n, t.hit1, t.hit2, t.miss], [33, 30, 1, 2]);
  assert.deepEqual(t.circles, { tennis: [31, 31], kendo: [1, 0] });
  assert.deepEqual(t.cells[ids[0]], { tennis: [31, 0], kendo: [1, 0] });
  assert.deepEqual(t.cells[ids[40]], { tennis: [12, 0] });
  assert.equal(t.cells[ids[6]], undefined, '「わからない」は割合に混ぜない');
  assert.deepEqual(t.responses[ids[6]], [0, 33]);
  assert.deepEqual(t.mistakes, { event: { tennis: 1, kendo: 1 }, tennis: { kendo: 1 } });
  const [before, after] = [null, t].map((learned) => rateOf(buildModel(data, learned), QUESTIONS.findIndex((q) => q.id === ids[40]), CIRCLES.findIndex((c) => c.id === 'tennis')));
  assert.ok(after > before, 'アンケートの答えも割合に効く');
});

test('数えたあとに届いた正解は、次の集計で1度だけ足す', async () => {
  const env = makeEnv();
  const play = miss();
  await post(env, '/api/plays', play);
  await aggregate(env, later());
  assert.deepEqual((await model(env)).circles, {});
  await post(env, '/api/plays', { ...play, truth: 'kendo' });
  assert.equal(rows(env)[0].correction_id, 1);
  assert.equal(await aggregate(env, later()), 1);
  assert.equal(await aggregate(env, later()), 0);
  const t = await model(env);
  assert.deepEqual([t.n, t.miss, t.circles], [1, 1, { kendo: [1, 0] }]);
  assert.deepEqual(t.responses[ids[0]], [1, 0], '質問への答えやすさは数え直さない');
});

test('集計の途中で正解が届いたら、保存せずに次の回で読み直す', async () => {
  const env = makeEnv();
  const play = miss();
  await post(env, '/api/plays', play);
  const { prepare } = env.DB;
  env.DB.prepare = (sql) => {
    if (sql.includes('UPDATE snapshot')) env.DB.raw.prepare("UPDATE plays SET truth = 'kendo'").run();
    return prepare(sql);
  };
  assert.equal(await aggregate(env, later()), 0);
  env.DB.prepare = prepare;
  assert.equal(await aggregate(env, later()), 1);
  assert.deepEqual((await model(env)).circles, { kendo: [1, 0] });
});

test('近いサークルの分かっている収録外の名前は、1人が教えた時点で候補になる', async () => {
  const env = makeEnv();
  const word = data.NEAR[0][0].split(' ')[0];
  await post(env, '/api/plays', miss({ truth: data.NEAR[0][1].split(' ').find((id) => !['tennis', 'event'].includes(id)), other: word }));
  await aggregate(env, later());
  const t = await model(env);
  assert.equal(t.additions.length, 1);
  assert.ok(t.additions[0].near.length > 0);
  assert.equal(buildModel(data, t).C, CIRCLES.length + 1);
});

test('知らない名前は、公開に同意した3人がちがう答え方で教えると入荷し、共有もできる', async () => {
  const env = makeEnv();
  const teach = (i, over = {}) => post(env, '/api/plays', miss({ answers: answers(i), truth: 'other', other: 'スイカ割り研究会', propose: true, ...over }));
  await teach(1, { propose: false });
  await teach(2);
  await teach(2); // 同じ答え方は1人と数える
  await teach(3);
  await aggregate(env, later());
  assert.equal(rows(env, 'community_circles').length, 0);
  await teach(4);
  assert.equal(PROMOTE_AT, 3);
  await aggregate(env, later());
  assert.deepEqual(rows(env, 'community_circles').map((r) => r.name), ['スイカ割りサークル']);
  const t = await model(env);
  assert.deepEqual(t.additions, [{ id: 'u1', name: 'スイカ割りサークル', near: [] }]);
  assert.ok(t.circles.u1[0] >= 4);

  // 入荷したサークルを当てた記録と、その共有ページ
  assert.equal((await post(env, '/api/plays', hit({ guesses: ['u1'], truth: 'u1' }))).status, 200);
  assert.equal((await post(env, '/api/plays', hit({ guesses: ['u2'], truth: 'u2' }))).status, 400);
  const token = packShare({ hit: 1, slug: 'u1', count: 9, total: 900, items: [{ q: 1, a: 1, yen: 300 }] });
  assert.match(await (await call(env, `/r/${token}`)).text(), /スイカ割りサークル/);

  // 止めると、候補からも共有ページからも消え、同じ名前では戻らない
  env.DB.raw.prepare('UPDATE community_circles SET enabled = 0').run();
  await teach(5);
  await aggregate(env, later());
  assert.deepEqual((await model(env)).additions, []);
  assert.equal((await call(env, `/r/${token}`)).status, 404);
  assert.equal((await call(env, `/card/${token}.png`)).status, 404);
});

test('大学名や人名に見える名前は、同意があっても公開の候補にしない', async () => {
  const env = makeEnv();
  for (const other of ['架空大学落語会', '山田太郎', 'バカサークル', 'https://example.com', 'あああああ', 'テニス']) {
    await post(env, '/api/plays', miss({ guesses: ['kendo', 'event'], truth: 'other', other, propose: true }));
  }
  assert.deepEqual(rows(env).map((r) => r.suggested_name), Array(6).fill(null));
});

test('アンケートを選び直すと、もう数えた後でも、新しい答えだけが割合に残る', async () => {
  const env = makeEnv();
  const play = hit();
  await post(env, '/api/plays', play);
  const vote = (q, a) => post(env, '/api/votes', { pid: play.pid, q, a });
  const cell = async (q) => (await model(env)).cells[q].tennis;
  await vote(ids[20], 1);
  await vote(ids[21], 0);
  await vote(ids[21], 1); // 数える前に選び直す
  await aggregate(env, later());
  assert.deepEqual([await cell(ids[20]), await cell(ids[21])], [[1, 0], [1, 0]]);
  await vote(ids[20], 0); // 数えた後に選び直す
  await aggregate(env, later());
  assert.deepEqual([await cell(ids[20]), await cell(ids[21])], [[0, 1], [1, 0]]);
  const kept = await model(env);
  env.DB.raw.prepare(`UPDATE snapshot SET body = ''`).run();
  await aggregate(env, later());
  assert.deepEqual((await model(env)).cells, kept.cells, 'はじめから数え直しても同じになる');
});

test('集計は、詰めて戻しても変わらず、ますが全部埋まってもD1の1行に入る', () => {
  const sparse = { n: 1, mistakes: { tennis: { kendo: 3 } }, cells: { a: { tennis: [1, 0], kendo: [69, 70] }, b: { kendo: [0, 4] }, c: { tennis: [5, 1539], judo: [123456, 1540] }, d: {} } };
  assert.deepEqual(unpackTally(JSON.parse(JSON.stringify(packTally(sparse)))), sparse);
  // 1回に20問ほど答えが付く。100万回分をますに等分し、余裕を見て1.5倍にする。取り違えも全組を埋める
  const share = Math.ceil((1.5 * 20 * 1_000_000) / (ids.length * CIRCLES.length));
  const each = (value) => Object.fromEntries(CIRCLES.map((c) => [c.id, value]));
  const full = { ...emptyTally(), circles: each([9999, 9999]), mistakes: each(each(99)), responses: Object.fromEntries(ids.map((id) => [id, [9999, 999]])), cells: Object.fromEntries(ids.map((id) => [id, each([Math.ceil(share * 0.6), Math.ceil(share * 0.4)])])) };
  const [rich, poor] = [ids[0], ids.at(-1)];
  for (const id in full.cells[rich]) full.cells[rich][id] = [6000, 4000];
  for (const id in full.cells[poor]) full.cells[poor][id] = [1, 0];
  const { length } = writeSnapshot(full);
  assert.ok(length > 1_500_000 && length < 1_900_000, `${length}字`);
  // 溢れる分は、答えの少ないますから落とす
  assert.equal(Object.keys(full.cells[rich]).length, CIRCLES.length);
  assert.equal(Object.keys(full.cells[poor]).length, 0);
});

test('数え方の版を変えたら、はじめから数え直す', async () => {
  const env = makeEnv();
  await post(env, '/api/plays', hit());
  await aggregate(env, later());
  const body = JSON.parse(rows(env, 'snapshot')[0].body);
  env.DB.raw.prepare('UPDATE snapshot SET body = ?').run(JSON.stringify({ ...body, version: 0, n: 9 }));
  const between = await model(env);
  assert.deepEqual([between.n, between.cells], [9, {}], '数え直すまでは成績だけを返す');
  assert.equal(await aggregate(env, later()), 1);
  assert.equal((await model(env)).n, 1);
});

test('表紙と共有ページは、見出し・画像・前のお客様の控えを入れて返す', async () => {
  const env = makeEnv();
  const cover = await call(env, '/');
  const html = await cover.text();
  assert.equal(cover.status, 200);
  assert.match(cover.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(html, /<link rel="canonical" href="https:\/\/circle\.cp20\.dev\/">/);
  assert.match(html, /og\/default\.png/);

  const { no: q, k } = QUESTIONS.find((x) => x.id === 'nomikai');
  const token = packShare({ hit: 1, slug: 'tennis', count: 14, total: 2340, items: [{ q, a: 1, yen: 480 }] });
  const page = await call(env, `/r/${token}`);
  const shared = await page.text();
  assert.equal(page.status, 200);
  assert.match(shared, /<title>テニスサークル 様、14点で¥2,340<\/title>/);
  assert.match(shared, new RegExp(`/card/${token}\\.png`));
  assert.match(shared, /noindex, follow/);
  assert.match(shared, /前のお客様/);
  assert.match(shared, new RegExp(k));
  assert.match(shared, />自分も会計する</);
  assert.match(shared, />次のお客様、どうぞ</);

  const lost = await (await call(env, `/r/${packShare({ hit: 0, slug: 'miss', count: 30, total: 0, items: [] })}`)).text();
  assert.match(lost, /レジの負け/);
  const broken = await call(env, '/r/00000000000000000000');
  assert.equal(broken.status, 404);
  assert.match(await broken.text(), /はじめる/, '読めない符号でも、遊びは始められる');
  assert.equal((await call(env, '/card/00000000000000000000.png')).status, 404);
});
