// 本番と同じ workerd で起動し、遊びから集計と共有までを通す。
// ほかのテストは Node で読みこむので、起動時の制約や D1・圧縮のちがいは、ここでだけ分かる。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy, unstable_startWorker } from 'wrangler';
import { DATA_VERSION, QUESTIONS } from '../data/index.js';
import { packShare } from '../public/share.js';
import { unpackTally } from '../public/tally.js';
import { SHARE_SLUGS } from '../src/ids.js';

const config = new URL('../wrangler.jsonc', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'circle-workerd-'));
let worker;
let broken; // workerd が起動できないと、wrangler は返事を待たせたままにする。知らせが届いたら失敗にする

before(async () => {
  process.env.WRANGLER_HIDE_BANNER = 'true';
  const local = await getPlatformProxy({ configPath: config, persist: { path: join(dir, 'v3') } });
  const files = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(files).sort()) {
    const sql = readFileSync(new URL(file, files), 'utf8').replace(/--.*$/gm, '');
    await local.env.DB.batch(sql.split(';').filter((part) => part.trim()).map((part) => local.env.DB.prepare(part)));
  }
  // 集計は、正解が届くのを2分待ってから数える。待たずに確かめるため、古い記録を先に入れておく
  await local.env.DB.prepare(
    `INSERT INTO plays (pid, created_at, v, answers, n, g1, truth, hit) VALUES (?1, '2026-01-01T00:00:00.000Z', ?2, ?3, 6, 'tennis', 'tennis', 1)`,
  ).bind('a'.repeat(32), DATA_VERSION, JSON.stringify(QUESTIONS.slice(0, 6).map((q) => [q.id, 1]))).run();
  await local.dispose();
  worker = await unstable_startWorker({
    config, dev: { persist: dir, logLevel: 'error', server: { port: 0 }, inspector: false, watch: false, testScheduled: true },
  });
  broken = new Promise((_, reject) => worker.raw.on('error', (event) => reject(event.cause ?? event)));
  broken.catch(() => {});
});

after(async () => {
  await worker?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path, init) => Promise.race([worker.fetch('http://circle.example' + path, init), broken]);

test('画面と、共有ページと、共有画像を返す', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /はじめる/);
  const token = packShare({ slug: 'tennis', hit: 1, count: 14, total: 2340, items: [{ q: 0, a: 1, yen: 480 }] }, SHARE_SLUGS);
  assert.equal((await get('/r/' + token)).status, 200);
  const card = await get(`/card/${token}.png`);
  assert.equal(card.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await card.arrayBuffer()).slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('遊びとアンケートを記録し、集計を配る', async () => {
  const post = (path, body) => get(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const pid = 'b'.repeat(32);
  const answers = QUESTIONS.slice(0, 6).map((q) => [q.id, 1]);
  assert.equal((await post('/api/plays', { pid, v: DATA_VERSION, answers, guesses: ['tennis'], hit: 1, truth: 'tennis' })).status, 200);
  assert.deepEqual(await (await post('/api/votes', { pid, q: QUESTIONS[7].id, a: 1 })).json(), { ok: true });
  const slip = 'c'.repeat(32);
  assert.equal((await post('/api/plays', { pid: slip, v: DATA_VERSION, answers, guesses: ['kendo'], hit: 1, truth: 'kendo' })).status, 200);
  assert.deepEqual(await (await post('/api/votes', { pid: slip, q: QUESTIONS[7].id, a: 1 })).json(), { ok: true });
  assert.deepEqual(await (await post('/api/undo', { pid: slip })).json(), { ok: true }, 'アンケートの付いた記録も消せる');
  assert.equal((await get('/cdn-cgi/handler/scheduled')).status, 200);
  const tally = unpackTally(await (await get('/api/model')).json());
  assert.equal(tally.n, 1);
  assert.deepEqual(tally.circles.tennis, [1, 1]);
});
