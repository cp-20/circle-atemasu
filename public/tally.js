// 集計のうち大きい2つの表 (質問 × サークル、予想 × 正解) の詰め方。Worker が保存と配信に、画面が読みこみに使う。
//
// ますは100万近くあり、JSON の数の並びのままでは、D1 の1行の上限 (2MB) を超える。サークルの名前も番号も書かず、
// 行ごとに columns の順で数を並べた文字列にする。70 未満の数は1字。答えの無いサークルは、続く数を SKIP の後に書いて飛ばす。

const SIGNS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).filter((s) => s !== '"' && s !== '\\');
const LAST = 70; // この数より小さければ、その字で終わる
const MORE = SIGNS.length - LAST - 1; // 続きのある字は、この数を1桁とする
const SKIP = SIGNS.at(-1);
const VALUE = new Map(SIGNS.map((s, i) => [s, i]));

function write(v) {
  let out = '';
  for (; v >= LAST; v = Math.floor(v / MORE)) out += SIGNS[LAST + (v % MORE)];
  return out + SIGNS[v];
}

/** { [行]: { [サークルid]: [数, ...] } } を詰める。どのますも、数は同じ個数。 */
export function packTable(table) {
  const columns = [...new Set(Object.values(table).flatMap(Object.keys))];
  const rows = {};
  for (const [key, row] of Object.entries(table)) {
    let out = '', skipped = 0;
    for (const id of columns) {
      if (!row[id]) {
        skipped++;
        continue;
      }
      if (skipped) out += SKIP + write(skipped);
      skipped = 0;
      for (const v of row[id]) out += write(v);
    }
    rows[key] = out;
  }
  return { columns, rows };
}

/** 詰めた表を戻す。width は、1ますにある数の個数。 */
export function unpackTable({ columns = [], rows = {} } = {}, width) {
  const table = {};
  for (const [key, text] of Object.entries(rows)) {
    const row = (table[key] = {});
    let i = 0;
    const read = () => {
      for (let v = 0, unit = 1; ; unit *= MORE) {
        const sign = VALUE.get(text[i++]);
        if (sign === undefined) throw new Error('途中で切れた集計');
        if (sign < LAST) return v + sign * unit;
        v += (sign - LAST) * unit;
      }
    };
    for (let c = 0; i < text.length; c++) {
      if (text[i] === SKIP) {
        i++;
        c += read();
      }
      row[columns[c]] = Array.from({ length: width }, read);
    }
  }
  return table;
}

const eachCell = (table, f) => Object.fromEntries(Object.entries(table).map(([key, row]) => [key, Object.fromEntries(Object.entries(row).map(([id, v]) => [id, f(v)]))]));

/** 集計を、保存と配信に使う形にする。 */
export const packTally = ({ cells, mistakes, ...rest }) => ({ ...rest, cells: packTable(cells), mistakes: packTable(eachCell(mistakes, (n) => [n])) });

/** 配られた集計を、cells と mistakes を引ける形に戻す。元の値は変えない。 */
export const unpackTally = ({ cells, mistakes, ...rest }) => ({ ...rest, cells: unpackTable(cells, 2), mistakes: eachCell(unpackTable(mistakes, 1), ([n]) => n) });
