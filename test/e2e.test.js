// 本物の画面を、偽の D1 につないだ Worker で動かす。
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { launch, PHONE } from '../scripts/lib/browser.mjs';
import { rows, startApp } from '../scripts/lib/app.mjs';
import { answerAs, confirm, idle, loseAs, open, press, screen, start } from '../scripts/lib/drive.mjs';
import { film } from '../scripts/lib/film.mjs';
import { QUESTIONS } from '../data/index.js';
import { aggregate } from '../src/tally.js';
import { packShare, unpackShare } from '../public/share.js';
import catalog from '../src/catalog.js';
import { SHARE_SLUGS } from '../src/ids.js';

const SMALL = { ...PHONE, viewport: { width: 320, height: 568 } };
const DESK = { viewport: { width: 1280, height: 860 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' };
let app, browser;
before(async () => { [app, browser] = await Promise.all([startApp(), launch()]); });
after(async () => { await browser?.close(); await app?.close(); });
const page = (options = PHONE, path) => open(browser, app.origin, options, path);
const vfd = (p) => p.textContent('#vfd');
const until = async (check, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 30));
  }
  return false;
};
const played = (truth) => rows(app.env).filter((r) => r.truth === truth);

describe('画面', { concurrency: 6 }, () => {
  test('当たると、品目と合計のそろったレシートが出て、記録と共有のリンクが同じ内容になる', async () => {
    const p = await page();
    await start(p);
    await answerAs(p, 'kendo');
    assert.equal(await p.getAttribute('#guess', 'data-circle'), 'kendo');
    await confirm(p, true);
    assert.equal(await screen(p), 'result');
    assert.match(await p.textContent('.to'), /様$/);
    const yen = (text) => Number(text.replace(/[¥,]/g, ''));
    const lines = await p.$$eval('.tape > .row:not(.small):not(.total) > :last-child', (list) => list.map((n) => n.textContent));
    const total = yen(await p.textContent('.total > :last-child'));
    assert.equal(lines.reduce((s, t) => s + yen(t), 0), total);
    assert.match(await vfd(p), new RegExp(total.toLocaleString('ja-JP')));

    const link = new URL(new URL(await p.getAttribute('#share', 'href')).searchParams.get('text').match(/https?:\S+/)[0]);
    const shared = unpackShare(link.pathname.split('/').pop(), SHARE_SLUGS, catalog.items.length);
    assert.deepEqual([shared.slug, shared.hit > 0, shared.total], ['kendo', true, total]);
    assert.ok(await until(() => played('kendo').length === 1), '遊びの記録が届いていない');
    assert.equal(played('kendo')[0].n, shared.count);
    assert.equal((await p.request.get(app.origin + await p.getAttribute('#save', 'href'))).headers()['content-type'], 'image/png');
    assert.deepEqual(p.errors, []);
  });

  test('アンケートの答えを記録し、何度でも選び直せる', async () => {
    const p = await page();
    await start(p);
    await answerAs(p, 'sado');
    await confirm(p, true);
    const poll = p.locator('.poll').first();
    await poll.locator('[data-vote="1"]').click();
    const picked = () => poll.locator('input:checked').evaluateAll((list) => list.map((n) => Number(n.value)));
    assert.deepEqual(await picked(), [1]);
    assert.match(await vfd(p), /証言/);
    const q = await poll.getAttribute('data-q');
    const id = () => played('sado')[0]?.id;
    assert.ok(await until(() => rows(app.env, 'votes').some((v) => v.play_id === id() && v.q === q && v.a === 1)), 'アンケートが記録されていない');
    await poll.locator('[data-vote="0"]').click();
    await poll.locator('[data-vote="1"]').click();
    await poll.locator('[data-vote="0"]').click();
    assert.deepEqual(await picked(), [0]);
    assert.ok(await until(() => rows(app.env, 'votes').filter((v) => v.play_id === id() && v.q === q).at(-1)?.a === 0), '選び直した答えが残っていない');
    assert.deepEqual(p.errors, []);
  });

  test('もう一度遊ぶと、前のレシートと判子は残らない', async () => {
    const p = await page();
    for (const id of ['judo', 'rakugo']) {
      await press(p, id === 'judo' ? '#start' : '#again');
      assert.equal(await p.locator('#paper .stamp').count(), 0);
      await answerAs(p, id);
      await confirm(p, true);
      assert.equal(await p.locator('#paper .stamp').count(), 1);
    }
    assert.match(await p.textContent('#tape .to'), /落語|落研/);
    assert.deepEqual(p.errors, []);
  });

  test('外れたら、キーから正解を選べる', async () => {
    const p = await page();
    await loseAs(p, 'mahjong');
    const key = p.locator('.key-plu').first();
    const truth = await key.getAttribute('data-truth');
    await key.click();
    await idle(p);
    assert.match(await p.textContent('#tape'), /ご返金.*全額/s);
    assert.equal(await p.locator('#tape .row', { hasText: '取消' }).count(), 2);
    assert.ok(await until(async () => /登録しました/.test(await vfd(p))));
    assert.ok(played(truth).some((r) => r.hit === 0));
    assert.deepEqual(p.errors, []);
  });

  test('棚に無いサークルは、打ちこんで公開に同意すると候補に入る', async () => {
    const p = await page();
    await loseAs(p, 'boardgame');
    assert.ok(await p.isHidden('#proposal'));
    await p.fill('#other-input', 'テニス');
    assert.ok(await p.isHidden('#proposal'), '収録済みの名前には同意を求めない');
    await p.fill('#other-input', 'ドミノ同好会');
    await p.waitForSelector('#proposal:not([hidden])');
    await p.check('#propose');
    await press(p, '#other [type="submit"]');
    assert.match(await p.textContent('.to'), /ドミノ同好会/);
    assert.ok(await until(async () => /入荷リスト/.test(await vfd(p))));
    assert.ok(rows(app.env).some((r) => r.truth === 'other' && r.suggested_name === 'ドミノサークル'));
    assert.deepEqual(p.errors, []);
  });

  // 画面に見えている物を、まるごと書き出す。戻ったときに同じになるかを比べる
  const look = (p) => p.evaluate(() => ({
    screen: document.getElementById('shop').dataset.screen,
    title: document.title,
    keys: [...document.querySelectorAll('.keys')].filter((s) => !s.hidden).map((s) => s.dataset.set).join(),
    dimmed: [...document.querySelectorAll('.keys:not([hidden]) .key')].filter((k) => k.disabled).map((k) => k.textContent),
    points: document.getElementById('shop').dataset.screen === 'result' ? '' : document.getElementById('vfd-num').textContent,
    live: document.querySelector('#qtext, #guess')?.textContent,
    open: document.getElementById('tray').className,
    cut: document.getElementById('paper').className,
    stamps: document.querySelectorAll('#paper .stamp').length,
    tape: [...document.querySelectorAll('#tape *')].map((n) => `${n.className}#${n.id} ${n.childElementCount ? '' : n.textContent}`.trim()),
  }));
  const back = async (p) => { await p.locator('[data-back]:visible').click(); await idle(p); };

  test('戻ると、質問でも会計でも外れたあとでも、1手前の画面とまったく同じになる', async () => {
    for (const last of ['hit', 'taught', 'typed', 'skipped']) {
      const p = await page();
      await start(p);
      assert.ok(await p.locator('[data-back]:visible').isDisabled(), '最初の質問より前には戻れない');
      const seen = [];
      const turn = async (selector) => { seen.push(await look(p)); await press(p, selector); };
      for (let i = 0; await screen(p) !== 'result'; i++) {
        const now = await screen(p);
        if (now === 'ask') await turn(`[data-set="answer"] [data-a="${[1, 0, -1, 0, 1][i % 5]}"]`);
        else if (now === 'guess') await turn(`[data-set="answer"] [data-a="${last === 'hit' ? 1 : 0}"]`);
        else if (last === 'taught') await turn('.key-plu');
        else if (last === 'skipped') await turn('#skip');
        else {
          await p.fill('#other-input', 'けん玉');
          await turn('#other [type="submit"]');
        }
      }
      assert.ok(seen.length > 6);
      for (const before of seen.reverse()) {
        await back(p);
        // 送って捨てた分まで戻ってくるのは、紙が短くなったとき。見えている範囲だけを比べる
        assert.deepEqual(await look(p), before, `${last} ${before.screen}`);
        assert.match(await vfd(p), /時を戻しました/);
      }
      assert.ok(await p.locator('[data-back]:visible').isDisabled());
      assert.doesNotMatch(await p.textContent('#tape'), /訂正|取消/);
      assert.deepEqual(p.errors, []);
    }
  });

  test('会計のあとに戻ってやり直すと、前の記録は消え、やり直した結果だけが残る', async (t) => {
    // 並んで動くほかの遊びも同じサークルを記録するので、記録を数えるこのテストは自分のお店を開く
    const own = await startApp();
    t.after(() => own.close());
    const played = (truth) => rows(own.env).filter((r) => r.truth === truth);
    const p = await open(browser, own.origin, PHONE);
    await start(p);
    await answerAs(p, 'shogi');
    const first = await p.getAttribute('#guess', 'data-circle');
    await confirm(p, true);
    assert.ok(await until(() => played(first).length === 1));
    await p.locator('.poll [data-vote="1"]').first().click();
    assert.ok(await until(() => rows(own.env, 'votes').some((v) => v.play_id === played(first)[0].id)));
    await back(p);
    assert.equal(await p.getAttribute('#guess', 'data-circle'), first);
    assert.ok(await until(() => played(first).length === 0), '取り消した記録が残っている');
    await confirm(p, false);
    await answerAs(p, 'shogi');
    const second = await p.getAttribute('#guess', 'data-circle');
    assert.notEqual(second, first);
    await confirm(p, false);
    assert.equal(await screen(p), 'teach');
    const lost = () => rows(own.env).filter((r) => r.g1 === first && r.g2 === second);
    assert.ok(await until(() => lost().length === 1));
    await press(p, '#skip');
    await back(p);
    assert.ok(await until(() => lost().length === 1 && lost()[0].truth === null));
    const key = p.locator('.key-plu').nth(1);
    const truth = await key.getAttribute('data-truth');
    await key.click();
    await idle(p);
    assert.ok(await until(() => lost().length === 1 && lost()[0].truth === truth), JSON.stringify(lost()));
    assert.deepEqual(p.errors, []);
  });

  test('矢印キーと Backspace でも遊べる', async () => {
    const p = await page(DESK);
    await start(p);
    for (const [key, n, priced] of [['ArrowLeft', 1, false], ['ArrowRight', 2, false], ['ArrowDown', 3, true], ['Backspace', 2, false]]) {
      await p.keyboard.press(key);
      await idle(p);
      assert.match(await vfd(p), new RegExp(`${n}点`));
      assert.equal(/時価/.test(await p.textContent('#tape')), priced, key);
    }
  });

  test('共有された表紙には前のお客様の控えが出て、そのまま自分も遊べる', async () => {
    const q = QUESTIONS.find((x) => x.id === 'nomikai').no;
    for (const [result, pattern] of [
      [{ hit: 1, slug: 'tennis', count: 14, total: 2340, items: [{ q, a: 1, yen: 480 }] }, /テニスサークル.*飲み会.*¥480.*¥2,340/s],
      [{ hit: 0, slug: 'miss', count: 30, total: 0, items: [] }, /レジの負け.*全額/s],
    ]) {
      const p = await page(PHONE, `/r/${packShare(result)}?still&seed=2`);
      assert.match(await p.textContent('#tape'), pattern);
      await p.waitForSelector('#sample .stamp:not([hidden])');
      await start(p);
      assert.equal(await screen(p), 'ask');
      assert.equal(await p.locator('.stamp').count(), 0);
      assert.deepEqual(p.errors, []);
    }
  });

  test('通信できなくても最後まで遊べる', async () => {
    const context = await browser.newContext(PHONE);
    await context.route('**/api/**', (route) => route.abort());
    const p = await context.newPage();
    await p.goto(app.origin + '/?still&seed=9');
    await idle(p);
    await start(p);
    await answerAs(p, 'tenmon');
    await confirm(p, true);
    assert.equal(await screen(p), 'result');
    await press(p, '#again');
    await loseAs2(p);
    assert.ok(await until(async () => /登録できませんでした/.test(await vfd(p))), '記録できていないのに、覚えたと言わない');
  });

  test('質問の表が遅れても表紙は出て、届いたら始まる。途中で切れたら、押すと読み直す', async () => {
    const context = await browser.newContext(PHONE);
    let arrive;
    const slow = new Promise((ok) => { arrive = ok; });
    await context.route('**/data-*.js', async (route) => { await slow; await route.continue(); });
    const p = await context.newPage();
    await p.goto(app.origin + '/?still&seed=9', { waitUntil: 'commit' });
    await idle(p);
    assert.equal(await p.locator('#sample .row').count(), 7);
    await p.click('#start');
    assert.match(await vfd(p), /少々お待ちください/);
    arrive();
    await idle(p);
    assert.equal(await screen(p), 'ask');

    await context.unroute('**/data-*.js');
    await context.route('**/data-*.js', (route) => route.abort());
    await p.reload();
    assert.ok(await until(async () => /つながりません/.test(await vfd(p))));
    await context.unroute('**/data-*.js');
    await Promise.all([p.waitForEvent('load'), p.click('#start')]);
    await idle(p);
    await start(p);
    assert.equal(await screen(p), 'ask');
  });

  test('コピーできない環境では、選んだ状態のリンクを出す', async () => {
    const p = await page();
    await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
    await start(p);
    await answerAs(p, 'kyudo');
    await confirm(p, true);
    await p.click('#send');
    await p.waitForSelector('.link');
    assert.match(await p.inputValue('.link'), /\/r\/[0-9A-Za-z]{21}\?via=copy$/);
    assert.ok(await p.evaluate(() => { const { selectionStart: a, selectionEnd: b, value } = document.activeElement; return a === 0 && b === value.length; }));
  });

  test('どの質問も、いちばん狭い画面で紙からはみ出さない', async () => {
    for (const width of [320, 360, 390]) {
      const p = await page({ ...PHONE, viewport: { width, height: 700 } });
      await start(p);
      const over = await p.evaluate((questions) => {
        const node = document.getElementById('qtext');
        const room = node.clientWidth;
        return questions.filter((q) => {
          node.replaceChildren(...q.split('|').map((part) => Object.assign(document.createElement('span'), { className: 'ph', textContent: part })));
          return [...node.children].some((ph) => ph.offsetWidth > room);
        });
      }, QUESTIONS.map((q) => q.q));
      assert.deepEqual(over, [], `${width}px`);
    }
  });

  test('小さい画面でも大きい画面でも、横にずれず、レシートは頭から読める', async () => {
    for (const options of [SMALL, PHONE, DESK]) {
      const p = await page(options);
      const fits = async (label) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), label);
      await fits('表紙');
      await start(p);
      await answerAs(p, 'tennis', 3);
      const [ask, slot] = await Promise.all([p.locator('#qtext').boundingBox(), p.locator('.slot').boundingBox()]);
      assert.ok(ask.y >= 0 && ask.y + ask.height <= slot.y, `質問が隠れている ${options.viewport.width}`);
      await answerAs(p, 'tennis');
      await confirm(p, true);
      await fits('結果');
      const name = await p.locator('#tape .to').boundingBox();
      assert.ok(name && name.y > 0 && name.y < slot.y, `宛名が見えない ${options.viewport.width}`);
      assert.equal(await p.locator('#tape > .row').first().textContent(), '大学のサークル、偏見で当てます');
      // 2回目に外して正解を聞く画面は、キーがいちばん多い
      await press(p, '#again');
      while (await screen(p) !== 'teach') {
        await answerAs(p, 'mahjong');
        if (await screen(p) === 'guess') await confirm(p, false);
      }
      await fits('正解を聞く');
      const skip = await p.locator('#skip').boundingBox();
      assert.ok(skip.y + skip.height <= options.viewport.height, `「教えない」が画面の外にある ${options.viewport.width}`);
    }
  });

  test('押せる物は、どれも指で押せる大きさがあり、名前が付いている', async () => {
    const p = await page();
    const check = async () => {
      const bad = await p.$$eval('button, a, input:not([type="checkbox"]), summary', (list) => list.filter((n) => n.offsetParent).map((n) => {
        const { width, height } = n.getBoundingClientRect();
        const name = n.getAttribute('aria-label') || (n.labels?.[0] ?? n).textContent.trim();
        return [name, Math.round(width), Math.round(height)];
      }).filter(([name, w, h]) => !name || w < 40 || h < 40));
      assert.deepEqual(bad, [], await screen(p));
    };
    await check();
    await start(p);
    await check();
    await answerAs(p, 'kendo');
    await confirm(p, true);
    await check();
  });

  test('広い画面では見本を並べ、遊び終えたレシートは横に残る', async () => {
    const p = await page(DESK);
    assert.ok(await p.locator('.kept .inverse', { hasText: '見本' }).count() >= 1);
    await start(p);
    await answerAs(p, 'kendo');
    await confirm(p, true);
    const mine = (await p.textContent('#tape .total')).trim();
    const before = await p.locator('.kept').count();
    await press(p, '#again');
    assert.equal(await p.locator('.kept').count(), before + 1);
    assert.ok((await p.locator('.kept .total').allTextContents()).some((t) => t.trim() === mine));
    assert.equal(await p.locator('#tape').count(), 1);
    assert.deepEqual(p.errors, []);
  });

  test('音のスイッチは、どの画面にもあり、入と切が見た目と読み上げの両方で分かる', async () => {
    const p = await page();
    const state = () => p.$eval('#sound', (n) => [n.getAttribute('aria-checked'), [...n.querySelectorAll('svg')].filter((s) => s.checkVisibility()).map((s) => s.getAttribute('class')).join(), new DOMMatrix(getComputedStyle(n.querySelector('.slide'), '::before').transform).e > 0]);
    assert.deepEqual(await state(), ['false', 'mute', false]);
    await start(p);
    await p.click('#sound');
    assert.ok(await until(async () => (await state()).join() === 'true,loud,true'), String(await state()));
    await answerAs(p, 'kendo');
    await confirm(p, true);
    assert.ok(await p.isVisible('#sound'));
    await p.click('#sound');
    assert.ok(await until(async () => (await state()).join() === 'false,mute,false'), String(await state()));
    assert.deepEqual(p.errors, []);
  });

  test('表示器の文は、いちばん狭い画面でも1行に収まる', async () => {
    const p = await page(SMALL);
    const source = await (await p.request.get(app.origin + '/app.js')).text();
    const words = [...source.matchAll(/["'`]([^"'`\n]{2,40})["'`]/g)].map((m) => m[1]).filter((t) => !t.includes('|') && /(です|ます|ません|ました|意見|ませ|どうぞ|会計|ください)$/.test(t)).map((t) => t.replace(/\$\{[^}]*\}/g, '100'));
    assert.ok(words.length >= 12, String(words.length));
    const over = await p.evaluate((list) => list.filter((t) => {
      document.getElementById('vfd-text').textContent = t;
      const { height } = document.getElementById('vfd-text').getBoundingClientRect();
      const box = document.getElementById('vfd');
      return height > 24 || box.scrollWidth > box.clientWidth;
    }), words);
    assert.deepEqual(over, []);
  });

  test('遊び方を開いて、そこから始められる', async () => {
    const p = await page();
    await p.click('#about-open');
    assert.ok(await p.isVisible('#about'));
    await p.keyboard.press('Escape');
    assert.ok(await p.isHidden('#about'));
    await p.click('#about-open');
    await press(p, '#about-start');
    assert.equal(await screen(p), 'ask');
  });
});

/** 通信できない画面で、2回外してから正解を打ちこむ。 */
async function loseAs2(p) {
  while (await screen(p) !== 'teach') {
    await answerAs(p, 'tenmon');
    if (await screen(p) === 'guess') await confirm(p, false);
  }
  await p.fill('#other-input', 'けん玉');
  await press(p, '#other [type="submit"]');
}

test('動きの付いた遊びも止まらずに進み、判を押すところで固まらない', async () => {
  const p = await open(browser, app.origin, { ...PHONE, deviceScaleFactor: 1 }, '/?seed=4');
  await p.waitForTimeout(700);
  await start(p);
  await answerAs(p, 'tennis');
  const shots = await film(p, () => p.click('[data-set="answer"] [data-a="1"]'), 2600);
  assert.equal(await screen(p), 'result');
  const gaps = shots.slice(1).map(([t], i) => t - shots[i][0]);
  assert.ok(Math.max(...gaps) < 700, `${Math.max(...gaps)}ミリ秒止まった`);
  assert.deepEqual(p.errors, []);
});

test('戻る動きのあいだ、紙は1コマも跳ばず、続けて戻っても元の質問に着く', async () => {
  const p = await open(browser, app.origin, { ...PHONE, deviceScaleFactor: 1 }, '/?seed=4');
  await p.waitForTimeout(700);
  await start(p);
  const first = await p.textContent('#qtext');
  await answerAs(p, 'tennis', 2);
  // 紙の下端が口からどれだけ下にあるかを、毎コマ測る
  const trace = (selector) => p.evaluate((target) => new Promise((done) => {
    const list = [];
    const edge = () => document.getElementById('paper').getBoundingClientRect().bottom - document.querySelector('.slot').getBoundingClientRect().top;
    const step = () => {
      list.push(edge());
      if (document.documentElement.dataset.busy === '0') return done(list);
      requestAnimationFrame(step);
    };
    [...document.querySelectorAll(target)].find((n) => n.offsetParent).click();
    requestAnimationFrame(step);
  }), selector);
  const depth = await trace('[data-back]');
  assert.ok(Math.max(...depth) > 60, `巻きもどす動きが無い ${Math.max(...depth)}`);
  assert.ok(Math.min(...depth) > -2, `紙が口から離れた ${Math.min(...depth)}`);
  assert.ok(Math.abs(depth.at(-1)) < 1, `紙がずれたまま ${depth.at(-1)}`);
  await press(p, '[data-set="answer"] [data-back]');
  assert.equal(await p.textContent('#qtext'), first);
  await answerAs(p, 'tennis');
  await confirm(p, true);
  assert.equal(await screen(p), 'result');
  const shots = await film(p, () => p.locator('[data-back]:visible').click(), 1500);
  assert.equal(await screen(p), 'guess');
  const gaps = shots.slice(1).map(([t], i) => t - shots[i][0]);
  assert.ok(Math.max(...gaps.slice(0, -1)) < 400, `${Math.max(...gaps)}ミリ秒止まった`);
  assert.equal(await p.locator('#paper .stamp').count(), 0);
  assert.deepEqual(p.errors, []);
});

test('教わったサークルは、集計のあと次の人の候補に入り、当てられる', async () => {
  const own = await startApp();
  try {
    const target = (q) => (parseInt(Buffer.from(q.id).toString('hex').slice(-4), 16) % 3 === 0 ? 1 : 0);
    for (let i = 0; i < 30; i++) {
      const answers = QUESTIONS.filter((_, j) => j % 30 === i).slice(0, 28).map((q) => [q.id, target(q)]);
      for (let copy = 0; copy < 5; copy++) {
        const res = await fetch(own.origin + '/api/plays', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
          pid: (i * 10 + copy + 1).toString(16).padStart(32, '0'), v: 'test', answers, guesses: ['tennis', 'event'], hit: 0, truth: 'other', other: 'ドミノ', propose: true,
        }) });
        assert.equal(res.status, 200);
      }
    }
    await aggregate(own.env, Date.now() + 10 * 60_000);
    assert.equal(rows(own.env, 'community_circles').length, 1);
    const p = await open(browser, own.origin, PHONE, '/?still&seed=6');
    await p.click('#about-open');
    await p.waitForSelector('#arrivals:not([hidden])');
    assert.match(await p.textContent('#arrivals'), /ドミノ/);
    await p.keyboard.press('Escape');
    await start(p);
    while (await screen(p) === 'ask') {
      const id = await p.getAttribute('#qtext', 'data-q');
      await press(p, `[data-set="answer"] [data-a="${target({ id })}"]`);
    }
    assert.equal(await p.getAttribute('#guess', 'data-circle'), 'u1');
    await confirm(p, true);
    assert.match(await p.textContent('.to'), /ドミノサークル/);
    const image = await p.request.get(own.origin + await p.getAttribute('#save', 'href'));
    assert.equal(image.status(), 200);
    assert.deepEqual(p.errors, []);
  } finally {
    await own.close();
  }
});
