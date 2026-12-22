// 画面をまとめて撮る。 node scripts/shots.mjs [出力先=shots] [場面...]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, PHONE } from './lib/browser.mjs';
import { startApp } from './lib/app.mjs';
import { answerAs, confirm, loseAs, open, press, start } from './lib/drive.mjs';
import { QUESTIONS } from '../data/index.js';
import { packShare } from '../public/share.js';

const [out = 'shots', ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SMALL = { ...PHONE, viewport: { width: 320, height: 568 } };
const DESK = { viewport: { width: 1280, height: 860 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' };
const q = (id) => QUESTIONS.findIndex((x) => x.id === id);

const [app, browser] = await Promise.all([startApp(), launch()]);
const page = (options = PHONE, path) => open(browser, app.origin, options, path);
const shot = (p, name) => p.screenshot({ path: join(out, name + '.png') });
const token = packShare({ hit: 1, slug: 'tennis', count: 14, total: 2340, items: [{ q: q('nomikai'), a: 1, yen: 480 }, { q: q('couple3'), a: 1, yen: 390 }, { q: q('danshi9'), a: 0, yen: 120 }] });
const missed = packShare({ hit: 0, slug: 'miss', count: 30, total: 0, items: [] });

const scenes = {
  async cover() { await shot(await page(), 'cover'); },
  async ask() { const p = await page(); await start(p); await shot(p, 'ask-first'); await answerAs(p, 'tennis', 4); await shot(p, 'ask'); },
  async hit() {
    const p = await page(); await start(p); await answerAs(p, 'tennis'); await shot(p, 'guess'); await confirm(p, true); await shot(p, 'hit');
    await p.evaluate(() => { document.getElementById('tray').scrollTop = 9999; });
    await p.click('.poll [data-vote="1"]'); await shot(p, 'survey');
  },
  async long() { const p = await page(); await start(p); await answerAs(p, 'programming'); await shot(p, 'long-guess'); await confirm(p, true); await shot(p, 'long-hit'); },
  async miss() { const p = await page(); await loseAs(p, 'mahjong'); await shot(p, 'teach'); await p.fill('#other-input', 'ドミノ'); await shot(p, 'teach-typed'); await press(p, '#other [type="submit"]'); await shot(p, 'refund'); },
  async about() { const p = await page(); await p.click('#about-open'); await shot(p, 'about'); },
  async shared() { await shot(await page(PHONE, `/r/${token}?still`), 'shared-hit'); await shot(await page(PHONE, `/r/${missed}?still`), 'shared-miss'); },
  async small() { const p = await page(SMALL); await shot(p, 'small-cover'); await start(p); await answerAs(p, 'tennis', 3); await shot(p, 'small-ask'); await answerAs(p, 'tennis'); await confirm(p, true); await shot(p, 'small-hit'); },
  async desk() { const p = await page(DESK); await shot(p, 'desk-cover'); await start(p); await answerAs(p, 'tennis', 3); await shot(p, 'desk-ask'); await answerAs(p, 'tennis'); await confirm(p, true); await shot(p, 'desk-hit'); },
  async card() {
    for (const [name, t] of [['card-hit', token], ['card-miss', missed]]) {
      const p = await page({ viewport: { width: 1200, height: 630 } }); await p.goto(`${app.origin}/card/${t}.png`); await shot(p, name);
    }
  },
};
const names = only.length ? only : Object.keys(scenes);
const failed = [];
await Promise.all(names.map((name) => scenes[name]().catch((e) => failed.push(`${name}: ${e.message.split('\n')[0]}`))));
await browser.close();
await app.close();
for (const message of failed) console.error(message);
process.exit(failed.length ? 1 : 0);
