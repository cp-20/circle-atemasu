// 集計のうち、いちばん大きい「質問 × サークル」の表の詰め方。Worker が保存と配信に、画面が読みこみに使う。
//
// 遊びが増えると9万ますを超える。サークルの id をくり返すと D1 の1行の上限 (2MB) に近づくので、
// サークルは columns の番号で指し、質問ごとに [番号, はい, いいえ, 番号, はい, いいえ, ...] と並べる。

/** { [質問id]: { [サークルid]: [はい, いいえ] } } を詰める。 */
export function packCells(cells) {
  const columns = [];
  const at = new Map();
  const packed = {};
  for (const [q, row] of Object.entries(cells)) {
    const out = (packed[q] = []);
    for (const [id, [yes, no]] of Object.entries(row)) {
      if (!at.has(id)) at.set(id, columns.push(id) - 1);
      out.push(at.get(id), yes, no);
    }
  }
  return { columns, cells: packed };
}

/** 保存した集計を、cells を引ける形にして返す。元の値は変えない。 */
export function unpackTally(tally) {
  const { columns = [], ...rest } = tally;
  const cells = {};
  for (const [q, row] of Object.entries(tally.cells ?? {})) {
    const out = (cells[q] = {});
    for (let i = 0; i + 2 < row.length; i += 3) if (columns[row[i]] !== undefined) out[columns[row[i]]] = [row[i + 1], row[i + 2]];
  }
  return { ...rest, cells };
}
