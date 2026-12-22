// QRコード。作ったときと逆の手順で読み、訂正の符号が合うことも確かめる (作った時点で、zxing でも44種類を読めた)。
import test from 'node:test';
import assert from 'node:assert/strict';
import { qr, qrPath, QR_SIZE } from '../public/qr.js';

const MASK = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];

function read(grid) {
  const at = (x, y) => Number(grid[y][x]);
  // 左上の目印のまわりにある15ビットから、訂正の強さとマスクを読む
  const bits = [...Array.from({ length: 6 }, (_, i) => at(8, i)), at(8, 7), at(8, 8), at(7, 8), ...Array.from({ length: 6 }, (_, i) => at(5 - i, 8))];
  const format = bits.reduce((v, b, i) => v | (b << i), 0) ^ 0x5412;
  assert.equal(format >> 13, 0, '誤り訂正M');
  const mask = MASK[(format >> 10) & 7];
  const fixed = (x, y) => (x < 9 && y < 9) || (x >= 25 && y < 9) || (x < 9 && y >= 25) || x === 6 || y === 6 || (x >= 24 && x <= 28 && y >= 24 && y <= 28);
  const words = [];
  let word = 0, n = 0, up = true;
  for (let right = 32; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < 33; i++) for (const x of [right, right - 1]) {
      const y = up ? 32 - i : i;
      if (fixed(x, y)) continue;
      word = (word << 1) | (at(x, y) ^ Number(mask(x, y)));
      if (++n % 8 === 0) { words.push(word); word = 0; }
    }
    up = !up;
  }
  const blocks = [0, 1].map((b) => [...Array.from({ length: 32 }, (_, i) => words[i * 2 + b]), ...Array.from({ length: 18 }, (_, i) => words[64 + i * 2 + b])]);
  const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 128 ? 0x11d : 0); } return r; };
  for (const block of blocks) for (let i = 0, x = 1; i < 18; i++, x = mul(x, 2)) assert.equal(block.reduce((sum, v) => mul(sum, x) ^ v, 0), 0, '訂正の符号が合わない');
  const data = [...blocks[0].slice(0, 32), ...blocks[1].slice(0, 32)].map((v) => v.toString(2).padStart(8, '0')).join('');
  assert.equal(data.slice(0, 4), '0100');
  const length = parseInt(data.slice(4, 12), 2);
  return new TextDecoder().decode(Uint8Array.from({ length }, (_, i) => parseInt(data.slice(12 + i * 8, 20 + i * 8), 2)));
}

test('書いたとおりに読める', () => {
  for (const text of ['a', '日本語', 'https://circle.cp20.dev/r/0123456789abcdefghij?via=qr', 'x'.repeat(62)]) assert.equal(read(qr(text)), text);
  for (let i = 0; i < 30; i++) {
    const text = `https://circle.cp20.dev/r/${(i * 7919 + 12345).toString(36).repeat(5).slice(0, 20)}?via=qr`;
    assert.equal(read(qr(text)), text);
  }
});

test('入らない長さは、黙って壊れた図にせず止まる', () => assert.throws(() => qr('x'.repeat(63)), /入らない長さ/));

test('path は、黒いますの数と同じ広さになる', () => {
  const text = 'https://circle.cp20.dev/';
  const area = [...qrPath(text).matchAll(/h(\d+)v1/g)].reduce((sum, m) => sum + Number(m[1]), 0);
  assert.equal(area, qr(text).flat().filter(Boolean).length);
  assert.equal(QR_SIZE, 33);
});
