// 「はい」の割合の表 (data/rates.js) を見る、直す。表は1字に1つなので、手では編集しない。
//
//   node scripts/table.mjs q <質問id>                      その質問に「はい」と答えそうなサークルの順
//   node scripts/table.mjs c <サークルid>                  そのサークルらしい質問の順
//   node scripts/table.mjs set <質問id> tennis=80 rest=5   割合 (%) を直す。表に無い質問は、残り全部の割合を rest で決めて足す
//   node scripts/table.mjs like <新しいid> <もとのid>      表に無いサークルを、似たサークルの割合を写して、もとのサークルのすぐ後に足す
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { LETTERS, LEVELS } from '../data/levels.js';

const FILE = new URL('../data/rates.js', import.meta.url);
const encode = (percent) => {
  if (!(percent >= 0 && percent <= 100)) throw new Error(`0〜100で書く: ${percent}`);
  const off = (rate) => Math.abs(rate * 100 - percent);
  return LETTERS[LEVELS.reduce((best, rate, i) => (off(rate) < off(LEVELS[best]) ? i : best), 0)];
};
const decode = (letter) => Math.round(LEVELS[LETTERS.indexOf(letter)] * 100);

export function parse(text) {
  const head = text.slice(0, text.indexOf('export const ORDER'));
  const order = text.match(/ORDER = '([^']*)'/)[1].split(' ');
  const rates = new Map([...text.matchAll(/^ {2}(\w+): '(\w+)',$/gm)].map((m) => [m[1], m[2]]));
  return { head, order, rates };
}

export const format = ({ head, order, rates }) =>
  `${head}export const ORDER = '${order.join(' ')}';\nexport const RATES = {\n${[...rates].map(([id, row]) => `  ${id}: '${row}',\n`).join('')}};\n`;

export function setRates(table, question, pairs) {
  const values = new Map(pairs.map((pair) => {
    const [id, value] = pair.split('=');
    if (id !== 'rest' && !table.order.includes(id)) throw new Error(`表に無いサークル: ${id}`);
    return [id, encode(value === '' ? NaN : Number(value))];
  }));
  const row = table.rates.get(question);
  if (!row && !values.has('rest') && values.size < table.order.length) throw new Error(`${question} は表に無い質問。残りのサークルの割合を rest= で書く`);
  table.rates.set(question, table.order.map((id, c) => values.get(id) ?? values.get('rest') ?? row[c]).join(''));
  return table;
}

export function addLike(table, id, from) {
  if (table.order.includes(id)) throw new Error(`もう表にある: ${id}`);
  const at = table.order.indexOf(from);
  if (at < 0) throw new Error(`表に無いサークル: ${from}`);
  if (!/^[a-z]\w*$/.test(id)) throw new Error(`id は小文字で始める英数字: ${id}`);
  table.order.splice(at + 1, 0, id);
  for (const [question, row] of table.rates) table.rates.set(question, row.slice(0, at + 1) + row[at] + row.slice(at + 1));
  return table;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, id, ...rest] = process.argv.slice(2);
  const table = parse(readFileSync(FILE, 'utf8'));
  const list = (rows) => rows.sort((a, b) => b[0] - a[0]).slice(0, 40).forEach(([p, ...text]) => console.log(`${String(p).padStart(3)}%  ${text.join('  ')}`));
  if (command === 'q' && table.rates.has(id)) {
    list(table.order.map((circle, c) => [decode(table.rates.get(id)[c]), circle]));
  } else if (command === 'c' && table.order.includes(id)) {
    const { ROWS } = await import('../data/questions.js');
    const text = new Map(ROWS.map(([, question, q]) => [question, q.replaceAll('|', '')]));
    const c = table.order.indexOf(id);
    list([...table.rates].map(([question, row]) => [decode(row[c]), question, text.get(question) ?? '']));
  } else if (command === 'set' && id && rest.length) {
    writeFileSync(FILE, format(setRates(table, id, rest)));
  } else if (command === 'like' && id && rest.length === 1) {
    writeFileSync(FILE, format(addLike(table, id, rest[0])));
  } else {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 6).map((line) => line.slice(3)).join('\n'));
    process.exitCode = 1;
  }
}
