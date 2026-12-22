// 配信する一式を dist/ に組み立てる。Wrangler が、開発時も公開時もこれを呼ぶ。
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { writeSite } from './lib/assets.mjs';
import catalog from '../src/catalog.js';

const out = 'dist/site';
// 続けて変更があっても、別のビルドが書いている途中の場所を消さない
mkdirSync('dist', { recursive: true });
const staged = mkdtempSync('dist/.site-');
try {
  writeSite(staged);
  writeFileSync(staged + '.json', JSON.stringify(catalog));
  renameSync(staged + '.json', 'dist/catalog.json');
  rmSync(out, { recursive: true, force: true });
  renameSync(staged, out);
} finally {
  rmSync(staged, { recursive: true, force: true });
  rmSync(staged + '.json', { force: true });
}
