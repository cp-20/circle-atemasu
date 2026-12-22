// アクセス解析。本番の URL で開いても、通信は全部ここで受けとめ、Google には送らない。
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, PHONE } from '../scripts/lib/browser.mjs';
import { startApp } from '../scripts/lib/app.mjs';
import { answerAs, confirm, idle, press, start } from '../scripts/lib/drive.mjs';
import { DIMENSIONS, KEY_EVENTS, METRICS } from '../scripts/ga-setup.mjs';
import { packShare } from '../public/share.js';

const source = readFileSync(new URL('../public/analytics.js', import.meta.url), 'utf8');
const ID = source.match(/'(G-[A-Z0-9]+)'/)[1];
const SITE = 'https://circle.cp20.dev';
const token = packShare({ slug: 'tennis', hit: 1, count: 14, total: 2340, items: [{ q: 0, a: 1, yen: 480 }] });
let app, browser;
before(async () => { [app, browser] = await Promise.all([startApp(), launch()]); });
after(async () => { await browser?.close(); await app?.close(); });

/** 本番の URL で開く。タグの起動は page.evaluate(() => runTag()) まで待たせる。 */
async function visit(path, { optOut = false, privacy = false } = {}) {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  const external = [];
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== SITE) {
      external.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/~partytown/partytown.js') {
      return route.fulfill({ contentType: 'text/javascript', body: 'window.forwardGA = (...args) => (window.forwarded ??= []).push(args)' });
    }
    const response = await context.request.fetch(app.origin + url.pathname + url.search, {
      method: req.method(), data: req.postDataBuffer() ?? undefined, headers: { 'content-type': 'application/json' },
    });
    return route.fulfill({ response });
  });
  await page.addInitScript(({ optOut, privacy }) => {
    localStorage.setItem('ga-debug', 'on');
    if (optOut) window._gaUserPrefs = { ioo: () => true };
    if (privacy) Object.defineProperty(navigator, 'globalPrivacyControl', { value: true });
    const idle = window.requestIdleCallback;
    window.requestIdleCallback = (callback) => {
      window.runTag = () => { window.requestIdleCallback = idle; callback(); };
    };
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });
  }, { optOut, privacy });
  await page.goto(SITE + path, { referer: 'https://example.org/private?email=private' });
  await idle(page);
  const logs = () => page.evaluate(() => (window.dataLayer ?? []).map((args) => [...args]));
  const events = async () => (await logs()).filter(([kind]) => kind === 'event').map(([, name, values]) => [name, values]);
  return { page, external, logs, events, close: () => context.close() };
}

describe('アクセス解析', { concurrency: 3 }, () => {
  test('入口と進み方だけを、1回ずつ記録する。答え、サークル名、符号は渡さない', async () => {
    const { page, external, logs, events, close } = await visit(`/r/${token}?via=x&still&seed=4&email=private#secret`);
    await page.waitForFunction(() => window.runTag, undefined, { timeout: 6000 });
    await start(page);
    await page.evaluate(() => window.runTag());
    await page.waitForFunction(() => window.forwarded?.length, undefined, { timeout: 4000 });
    await answerAs(page, 'kendo');
    await confirm(page, true);
    await press(page, '#send');
    await press(page, '#again');
    const list = await events();
    assert.deepEqual(list.map(([name]) => name), ['page_view', 'game_start', 'shared_play', 'guess_shown', 'game_complete', 'share', 'game_start']);
    for (const [, values] of list) assert.deepEqual([values.entry_point, values.share_via], ['shared', 'x']);
    assert.equal(list[4][1].game_outcome, 'hit');
    assert.ok(list[4][1].question_count >= 6 && Number.isInteger(list[4][1].play_seconds));
    assert.deepEqual([list[5][1].method, list[5][1].share_action], ['copy', 'copy']);
    assert.equal(list.at(-1)[1].play_type, 'replay');
    const [first] = await logs();
    assert.deepEqual([first[0], first[1].page_location, first[1].page_referrer, first[1].send_page_view, first[1].allow_google_signals],
      ['set', SITE + '/', 'https://example.org/', false, false]);
    assert.doesNotMatch(JSON.stringify(await logs()), new RegExp(`${token}|private|seed|secret|剣道|kendo|/r/|answers|pid`));
    assert.deepEqual(await page.evaluate(() => window.forwarded), await logs());
    assert.deepEqual(external, []);
    await close();
  });

  test('2回外れても、やり直しと終わりを1回ずつ数える', async () => {
    const { page, events, close } = await visit('/?still&seed=5');
    await start(page);
    for (let i = 0; i < 2; i++) {
      await answerAs(page, 'igo');
      await confirm(page, false);
    }
    const list = await events();
    assert.deepEqual(list.map(([name]) => name), ['page_view', 'game_start', 'guess_shown', 'retry_start', 'guess_shown', 'game_complete']);
    assert.equal(list.at(-1)[1].game_outcome, 'miss');
    assert.equal(list[0][1].entry_point, 'home');
    await close();
  });

  test('計測を断った人と、読めないリンクを開いた人は数えない', async () => {
    for (const [path, options] of [['/?still', { optOut: true }], ['/?still', { privacy: true }], ['/r/unknown?still', {}]]) {
      const { page, logs, external, close } = await visit(path, options);
      await start(page);
      assert.deepEqual([await logs(), external, await page.evaluate(() => typeof window.runTag)], [[], [], 'undefined']);
      await close();
    }
  });

  test('別スレッドでタグを読む前に、URL と自動計測の停止を伝える', async () => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await context.route('**/app.js*', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replaceAll('circle.cp20.dev', '127.0.0.1') });
    });
    const external = [];
    await context.route('https://**/*', async (route) => {
      external.push(route.request().url());
      const body = `const initial = Array.from(window.dataLayer, (a) => [...a]);
        fetch('https://www.google-analytics.com/g/collect', { method: 'POST', body: JSON.stringify({ initial, date: initial[2][1] instanceof Date }) });`;
      return route.fulfill({
        headers: { 'access-control-allow-origin': app.origin, 'access-control-allow-credentials': 'true' },
        contentType: 'text/javascript', body: route.request().method() === 'GET' ? body : '',
      });
    });
    await page.addInitScript(() => localStorage.setItem('ga-debug', 'on'));
    const report = context.waitForEvent('requestfinished', (r) => r.url().includes('/g/collect'));
    await page.goto(`${app.origin}/r/${token}?via=x&still`);
    const { initial, date } = JSON.parse((await report).postData());
    assert.deepEqual(external, [`https://www.googletagmanager.com/gtag/js?id=${ID}`, 'https://www.google-analytics.com/g/collect']);
    assert.deepEqual([initial.slice(0, 4).map((a) => a[0]), date], [['set', 'consent', 'js', 'config'], true]);
    assert.deepEqual([initial[0][1].send_page_view, initial[0][1].page_location], [false, app.origin + '/']);
    await context.close();
  });
});

test('送る項目は、GA4 に登録した項目とそろっている', () => {
  const sent = new Set([...source.matchAll(/\b([a-z]+_[a-z]+): (?!'denied'|false|60)/g)].map((m) => m[1]));
  for (const name of ['page_location', 'page_title', 'page_referrer', 'cookie_domain', 'cookie_prefix', 'cookie_expires', 'debug_mode', 'content_type', 'campaign_source', 'campaign_medium', 'campaign_name']) sent.delete(name);
  assert.deepEqual([...sent].sort(), [...Object.keys(DIMENSIONS), ...Object.keys(METRICS)].sort());
  for (const name of KEY_EVENTS) assert.ok(source.includes(`'${name}'`), name);
});
