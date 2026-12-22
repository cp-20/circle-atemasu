// 共有リンクの符号。レシートに要る内容 (サークル、合計、上位の品目) を21字の英数字にまとめる。
// 画面でリンクを作り、Worker で見出しと画像に戻す。サーバーへの保存を待たずに共有できる。
//
// リンクを見ただけでは中身が読めないことと、字を書きかえたリンクがまず通らないことをねらう。
// 作り方はこのファイルにあるので、読んだ人が別の結果のリンクを作ることまでは防げない。

export const TOKEN = /^(?:u[1-9]\d{0,9}-)?[0-9A-Za-z]{20,21}$/;
/** 投稿から入荷したサークルの番号。符号の前に付ける。 */
export const communityFromToken = (token) => /^(u[1-9]\d{0,9})-/.exec(token)?.[1];

/** レシートの画像に載せる品目の数。 */
export const ITEMS = 3;

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CHECK = 22n;
/** 符号の中身の並び。fields は [項目, ビット数]。bits は質問の番号 (data/questions.js の1列目) に使うビット数。 */
const layout = (length, bits) => {
  const fields = [
    ['hit', 2], ['slug', 20], ['count', 5], ['total', 10],
    ...Array.from({ length: ITEMS }, (_, i) => [[`q${i}`, bits], [`a${i}`, 1], [`y${i}`, 7]]).flat(),
  ];
  // empty は、品目が3つに満たないときの空き
  return { length, fields, body: BigInt(fields.reduce((sum, [, n]) => sum + n, 0)), empty: 2 ** bits - 1 };
};
const NOW = layout(21, 14);
const LAYOUTS = [NOW, layout(20, 12)]; // 20字の符号は、質問が4,095問までだった版で配った物。読むだけ
/** 符号に入る質問の番号の上限 (この数は使えない)。 */
export const MAX_NUMBER = NOW.empty;

/** 32ビットのかきまぜ。 */
function mix(h) {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** サークルの id から作る20ビットの番号。並び順が変わっても、同じ id なら同じ番号になる。 */
export function slugCode(slug) {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 0x01000193);
  return ((h >>> 20) ^ h) & 0xfffff;
}

function checksum(body) {
  let h = 0x2c1b3c6d;
  for (let v = body; v > 0n; v >>= 32n) h = mix(h ^ Number(v & 0xffffffffn));
  return BigInt(h & 0x3fffff);
}

/** 検査の値を種にした乱数の並び。同じ演算をもう一度かけると元に戻る。 */
function veil(body, check, size) {
  let stream = 0n;
  let h = 0x297a2d39 ^ Number(check);
  for (let bits = 0n; bits < size; bits += 32n) stream = (stream << 32n) | BigInt((h = mix(h + 0x9e3779b9)));
  return body ^ (stream & ((1n << size) - 1n));
}

/**
 * hit: 1 か 2 は的中、0 は外れ。slug: サークルの id か 'miss'。
 * count: 質問の数。total: 合計 (円)。items: [{ q, a, yen }] 値段の高い順で、q は質問の番号。
 */
export function packShare({ hit, slug, count, total, items }) {
  const values = { hit, slug: slugCode(slug), count, total: Math.max(0, Math.min(1023, Math.round(total / 10))) };
  for (let i = 0; i < ITEMS; i++) {
    const item = items[i];
    values[`q${i}`] = item ? item.q : NOW.empty;
    values[`a${i}`] = item ? item.a : 0;
    values[`y${i}`] = item ? Math.max(0, Math.min(127, Math.round(item.yen / 10))) : 0;
  }
  let body = 0n;
  for (const [key, bits] of NOW.fields) {
    if (!(values[key] >= 0 && values[key] < 2 ** bits)) throw new Error(`共有リンクに入らない値: ${key} = ${values[key]}`);
    body = (body << BigInt(bits)) | BigInt(values[key]);
  }
  const check = checksum(body);
  let whole = (check << NOW.body) | veil(body, check, NOW.body);
  let out = '';
  for (let i = 0; i < NOW.length; i++) {
    out = ALPHABET[Number(whole % 62n)] + out;
    whole /= 62n;
  }
  return (/^u[1-9]\d*$/.test(slug) ? slug + '-' : '') + out;
}

/** 符号を読む。slugs は、受けつけるサークルの id ('miss' を含む)。questions は、引退した物も含む質問の番号の数。読めなければ null。 */
export function unpackShare(token, slugs, questions) {
  if (!TOKEN.test(token)) return null;
  const id = communityFromToken(token);
  const code = token.slice(token.indexOf('-') + 1);
  const { fields, body: size, empty } = LAYOUTS.find(({ length }) => length === code.length);
  let whole = 0n;
  for (const ch of code) whole = whole * 62n + BigInt(ALPHABET.indexOf(ch));
  const check = whole >> size;
  if (check >> CHECK) return null;
  let body = veil(whole & ((1n << size) - 1n), check, size);
  if (checksum(body) !== check) return null;
  const values = {};
  for (const [key, bits] of fields.toReversed()) {
    values[key] = Number(body & ((1n << BigInt(bits)) - 1n));
    body >>= BigInt(bits);
  }
  const slug = (id ? [id] : slugs).find((s) => slugCode(s) === values.slug);
  if (!slug || values.hit > 2 || (values.hit > 0 && slug === 'miss')) return null;
  const items = [];
  for (let i = 0; i < ITEMS; i++) {
    const q = values[`q${i}`];
    if (q === empty) continue;
    if (q >= questions) return null;
    items.push({ q, a: values[`a${i}`], yen: values[`y${i}`] * 10 });
  }
  return { hit: values.hit, slug, count: values.count, total: values.total * 10, items };
}

export const yen = (v) => (v === null ? '時価' : `${v < 0 ? '-' : ''}¥${Math.abs(v).toLocaleString('ja-JP')}`);
/** 品名。「いいえ」と答えた品は、抜きで出す。 */
export const itemName = (k, a) => (a === 0 ? `${k} 抜き` : k);

export const HASHTAG = '#サークル偏見レジ';

/** X の下書き。貼っただけで読めるように、レシートを文字で組む。lines は [{ name, yen }]。 */
export function postText({ hit, circle, count, total, lines, guesses, answer }) {
  if (!hit) {
    const end = answer ? `正解は${answer}でした。` : '正解は教えていません。';
    return `偏見レジに勝ちました。\n\n${guesses.map((g) => `${g} 取消`).join('\n')}\nご返金\n\n${end}\n\n${HASHTAG}`;
  }
  const rows = lines.slice(0, 3).map((l) => `${l.name} ${yen(l.yen)}`);
  return `偏見だけで${circle}とバレました。\n\n${rows.join('\n')}\nほか${count - rows.length}点\n合計 ${yen(total)}\n\n${HASHTAG}`;
}

/** 本文だけの長さ。X は全角を2、半角を1と数え、280まで。リンクは23。 */
export const postWeight = (text) => [...text].reduce((n, ch) => n + (ch.codePointAt(0) <= 0x10ff ? 1 : 2), 0);
