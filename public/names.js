// 打ちこまれたサークルの名前を、収録しているサークルに結びつける。
// 大学ごとに呼び方がちがうので、書き方をそろえ、前後のことばを外し、それでも無ければ近いサークルを候補にあげる。

const OLD_KANJI = { 劍: '剣', 藝: '芸', 筝: '箏', 學: '学', 體: '体', 圍: '囲', 將: '将', 棊: '棋', 繪: '絵', 畫: '画', 寫: '写', 眞: '真', 樂: '楽', 鐵: '鉄', 會: '会', 聲: '声', 榮: '栄', 藏: '蔵', 彈: '弾' };
const SMALL_KANA = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ッ: 'ツ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' };
const V_SOUND = { ヴァ: 'バ', ヴィ: 'ビ', ヴェ: 'ベ', ヴォ: 'ボ', ヴ: 'ブ' };

/** 書き方のちがいをそろえる (全角と半角、ひらがなとカタカナ、長音、小さいかな、記号、旧字)。 */
export function fold(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/ヴ[ァィェォ]?/g, (c) => V_SOUND[c] ?? 'ブ')
    .replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => SMALL_KANA[c])
    .replace(/[^0-9a-z\u30a1-\u30fa\u3005\u3400-\u9fff]/g, '')
    .replace(/./g, (c) => OLD_KANJI[c] ?? c);
}

// 前後に付くことば。fold() を通したあとの形で比べる
const AFFIX = (words) => words.split(' ').map(fold);
const PREFIXES = AFFIX('元 旧 男女 男子 女子 男 女 大学 大学の 大学では 大学時代は 学生 体育会 体育会系 硬式 軟式 準硬式 競技 インカレ 公認 非公認');
const SUFFIXES = AFFIX('部 クラブ 同好会 愛好会 研究会 研究部 研究班 研究同好会 研究 サークル チーム 班 団 隊 会 局 系 系サークル 委員会 委員 係 部員 所属 出身 男子 女子 '
  + 'マネージャー マネ でした です だった だよ に入ってた に入っていた に入ってました に入っていました にいた にいました をやってた をやっていた をしてた をしていた');
// 大学や学部の名前。「琉球大学医学部水泳部」は水泳部のことで、医療のサークルではない
const HOST = /^.+?(?:大学|学部|キヤンパス)(?=..)/;
const SPLIT = /[()[\]{}<>「」『』【】/|,、。;:=→兼&+]/;

const TAIL = /(?:系?サークル|同好会|愛好会|研究会|クラブ|部)$/u;

// 途中に出てきた短い名前で別のサークルにまとめないように、照合には活動名全体を使う。
export function activityKey(input) {
  const text = input?.normalize('NFKC').trim();
  if (!text || !/^[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}ーa-zA-Z0-9]+$/u.test(text)) return '';
  return fold(text.replace(TAIL, ''));
}

const BANNED = ('大学 学院 高校 学校 学部 学科 早稲田 慶応 慶應 東大 京大 市立 県立 都立 私立 国立 先生 教授 株式会社 住所 連絡 電話 名前 勧誘 宣伝 マルチ '
  + '死ネ シネシネ 殺ス バカ 馬鹿 ウンコ セツクス ヤリサ チンコ マンコ エロ 風俗 強姦 レイプ 痴漢 薬物 大麻 イジメ 自殺 差別 教団 真理教 朝鮮人 池沼').split(' ').map(fold);

// 辞書にない名前の候補。団体の固有名に見える物、人名だけに見える短い漢字列、連絡先や文は候補にしない。
export function proposalName(input) {
  const text = input.normalize('NFKC').trim();
  const base = text.replace(TAIL, '');
  if (!/^[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}ー]{2,10}$/u.test(base)) return '';
  const key = fold(base);
  if (!/[^ー].*[^ー]/u.test(base) || /(..?)\1\1/.test(key) || /(?:クン|サン|チヤン)$/.test(key) || BANNED.some((word) => key.includes(word))) return '';
  if (/^\p{sc=Han}{2,4}$/u.test(base) && !/(研究|楽|球|道|術|科学|技|学|芸|操|劇|舞|走|泳|競技|棋|画|詩|酒|茶|食|旅|写真|映像|工作|工房|制作|創作|開発|文化|活動|観察|鑑賞|演奏|支援|交流|巡り|機|車|船|合戦|鉄砲|飛行|料理|菓子|温泉|団子|麺|人形|玩具|模型|鑑定|相撲|登山|釣魚|昆虫|植物|動物|化石|鉱物|言語|語|史|論|学習|教育|福祉|観光|放送|新聞|報道|広告|経営|経済|法律|政治)$/.test(base)) return '';
  return base + 'サークル';
}

/** そのサークルを指す名前の一覧 (名前と別の呼び名)。 */
export function nameKeys(circle) {
  const names = [circle.name, circle.name.replace(TAIL, ''), ...(circle.aliases ?? [])];
  return [...new Set(names.map(fold))];
}

function tablesOf(circles, nearRows) {
  const same = new Map();
  for (const [index, circle] of circles.entries()) for (const key of nameKeys(circle)) same.set(key, [index]);
  const near = new Map();
  for (const [names, ids] of nearRows) {
    const list = ids.split(' ').map((id) => circles.findIndex((c) => c.id === id));
    for (const name of names.split(' ')) near.set(fold(name), list);
  }
  // 文の中から探すときに使う名前。短いかなだけの名前や英字だけの名前は、ほかのことばの一部と区別がつかない。
  // 「部」まで含めた名前も除く (「囲碁将棋部」の中の「将棋部」を、近いサークルの「囲碁将棋」より先に拾ってしまう)
  const full = new Set(circles.map((circle) => fold(circle.name)).filter((name) => name.endsWith('部')));
  const findable = (key) => !/^[0-9a-z]+$/.test(key) && !full.has(key) && key.length >= (/^[\u30a1-\u30fa]+$/.test(key) ? 3 : 2);
  const inside = [...same, ...near].filter(([key]) => findable(key)).map(([key, list]) => ({ key, list, same: same.has(key) }));
  return { same, near, inside };
}

/** 前後のことばを外した形を、外した数の少ない順に並べる。 */
function variants(text) {
  const out = new Set([text]);
  for (const v of out) {
    out.add(v.replace(HOST, ''));
    for (const s of SUFFIXES) if (v.length > s.length && v.endsWith(s)) out.add(v.slice(0, -s.length));
    for (const p of PREFIXES) if (v.length > p.length && v.startsWith(p)) out.add(v.slice(p.length));
  }
  return [...out];
}

/**
 * 打ちこまれた名前からサークルを探す関数を作る。circles はサークルの一覧、nearRows は近いサークルの表 (data/ の CIRCLES と NEAR)。
 * 返す関数は、名前を受けとって { ids, same } を返す。ids は circles の添字。
 * same が true なら、そのサークルの名前か別の呼び名 (ids は1つ)。
 * false なら収録していない名前で、ids は近いサークルの候補。どれにするかは、呼ぶ側が回答から決める。
 * exactOnly なら、文中の部分一致と近いサークルは探さない。
 * @returns {(text: string, exactOnly?: boolean) => { ids: number[], same: boolean } | null}
 */
export function makeFinder(circles, nearRows) {
  let tables;
  return (text, exactOnly = false) => {
    const { same, near, inside } = (tables ??= tablesOf(circles, nearRows));
    const whole = fold(text);
    // かっこや区切りの外に書いた名前を先に読む
    const parts = [...new Set([whole, ...text.normalize('NFKC').split(SPLIT).map(fold)])].filter(Boolean);
    const forms = parts.flatMap(variants);
    const exact = (table) => table.get(forms.find((form) => table.has(form)));
    const union = (entries) => [...new Set(entries.flatMap(({ list }) => list))];

    // 1. 収録している名前そのもの
    const named = exact(same);
    if (named) return { ids: named, same: true };
    if (exactOnly) return null;
    // 2. 文の中に入っている名前。長い名前の中にある短い名前 (ハンドベルの「ハンド」) は数えない
    const hits = inside.filter(({ key }) => whole.includes(key));
    const alone = hits.filter(({ key }) => !hits.some((other) => other.key.length > key.length && other.key.includes(key)));
    const known = union(alone.filter((entry) => entry.same));
    if (known.length) return { ids: known, same: known.length === 1 };
    // 3. 近いサークルのある名前
    const close = exact(near) ?? union(alone);
    return close.length ? { ids: close, same: false } : null;
  };
}
