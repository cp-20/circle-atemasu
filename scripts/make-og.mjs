// 使い方: node scripts/make-og.mjs
// 共有画像の下地 (皿、紙、判子) と、表紙の共有画像、アイコンを描いて public/ に置く。
// 書体や色を変えたら走らせ直す。描くのは手元の Chrome で、配信時には使わない。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';
import { COVER } from '../src/metadata.js';

const css = readFileSync('public/style.css', 'utf8');
const root = css.match(/:root \{[\s\S]*?\n\}/)[0];
const font = (name, file) => `@font-face{font-family:'${name}';src:url(data:font/ttf;base64,${readFileSync('.cache/fonts/' + file).toString('base64')})}`;
// ゴム印のかすれ。画面で計算すると、押す動きのコマごとに描き直して固まるので、先に描いておく
const ink = `<filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
  <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="5" result="n"/>
  <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -8 0 0 0 5.6" result="m"/>
  <feComposite in="SourceGraphic" in2="m" operator="in"/>
  </filter>`;
const head = `<style>${font('Receipt', 'DotGothic16-Regular.ttf')}${font('Keycap', 'MPLUSRounded1c-Bold.ttf')}${root}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;position:relative;background-color:var(--tray);
  background-image:radial-gradient(circle at 50% 42%,var(--tray-light) 0 7px,transparent 9px),radial-gradient(circle at 50% 58%,var(--tray-dark) 0 9px,transparent 11px);
  background-size:48px 48px;background-position:50% 0;color:var(--ink);font-family:Receipt}
.paper{position:absolute;filter:drop-shadow(0 4px 4px rgb(0 0 0/.18)) drop-shadow(0 16px 24px rgb(0 0 0/.16))}
.sheet{position:absolute;inset:0;background:linear-gradient(90deg,var(--paper-shade),var(--paper) 4% 96%,var(--paper-shade));
  -webkit-mask:conic-gradient(from 135deg at top,#000 90deg,transparent 0) 50% 0/20px 10px repeat-x,linear-gradient(#000,#000) 0 10px/100% calc(100% - 20px) no-repeat,conic-gradient(from -45deg at bottom,#000 90deg,transparent 0) 50% 100%/20px 10px repeat-x}
.stamp{position:absolute;color:var(--red);mix-blend-mode:multiply}
.stamp text{fill:currentColor;font-family:Keycap;font-size:30px}
</style><svg width="0" height="0" style="position:absolute"><defs>${ink}</defs></svg>`;
const stamp = (a, b, style) => `<svg class="stamp" style="${style}" viewBox="0 0 100 100"><g filter="url(#ink)"><rect x="5" y="5" width="90" height="90" rx="12" fill="none" stroke="currentColor" stroke-width="5"/><text x="50" y="46" text-anchor="middle">${a}</text><text x="50" y="80" text-anchor="middle">${b}</text></g></svg>`;
const base = (a, b) => `${head}<div class="paper" style="left:80px;top:28px;width:1040px;height:574px"><div class="sheet"></div></div>
${stamp(a, b, 'right:92px;top:40px;width:136px;transform:rotate(-9deg)')}`;

const seal = (a, b) => `${head}<style>body{width:240px;height:240px;background:none}</style>${stamp(a, b, 'left:0;top:0;width:240px;mix-blend-mode:normal')}`;

const rowsOf = (list) => list.map(([a, b]) => `<p style="display:flex;justify-content:space-between;font-size:40px;line-height:50px"><span>${a}</span><span>${b}</span></p>`).join('');
const cover = `${head}<div class="paper" style="left:80px;top:28px;width:1040px;height:660px"><div class="sheet"></div></div>
<div style="position:absolute;left:128px;top:72px;width:944px">
  <p style="font-size:112px;line-height:120px;white-space:nowrap">大学のサークル、</p>
  <p style="display:flex;align-items:flex-end;justify-content:space-between;white-space:nowrap;margin-top:12px"><b style="font-weight:400;font-size:208px;line-height:224px;padding:0 20px;background:var(--ink);color:var(--paper)">偏見</b><span style="font-size:96px;line-height:104px">で当てます</span></p>
  <div style="height:36px;background:linear-gradient(90deg,var(--dash) 0 8px,transparent 0) 0 18px/16px 4px repeat-x"></div>
  ${rowsOf(COVER.rows.map((row) => [row.join(' '), '1点']))}
</div>`;

const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#14694f"/><path d="M14 10l4.5 4 4.5-4 4.5 4 4.5-4 4.5 4 4.5-4 4.5 4 4.5-4v44l-4.5-4-4.5 4-4.5-4-4.5 4-4.5-4-4.5 4-4.5-4-4.5 4z" fill="#fbfaf6"/><g fill="none" stroke="#26272f" stroke-width="4"><circle cx="24.5" cy="32" r="5"/><path d="M36 28l7.5 8m0-8l-7.5 8" stroke-linecap="square"/></g></svg>`;

mkdirSync('public/og', { recursive: true });
mkdirSync('public/stamps', { recursive: true });
mkdirSync('.cache/og', { recursive: true });
writeFileSync('public/favicon.svg', icon + '\n');
const browser = await launch();
const shot = async (html, path, width = 1200, height = 630) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path, omitBackground: true });
  await page.close();
};
await Promise.all([
  shot(base('毎度', 'あり'), '.cache/og/hit.png'),
  shot(base('返', '金'), '.cache/og/miss.png'),
  shot(cover, '.cache/og/default.png'),
  // 画面で押す判子。80px の3倍で、背景は透明
  shot(seal('毎度', 'あり'), '.cache/og/stamp-hit.png', 240, 240),
  shot(seal('返', '金'), '.cache/og/stamp-miss.png', 240, 240),
  shot(`<body style="margin:0">${icon.replace(' rx="14"', '').replace('<svg ', '<svg width="180" height="180" ')}`, '.cache/og/icon.png', 180, 180),
]);
await browser.close();
execFileSync('python3', ['-I', 'scripts/lib/og.py', '.cache/og', 'public'], { stdio: 'inherit' });
for (const f of ['og/glyphs.bin', 'og/hit.bin', 'og/miss.bin', 'og/default.png', 'stamps/hit.png', 'stamps/miss.png', 'apple-touch-icon.png']) console.log(f, (statSync('public/' + f).size / 1024).toFixed(1) + 'KB');
