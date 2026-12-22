// 的中率の模擬実験。
//   node scripts/simulate.mjs            表の作成に使っていない、仮想のサークル経験者に遊ばせる
//   node scripts/simulate.mjs --learn    割合がずれた世界で、回答が集まると的中率がどう変わるかを見る
import { evaluate, learn } from './lib/sim.mjs';

const pct = (v) => (v * 100).toFixed(1).padStart(5) + '%';
const line = (label, r) => console.log(`${label}  1回目 ${pct(r.hit1)}  2回目まで ${pct(r.hit)}  平均${r.questions.toFixed(1)}問  毒 ${r.edge.toFixed(1)} (出だし ${r.opening.toFixed(1)})  (${r.n}回)`);

if (process.argv.includes('--learn')) learn({ onRound: (r) => line(`${String(r.plays).padStart(6)}回分を学んだあと`, r) });
else for (const slip of [0, 0.03, 0.05, 0.1]) line(`答えの誤り${String(slip * 100).padStart(2)}%`, evaluate({ slip }));
