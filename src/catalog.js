// Worker が使う表。割合や質問の文は要らないので、名前の照合と共有ページに要る分だけを抜き出す。
// Node のテストはこの定義を直接使い、Wrangler はビルド時に書き出した JSON を読む。
import { CIRCLES, NEAR, QUESTIONS, OTHER_MAX } from '../data/index.js';
import { fold, nameKeys } from '../public/names.js';

const known = new Set(CIRCLES.flatMap(nameKeys));

// 収録していないが近いサークルのある名前。誰かが正解として教えたら、次の集計から独立した候補になる。
const additions = [];
const byName = [];
for (const [names, near] of NEAR) {
  for (const word of names.split(' ')) {
    if (known.has(fold(word))) continue;
    const name = /[会団]$|スタッフ$/.test(word) ? word : word + 'サークル';
    additions.push({ id: 'near:' + word, name, near: near.split(' ') });
    byName.push([fold(word), 'near:' + word]);
  }
}

export default {
  CIRCLES: CIRCLES.map(({ id, name, aliases }) => ({ id, name, aliases })),
  NEAR, OTHER_MAX, additions, byName,
  questionIds: QUESTIONS.map((q) => q.id),
  items: QUESTIONS.map((q) => q.k),
};
