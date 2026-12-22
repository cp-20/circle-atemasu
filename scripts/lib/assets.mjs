// 配信用・撮影用・テスト用で共通の組み立て。public/ と data/ の原稿は書きかえない。
import { libDirPath } from '@qwik.dev/partytown/utils';
import { buildSync, transformSync } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, ogTags, privacyHtml } from '../../src/metadata.js';
import { activityKeys } from '../../src/learned.js';
import { QUESTIONS } from '../../data/index.js';

const source = fileURLToPath(new URL('../../public/', import.meta.url));
const read = (name) => readFileSync(join(source, name), 'utf8');
const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12);

/** 置きかえる場所が変わったら、黙って壊れずに止まる。 */
function swap(text, old, fresh) {
  const parts = text.split(old);
  if (parts.length !== 2) throw new Error(`置きかえる場所が${parts.length - 1}か所ある: ${old}`);
  return parts.join(fresh);
}

/** 表紙のレシートに並べる品名。1行に収まる、大学サークルの看板の偏見だけ。 */
export const coverItems = QUESTIONS.filter((q) => q.hook && [...q.k].length <= 9).map((q) => q.k);

export function buildPage() {
  // 質問と割合の表 (data-*.js) は、画面を動かす app.js と分ける。表紙を出すのに要らないため
  const outputs = buildSync({
    entryPoints: [join(source, 'app.js')], bundle: true, format: 'esm', minify: true, write: false, target: 'es2022', charset: 'utf8', legalComments: 'none',
    splitting: true, outdir: source, chunkNames: 'data-[hash]', define: { COVER_ITEMS: JSON.stringify(coverItems.join('|')) }, // 文字列にする。配列だと別のファイルに分かれる
  }).outputFiles.map((f) => ({ name: basename(f.path), text: f.text }));
  const js = outputs.find((f) => f.name === 'app.js').text;
  const chunks = outputs.filter((f) => f.name !== 'app.js');
  if (chunks.length !== 1) throw new Error(`データのファイルが${chunks.length}個に分かれた: ${chunks.map((f) => f.name)}`);
  const [table] = chunks;
  // 書体は中身から作った版数を付けて、長くキャッシュさせる
  const fonts = [];
  const later = '/fonts/more.woff2'; // はじめの画面には要らない字
  const css = transformSync(read('style.css').replace(/url\('(\/fonts\/[a-z]+\.woff2)'\)/g, (_, path) => {
    const url = `${path}?v=${hash(readFileSync(join(source, path)))}`;
    if (path !== later) fonts.push(url);
    return `url('${url}')`;
  }), { loader: 'css', minify: true, charset: 'utf8', legalComments: 'none' }).code;
  if (fonts.length !== 2) throw new Error(`書体の指定が${fonts.length}か所ある`);

  let html = read('index.html').replace(/<!-- [\s\S]*?-->/g, '').replace(/^[ \t]+/gm, '');
  html = swap(html, '<!--privacy-->', privacyHtml);
  html = html.replace(/<!--og-->[\s\S]*?<!--\/og-->/, () => `<!--og-->\n${ogTags(ORIGIN)}\n<!--/og-->`);
  html = swap(html, '<link rel="stylesheet" href="/style.css">',
    fonts.map((url) => `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`).join('\n') + `\n<link rel="stylesheet" href="/style.css?v=${hash(css)}">`);
  html = swap(html, '<script type="module" src="/app.js"></script>',
    `<script type="module" src="/app.js?v=${hash(js)}"></script>\n<link rel="modulepreload" href="/${table.name}">`);
  return { html, js, css, table };
}

export function writeSite(out) {
  const { html, js, css, table } = buildPage();
  mkdirSync(out, { recursive: true });
  cpSync(source, out, { recursive: true, filter: (path) => !/\.(?:html|js|css)$/.test(path) });
  // アクセス解析は別スレッドで動かす
  const party = join(out, '~partytown');
  cpSync(libDirPath(), party, { recursive: true, filter: (path) => !path.endsWith('/debug') });
  cpSync(join(source, '../src/analytics-worker.js'), join(party, 'analytics.js'));
  const files = {
    'index.html': html,
    'app.js': js,
    [table.name]: table.text,
    'style.css': css,
    'activities.json': JSON.stringify(activityKeys()),
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`,
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${ORIGIN}/</loc></url>\n</urlset>\n`,
    // 版数の付いた URL は中身が変わらないので、長くキャッシュさせる
    _headers: ['/app.js', '/data-*', '/style.css', '/fonts/*'].map((path) => `${path}\n  Cache-Control: public, max-age=31536000, immutable\n`).join('') + '/*\n  X-Content-Type-Options: nosniff\n',
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
  return html;
}
