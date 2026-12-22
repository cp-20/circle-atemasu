// 「はい」の割合の表 (data/rates.js) を見る、直す。表は1字に1つなので、手では編集しない。
//
//   node scripts/table.mjs q <質問id>                      その質問に「はい」と答えそうなサークルの順
//   node scripts/table.mjs c <サークルid>                  そのサークルらしい質問の順
//   node scripts/table.mjs set <質問id> tennis=80 rest=5   割合 (%) を直す。表に無い質問は、残り全部の割合を rest で決めて足す
//   node scripts/table.mjs like <新しいid> <もとのid>      表に無いサークルを、似たサークルの割合を写して足す
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SCALE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklm'; // data/index.js と同じ
const FILE = new URL('../data/rates.js', import.meta.url);
const encode = (percent) => {
  if (!(percent >= 0 && percent <= 100)) throw new Error(`0〜100で書く: ${percent}`);
  return SCALE[Math.max(0, Math.min(48, Math.round((percent - 2) / 2)))];
};
const decode = (letter) => 2 + SCALE.indexOf(letter) * 2;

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
    if (id !== 'rest' && !table.rates.has(id)) throw new Error(`表に無いサークル: ${id}`);
    return [id, encode(value === '' ? NaN : Number(value))];
  }));
  let at = table.order.indexOf(question);
  if (at < 0) {
    if (!values.has('rest') && values.size < table.rates.size) throw new Error(`${question} は表に無い質問。残りのサークルの割合を rest= で書く`);
    at = table.order.push(question) - 1;
  }
  for (const [id, row] of table.rates) {
    const letter = values.get(id) ?? values.get('rest');
    if (letter) table.rates.set(id, row.slice(0, at) + letter + row.slice(at + 1));
  }
  return table;
}

export function addLike(table, id, from) {
  if (table.rates.has(id)) throw new Error(`もう表にある: ${id}`);
  if (!table.rates.has(from)) throw new Error(`表に無いサークル: ${from}`);
  if (!/^[a-z]\w*$/.test(id)) throw new Error(`id は小文字で始める英数字: ${id}`);
  table.rates.set(id, table.rates.get(from));
  return table;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, id, ...rest] = process.argv.slice(2);
  const table = parse(readFileSync(FILE, 'utf8'));
  const list = (rows) => rows.sort((a, b) => b[0] - a[0]).slice(0, 40).forEach(([p, ...text]) => console.log(`${String(p).padStart(3)}%  ${text.join('  ')}`));
  if (command === 'q' && table.order.includes(id)) {
    list([...table.rates].map(([circle, row]) => [decode(row[table.order.indexOf(id)]), circle]));
  } else if (command === 'c' && table.rates.has(id)) {
    const { ROWS } = await import('../data/questions.js');
    const text = new Map(ROWS.map((row) => [row[0], row[1].replaceAll('|', '')]));
    list(table.order.map((question, i) => [decode(table.rates.get(id)[i]), question, text.get(question) ?? '']));
  } else if (command === 'set' && id && rest.length) {
    writeFileSync(FILE, format(setRates(table, id, rest)));
  } else if (command === 'like' && id && rest.length === 1) {
    writeFileSync(FILE, format(addLike(table, id, rest[0])));
  } else {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 6).map((line) => line.slice(3)).join('\n'));
    process.exitCode = 1;
  }
}
