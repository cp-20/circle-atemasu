// 集計のうち、いちばん大きい「質問 × サークル」の表の詰め方。Worker が保存と配信に、画面が読みこみに使う。
//
// 遊びが増えると27万ますを超え、D1 の1行の上限 (2MB) に近づく。サークルの名前も番号も書かず、質問ごとに、
// columns の順で [はい, いいえ, はい, いいえ, ...] と並べる。回答の無いサークルは、続く数を負の数1つで表して飛ばす。

/** { [質問id]: { [サークルid]: [はい, いいえ] } } を詰める。 */
export function packCells(cells) {
  const columns = [...new Set(Object.values(cells).flatMap(Object.keys))];
  const rows = {};
  for (const [q, row] of Object.entries(cells)) {
    const out = (rows[q] = []);
    let skipped = 0;
    for (const id of columns) {
      if (!row[id]) {
        skipped++;
        continue;
      }
      if (skipped) out.push(-skipped);
      skipped = 0;
      out.push(...row[id]);
    }
  }
  return { columns, rows };
}

/** 保存した集計を、cells を引ける形にして返す。元の値は変えない。 */
export function unpackTally(tally) {
  const { columns = [], rows = {}, ...rest } = tally;
  const cells = {};
  for (const [q, row] of Object.entries(rows)) {
    const out = (cells[q] = {});
    for (let i = 0, c = 0; i < row.length;) {
      if (row[i] < 0) c -= row[i++];
      else out[columns[c++]] = [row[i++], row[i++]];
    }
  }
  return { ...rest, cells };
}
