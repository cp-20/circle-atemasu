// 共有リンクのQRコード。長さがほぼ一定なので、型番4・誤り訂正M (33×33、62文字まで) だけを作る。
const SIZE = 33;
const DATA = 64; // データの語数。32語ずつ2つに分け、それぞれに18語の訂正符号を付ける
const EC = 18;

const EXP = new Uint8Array(255);
const LOG = new Uint8Array(256);
for (let i = 0, v = 1; i < 255; i++) {
  EXP[i] = v;
  LOG[v] = i;
  v = (v << 1) ^ (v & 128 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

let divisor = [1];
for (let i = 0; i < EC; i++) {
  const next = [...divisor, 0];
  for (let j = 0; j < divisor.length; j++) next[j + 1] ^= mul(divisor[j], EXP[i]);
  divisor = next;
}

function correction(block) {
  const rest = [...block, ...Array(EC).fill(0)];
  for (let i = 0; i < block.length; i++) {
    const lead = rest[i];
    for (let j = 1; j < divisor.length; j++) rest[i + j] ^= mul(divisor[j], lead);
  }
  return rest.slice(block.length);
}

function codewords(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > DATA - 2) throw new Error('QRコードに入らない長さ: ' + bytes.length);
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0');
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  bits += '0000'.slice(0, DATA * 8 - bits.length);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).padEnd(8, '0'), 2));
  for (let pad = 0xec; words.length < DATA; pad ^= 0xec ^ 0x11) words.push(pad);
  const blocks = [words.slice(0, DATA / 2), words.slice(DATA / 2)];
  const checks = blocks.map(correction);
  return [...blocks[0].flatMap((v, i) => [v, blocks[1][i]]), ...checks[0].flatMap((v, i) => [v, checks[1][i]])];
}

const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3),
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

function draw(words, mask) {
  const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, v) => { if (grid[y]?.[x] !== undefined) grid[y][x] = [Boolean(v), true]; };
  for (let i = 0; i < SIZE; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const d = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, d !== 2 && d !== 4);
    }
  }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(26 + x, 26 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);

  // 誤り訂正M (00) とマスクの番号。15ビットに広げて2か所に置く。
  let rest = mask;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const format = ((mask << 10) | rest) ^ 0x5412;
  const bit = (i) => (format >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, bit(i));
  set(8, SIZE - 8, 1);

  let i = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < SIZE; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? SIZE - 1 - step : step;
        if (grid[y][x]) continue;
        const v = i < words.length * 8 && (words[i >>> 3] >>> (7 - (i & 7))) & 1;
        i++;
        grid[y][x] = [Boolean(v) !== (MASKS[mask](x, y) === 0), false];
      }
    }
  }
  return grid.map((row) => row.map(([v]) => v));
}

/** 読み取りにくい並び (長い連続、2×2のかたまり、目印に似た並び、白黒の偏り) を数える。 */
function penalty(grid) {
  let score = 0;
  const lines = [...grid, ...grid[0].map((_, x) => grid.map((row) => row[x]))].map((line) => line.map(Number).join(''));
  for (const line of lines) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
    for (const pattern of [/(?=10111010000)/g, /(?=00001011101)/g]) score += 40 * [...line.matchAll(pattern)].length;
  }
  for (let y = 1; y < SIZE; y++) for (let x = 1; x < SIZE; x++) {
    if (grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
  }
  const dark = grid.flat().filter(Boolean).length / SIZE ** 2;
  return score + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

/** 真偽の格子を返す。true が黒。 */
export function qr(text) {
  const words = codewords(text);
  return MASKS.map((_, mask) => draw(words, mask)).reduce((a, b) => (penalty(b) < penalty(a) ? b : a));
}

/** 黒いますをつないだ、SVG の path。1ます1単位。 */
export function qrPath(text) {
  return qr(text).map((row, y) => [...row.map(Number).join('').matchAll(/1+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join('')).join('');
}
export const QR_SIZE = SIZE;
