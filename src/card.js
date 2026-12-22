// 共有に使うレシートの画像。
//
// 印字の書体は16×16の点でできているので、輪郭を計算せず、点を整数倍に広げて紙の絵の上に置く。
// 紙と皿と判子は、先に描いた絵 (public/og/hit.bin と miss.bin。scripts/make-og.mjs が作る) を使う。
import { Buffer } from 'node:buffer';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { CARD } from './metadata.js';
import { itemName, yen } from '../public/share.js';

const { width: W, height: H } = CARD;
/** 紙の印字できる範囲。 */
export const AREA = { left: 120, right: 1080, top: 60 };

const parts = new Map();
async function part(assets, origin, name) {
  if (!parts.has(name)) {
    const res = await assets.fetch(new Request(`${origin}/og/${name}.bin`));
    if (!res.ok) throw new Error(`画像の部品が無い: ${name}`);
    parts.set(name, inflateSync(Buffer.from(await res.arrayBuffer())));
  }
  return parts.get(name);
}

let glyphs;
function readGlyphs(bytes) {
  if (glyphs) return glyphs;
  glyphs = new Map();
  for (let i = 0, at = 2; i < bytes.readUInt16BE(0); i++, at += 35) glyphs.set(bytes.readUInt16BE(at), at + 2);
  return glyphs;
}

/** 字の並びの幅を、16×16の点の数で返す。表に無い字は全角の空きにする。 */
export const measure = (table, bytes, text) => [...text].reduce((sum, ch) => sum + (table.has(ch.codePointAt(0)) ? bytes[table.get(ch.codePointAt(0))] : 16), 0);

/** 絵の部品: [色の数 u8] [色 RGB × 数] [1画素1バイトの色番号 × W × H]。先頭の色がインク、2番目がうすいインク。 */
function readBase(bytes) {
  const colors = bytes[0] + 1;
  return { palette: bytes.subarray(1, 1 + colors * 3), pixels: Buffer.from(bytes.subarray(1 + colors * 3)) };
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** 色番号の画像を PNG にする。圧縮は弱めにして、画像が9KB増えるかわりに計算を 5ms 減らす。 */
function png(palette, pixels) {
  const raw = Buffer.alloc((W + 1) * H);
  for (let y = 0; y < H; y++) pixels.copy(raw, y * (W + 1) + 1, y * W, y * W + W);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W, 0);
  header.writeUInt32BE(H, 4);
  header.set([8, 3, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('PLTE', Buffer.from(palette)), chunk('IDAT', deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 紙の上に印字する。x と y は枠の左上、scale は点1つの大きさ。 */
function printer(pixels, bytes, table) {
  const text = (value, x, y, scale, { ink = 0, right = false } = {}) => {
    let left = right ? x - measure(table, bytes, value) * scale : x;
    for (const ch of value) {
      const at = table.get(ch.codePointAt(0));
      if (at !== undefined) {
        for (let row = 0; row < 16; row++) {
          const bits = bytes.readUInt16BE(at + 1 + row * 2);
          for (let col = 0; col < 16; col++) {
            if (!(bits & (0x8000 >> col))) continue;
            for (let i = 0; i < scale; i++) {
              const start = (y + row * scale + i) * W + left + col * scale;
              for (let k = 0; k < scale; k++) pixels[start + k] = ink;
            }
          }
        }
      }
      left += (at === undefined ? 16 : bytes[at]) * scale;
    }
    return left;
  };
  const rule = (y, thick = 4, dash = 0) => {
    for (let i = 0; i < thick; i++) {
      if (!dash) pixels.fill(0, (y + i) * W + AREA.left, (y + i) * W + AREA.right);
      else for (let x = AREA.left; x < AREA.right; x += dash * 2) pixels.fill(1, (y + i) * W + x, (y + i) * W + x + dash);
    }
  };
  return { text, rule, width: (value) => measure(table, bytes, value) };
}

/** result: 共有リンクを読んだ結果 (hit, circle, count, total, items)。items: 質問の番号順の品名。 */
export async function composeCard(assets, origin, { hit, circle, count, total, items: lines }, items) {
  const [bytes, base] = await Promise.all([part(assets, origin, 'glyphs'), part(assets, origin, hit ? 'hit' : 'miss')]);
  const { palette, pixels } = readBase(base);
  const { text, rule, width } = printer(pixels, bytes, readGlyphs(bytes));
  const { left, right } = AREA;
  const room = right - left;
  text('大学のサークル、偏見で当てます', left, 60, 2, { ink: 1 });
  if (!hit) {
    text('お客様の勝ちです', left, 132, 6);
    rule(268, 4, 8);
    text('1回目の会計', left, 296, 3);
    text('取消', right, 296, 3, { right: true });
    text('2回目の会計', left, 356, 3);
    text('取消', right, 356, 3, { right: true });
    rule(424);
    rule(432);
    text('ご返金', left, 460, 5);
    text('全額', right, 460, 5, { right: true });
    return png(palette, pixels);
  }
  // 宛名は、「様」までが判子に掛からない幅で、いちばん大きい整数倍にする
  const name = circle.name;
  const scale = Math.max(3, Math.min(7, Math.floor((room - 64) / width(name))));
  const end = text(name, left, 116 + (112 - scale * 16), scale);
  text('様', end + 16, 116 + 112 - 48, 3);
  rule(252, 4, 8);
  lines.slice(0, 3).forEach((line, i) => {
    text(itemName(items[line.q], line.a), left, 276 + i * 56, 3);
    text(yen(line.yen), right, 276 + i * 56, 3, { right: true });
  });
  rule(448);
  rule(456);
  const after = text('合計', left, 476, 5);
  text(`${count}点`, after + 24, 476 + 32, 3, { ink: 1 });
  text(yen(total), right, 476, 5, { right: true });
  return png(palette, pixels);
}
