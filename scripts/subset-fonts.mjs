// 使い方: node scripts/subset-fonts.mjs
// 画面に出る文字だけを切り出して public/fonts/ に woff2 で置き、共有画像用の点の表 (public/og/glyphs.bin) を作る。
// 文言や質問を変えたら走らせ直す (test/build.test.js が、切り出し忘れを検査する)。
// 元の書体は .cache/fonts/ に置く。無ければ google/fonts から取得する。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { usedChars } from './lib/charset.mjs';

const FONTS = [
  { src: 'DotGothic16-Regular.ttf', dir: 'dotgothic16', name: 'receipt' },
  { src: 'DotGothic16-Regular.ttf', dir: 'dotgothic16', name: 'more' },
  { src: 'MPLUSRounded1c-Bold.ttf', dir: 'mplusrounded1c', license: 'roundedmplus1c', name: 'keycap' },
];
const CACHE = '.cache/fonts';
const OUT = 'public/fonts';
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

async function fetchTo(url, path) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

const chars = usedChars();
for (const { src, dir, name, license: from = dir } of FONTS) {
  const license = src.split('-')[0] + '-OFL.txt';
  if (!existsSync(`${CACHE}/${src}`)) await fetchTo(`https://raw.githubusercontent.com/google/fonts/main/ofl/${dir}/${src}`, `${CACHE}/${src}`);
  if (!existsSync(`${CACHE}/${license}`)) await fetchTo(`https://raw.githubusercontent.com/google/fonts/main/ofl/${from}/OFL.txt`, `${CACHE}/${license}`);
  copyFileSync(`${CACHE}/${license}`, `${OUT}/${license}`);
  writeFileSync(`${CACHE}/${name}.txt`, chars[name]);
  execFileSync('python3', ['-I', '-m', 'fontTools.subset', `${CACHE}/${src}`, `--text-file=${CACHE}/${name}.txt`, `--output-file=${OUT}/${name}.woff2`,
    '--flavor=woff2', '--no-hinting', '--layout-features=kern'], { stdio: 'inherit' });
  console.log(`${name}.woff2: ${chars[name].length}字 / ${(statSync(`${OUT}/${name}.woff2`).size / 1024).toFixed(1)}KB`);
}
writeFileSync(`${OUT}/charset.json`, JSON.stringify(chars, null, 2) + '\n');
mkdirSync('public/og', { recursive: true });
execFileSync('python3', ['-I', 'scripts/lib/glyphs.py', `${CACHE}/DotGothic16-Regular.ttf`, 'public/og/glyphs.bin'], { stdio: 'inherit' });
