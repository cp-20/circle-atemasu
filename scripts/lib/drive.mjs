// 本物の画面を、サークルの人になりきって最後まで動かす。画面の撮影と通しのテストで使う。
import { CIRCLES, QUESTIONS } from '../../data/index.js';

const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
const column = new Map(CIRCLES.map((c, i) => [c.id, i]));

export const idle = (page) => page.waitForFunction(() => document.documentElement.dataset.busy === '0');
export const screen = (page) => page.getAttribute('#shop', 'data-screen');

/** 紙が動き終わるまで待つ。path には ?seed= などを付けられる。 */
export async function open(browser, origin, options = {}, path = '/?still&seed=4') {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
  await page.goto(origin + path);
  await page.evaluate(() => document.fonts.ready);
  await idle(page);
  return page;
}

/** キーを押して、レジが次を受けつけるまで待つ。 */
export async function press(page, selector) {
  await page.click(selector);
  await idle(page);
}

export const start = (page) => press(page, '#start');

/** 質問が続くかぎり、そのサークルの典型的な人として答える。 */
export async function answerAs(page, id, max = Infinity) {
  for (let i = 0; i < max && await screen(page) === 'ask'; i++) {
    const q = byId.get(await page.getAttribute('#qtext', 'data-q'));
    await press(page, `[data-set="answer"] [data-a="${q.p[column.get(id)] >= 0.5 ? 1 : 0}"]`);
  }
}

/** 会計が合っているかに答える。 */
export const confirm = (page, ok) => press(page, `[data-set="answer"] [data-a="${ok ? 1 : 0}"]`);

/** 2回とも外れたことにして、正解を聞く画面まで進める。 */
export async function loseAs(page, id) {
  await start(page);
  while (await screen(page) !== 'teach') {
    await answerAs(page, id);
    if (await screen(page) === 'guess') await confirm(page, false);
  }
}
