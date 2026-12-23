// 推論、会計、遊びの進行。DOM に触らないので、ブラウザ・Node のテスト・シミュレーションで同じものを使う。
//
// 単純ベイズ。サークルごとの事前確率に、各回答の尤度 (そのサークルの人が「はい」と答える割合) を掛ける。
// 次の質問は、答えを聞くと候補を絞れるもの (期待情報利得が大きいもの) の中から、直前の話題と見込みをもとに選ぶ。

export const YES = 1;
export const NO = 0;
export const UNK = -1;

export const LIMITS = {
  minQ: 6, // これより少ない質問では会計しない
  maxQ: 25, // 1回目の会計までの上限
  extraQ: 5, // 外れたあとに足す質問の上限
  stopAt: 0.95, // 1番手の確率がこれを超えたら会計する
  retryAt: 0.97, // 1度外した後は、残った1番手がほぼ確実になるまで続ける
  opening: 3, // 出だしの問数。笑える偏見を広く選ぶ。答えの見えやすい質問は出さない
  plainEdge: 4, // 毒がこの強さの質問を基準に、強い物ほど優先して出す (点数に、比を掛ける。出だしは比の2乗)
  hotUntil: 8, // この問数までは毒を優先したまま。その後は少しずつ弱めて
  coolAt: 20, // この問数からは毒を見ず、残る候補を絞れるかどうかだけで選ぶ (最後まで優先すると当たりにくい。docs/evaluation.md)
  openBreadth: 0.4, // 出だしの質問は、いちばん良い質問のこの割合までの中から選ぶ (毎回同じ出だしにしない)
  breadth: 0.94, // 出だしの後は、いちばん良い質問のこの割合までの中から選ぶ
  offRate: 0.5, // 遊びごとに控えに回す質問の割合。広く効く質問が毎回出るのを防ぐ
  offWeight: 0.2, // 控えに回した質問の点数に掛ける値
  leadAt: 0.18, // 1番手を有力候補とみて、よく取り違える相手との違いを確かめ始める
  minGain: 0.004, // これより絞れない質問しか残っていなければ打ち切る (ビット)
  decisive: 0.08, // これ以上絞れる質問が残っているうちは、確率が高くても会計しない (ビット)
  sure: 0.99, // 1番手の確率がこれを超えたら、確かめの質問も省く
};

// 押しまちがいや、割合の表の見落としのぶん。どちらの答えも最低これだけは残す。
const NOISE = 0.03;
// 質問同士は独立ではない (飲み会が好きなら二次会も好き)。独立とみなした証拠の重みを、この割合に割り引く。
const TRUST = 0.8;
// 何にでも「はい」と言う人も、厳密に考えて「いいえ」が多い人もいる。答え方の癖を3通り仮定し、サークルと一緒に推し量る。
// LEAN は、癖のある人の「はい」の出やすさのずれ (対数オッズ)。STYLES は [ずれの向き, 見込み]。
const LEAN = 1.2;
const STYLES = [[0, 0.5], [1, 0.25], [-1, 0.25]];
// 人数の少ないサークルを早々に候補から消さないように、人数比を弱めて使う (1回目、追加のあと、正解を聞くとき)。
const priorPower = (misses) => [0.45, 0.5, 1][misses] ?? 1;
// 実測値と、はじめに置いた割合を混ぜるときの、置いた割合の重み (回答の件数に換算)。
const CELL_WEIGHT = 20;
const PRIOR_WEIGHT = 400;
// 入荷したサークルが借りる割合の刻み (1をこの数に分ける)。
const BORROW_STEPS = 200;

/** 種から決まる乱数。テストと画面確認で同じ進行を再現するために使う。 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const count = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const clamp = (v) => Math.max(NOISE, Math.min(1 - NOISE, v));
const entropy = (v) => -v * Math.log2(v) - (1 - v) * Math.log2(1 - v);

/**
 * 定義と、集まった回答の集計 (あれば) から、推論に使う表を作る。
 * learned は Worker の集計。古い集計にない項目は、回答がまだないものとして扱う。
 */
export function buildModel({ CIRCLES: base, QUESTIONS }, learned = null) {
  // 入荷したサークルは、既存の添字を変えず末尾に足す。
  const extra = (learned?.additions ?? []).filter((c) => count(learned.circles?.[c.id]?.[0]));
  const templates = extra.map((c) => base.flatMap((b, i) => (c.near.includes(b.id) ? [i] : [])));
  const everyone = base.map((_, i) => i);
  const circles = extra.length ? base.concat(extra) : base;
  const C = circles.length;
  const Q = QUESTIONS.length;

  // 具体的な経験に「はい」なら前提も「はい」、前提に「いいえ」なら具体的な経験も「いいえ」。逆は決めつけない。
  const implied = [new Map(), new Map()];
  const at = new Map(QUESTIONS.map((q, i) => [q.id, i]));
  QUESTIONS.forEach(({ implies }, q) => {
    const general = at.get(implies);
    if (general === undefined) return;
    implied[YES].set(q, [general]);
    if (!implied[NO].has(general)) implied[NO].set(general, []);
    implied[NO].get(general).push(q);
  });

  const seen = circles.map((c) => count(learned?.circles?.[c.id]?.[0]));
  const seenTotal = seen.reduce((a, b) => a + b, 0);
  const priorSum = base.reduce((a, c) => a + c.prior, 0);
  const prior = circles.map((c, i) => (PRIOR_WEIGHT * ((c.prior ?? 0) / priorSum) + seen[i]) / (PRIOR_WEIGHT + seenTotal));

  // このサークルと予想したうち、実際にはどのサークルだったか。数件の取り違えには引きずられないようにする。
  const index = new Map(circles.map((c, i) => [c.id, i]));
  const mistakes = circles.map(({ id }) => {
    const wrong = Object.entries(learned?.mistakes?.[id] ?? {}).filter(([other, n]) => other !== id && index.has(other) && count(n));
    const total = CELL_WEIGHT + count(learned?.circles?.[id]?.[1]) + wrong.reduce((sum, [, n]) => sum + n, 0);
    return wrong.map(([other, n]) => [index.get(other), n / total]);
  });

  // ますは100万近くあるが、はじめに置いた割合は数十通りしかない。ますには番号だけを置き、対数などの計算結果は番号ごとの表から引く。
  const cell = new Uint32Array(Q * C);
  const learnedCells = Object.values(learned?.cells ?? {}).reduce((sum, row) => sum + Object.keys(row).length, 0);
  const rows = new Set(QUESTIONS.flatMap((q) => [...new Set(q.p)])).size + learnedCells + (extra.length ? BORROW_STEPS + 1 : 0);
  const column = () => new Float64Array(rows);
  const table = { p: column(), h: column(), weight: column(), styles: STYLES.map(([lean, share]) => ({ lean: lean * LEAN, log: Math.log(share), yes: column(), no: column() })) };
  let used = 0;
  /** この割合と、その裏付けになっている回答の数 weight (はじめの値を含む) を表に足し、番号を返す。 */
  const enter = (rate, weight) => {
    const v = clamp(rate);
    table.p[used] = v;
    table.h[used] = entropy(v);
    table.weight[used] = weight;
    for (const { lean, yes, no } of table.styles) {
      const said = lean ? clamp(1 / (1 + ((1 - v) / v) * Math.exp(-lean))) : v;
      yes[used] = Math.log(said) * TRUST;
      no[used] = Math.log(1 - said) * TRUST;
    }
    return used++;
  };
  /** 同じ割合を2度計算しない。 */
  const once = (known, rate, weight) => {
    let id = known.get(rate);
    if (id === undefined) known.set(rate, id = enter(rate, weight));
    return id;
  };
  const initial = new Map(), borrowed = new Map();
  const answerRate = new Float64Array(Q);
  QUESTIONS.forEach((q, qi) => {
    const offset = qi * C;
    const responses = learned?.responses?.[q.id];
    const answered = CELL_WEIGHT + count(responses?.[0]);
    answerRate[qi] = answered / (answered + count(responses?.[1]));
    for (let c = 0; c < base.length; c++) cell[offset + c] = once(initial, q.p[c], CELL_WEIGHT);
    const cells = learned?.cells?.[q.id];
    // 回答の集まったますだけ、はじめの割合と実測を混ぜた値に置きかえる
    const mix = (c, id, rate, trust) => {
      const y = count(cells?.[id]?.[0]), n = count(cells?.[id]?.[1]);
      if (y + n) cell[offset + c] = enter((trust * rate + y) / (trust + y + n), trust + y + n);
    };
    for (const id in cells) {
      const c = index.get(id);
      if (c < base.length) mix(c, id, q.p[c], CELL_WEIGHT);
    }
    for (let c = base.length; c < C; c++) {
      // 入荷したばかりのサークルは、似たサークルの学習後の平均を、回答2件分だけ借りる。
      const near = templates[c - base.length];
      const group = near.length ? near : everyone;
      const mean = group.reduce((sum, i) => sum + table.p[cell[offset + i]], 0) / group.length;
      const rate = Math.round(mean * BORROW_STEPS) / BORROW_STEPS;
      cell[offset + c] = once(borrowed, rate, 2);
      mix(c, circles[c].id, rate, 2);
    }
  });

  const groups = new Map();
  QUESTIONS.forEach(({ x }, i) => x && groups.set(x, [...(groups.get(x) ?? []), i]));
  const siblings = QUESTIONS.map(({ x }) => groups.get(x) ?? []);
  const appeal = Float64Array.from(QUESTIONS, ({ edge }) => edge / LIMITS.plainEdge);
  return { circles, questions: QUESTIONS, C, Q, appeal, prior, logPrior: prior.map(Math.log), cell, table, answerRate, mistakes, implied, siblings };
}

/** そのサークルの人が、その質問に「はい」と答える割合。 */
export const rateOf = ({ C, cell, table }, q, c) => table.p[cell[q * C + c]];

/** answers: [{ q: 質問の番号, a: YES | NO | UNK }]。excluded: 外れと分かったサークルの番号。 */
export function posterior(model, answers, excluded = [], power = 1) {
  const { C, logPrior, cell, table } = model;
  const styles = table.styles.map(({ log, yes, no }) => {
    const lp = Float64Array.from(logPrior, (v) => v * power + log);
    for (const { q, a } of answers) {
      if (a === UNK) continue;
      const row = a === YES ? yes : no;
      const off = q * C;
      for (let c = 0; c < C; c++) lp[c] += row[cell[off + c]];
    }
    for (const c of excluded) lp[c] = -Infinity;
    return lp;
  });
  const max = styles.reduce((a, lp) => lp.reduce((x, y) => Math.max(x, y), a), -Infinity);
  const post = new Float64Array(C);
  let sum = 0;
  for (const lp of styles) for (let c = 0; c < C; c++) {
    const v = Math.exp(lp[c] - max);
    post[c] += v;
    sum += v;
  }
  for (let c = 0; c < C; c++) post[c] /= sum;
  return post;
}

export function argmax(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[best]) best = i;
  return best;
}

// 出題のときだけ、今の有力候補とよく取り違えたサークルを重く見て、両者の違いを確かめる。
// 見込みに比例して最大2倍まで。判定用の確率は変えない。
function comparison(model, post) {
  const lead = argmax(post);
  const rivals = model.mistakes[lead];
  if (post[lead] < LIMITS.leadAt || !rivals.length) return post;
  const weights = post.slice();
  let total = 1;
  for (const [i, rate] of rivals) {
    const extra = Math.max(0, Math.min(post[i] * rate, post[lead] - post[i]));
    weights[i] += extra;
    total += extra;
  }
  return weights.map((v) => v / total);
}

/** もう聞いた質問と、答えの決まった質問に印を付ける。 */
function settled(model, answers) {
  const skip = new Uint8Array(model.Q);
  for (const { q, a } of answers) {
    skip[q] = 1;
    if (a === UNK) continue;
    for (const other of model.siblings[q]) skip[other] = 1;
    for (const other of model.implied[a].get(q) ?? []) skip[other] = 1;
  }
  return skip;
}

/** 質問ごとの期待情報利得を求める。 */
function eachChoice(model, post, answers, visit) {
  const { C, Q, cell, table: { p, h }, answerRate } = model;
  const weights = comparison(model, post);
  // 見込みの無い候補を先に落とす。順位には影響しない大きさまで。
  const live = Int32Array.from({ length: C }, (_, c) => c).filter((c) => weights[c] > 1e-5);
  const weight = Float64Array.from(live, (c) => weights[c]);
  const mass = weight.reduce((a, b) => a + b, 0);
  const skip = settled(model, answers);
  for (let q = 0; q < Q; q++) {
    if (skip[q]) continue;
    const off = q * C;
    let py = 0, conditional = 0;
    for (let k = 0; k < live.length; k++) {
      const w = weight[k], i = cell[off + live[k]];
      py += w * p[i];
      conditional += w * h[i];
    }
    // △のときは候補を絞れないので、○か×をもらえる割合を掛ける。
    visit(q, Math.max(0, entropy(py / mass) - conditional / mass) * answerRate[q], py / mass);
  }
}

/** 出題前の素点。テストや集計で、話題による調整とは別に比較できる。 */
export function rankQuestions(model, post, answers) {
  const out = [];
  eachChoice(model, post, answers, (q, gain, py) => out.push({ q, gain, py, score: gain * model.appeal[q] }));
  return out.sort((a, b) => b.score - a.score);
}

/**
 * 次の質問を選ぶ。1問目は大学サークルの看板の偏見。出だしは笑える物を広く選び、その後は、残る候補をいちばん絞れる物を選ぶ。
 * 「らしいこと」を優先して聞くと、もう分かったことの確かめが増えて的中率が下がる (docs/evaluation.md)。
 */
function pickQuestion({ model, answers, rng, recent, off }, post, sharp = false) {
  const opening = answers.length < LIMITS.opening;
  const topicOf = (answer) => answer && model.questions[answer.q].topic;
  const last = answers.at(-1);
  // 同じ話題は2問まで。続けて「いいえ」のときも話題を変える。
  const stale = last && (topicOf(answers.at(-2)) === topicOf(last) || (last.a === NO && answers.at(-2)?.a === NO)) ? topicOf(last) : null;
  const minGain = answers.length < LIMITS.minQ ? 0 : LIMITS.minGain;
  const { hotUntil, coolAt } = LIMITS;
  const heat = opening ? 2 : Math.min(1, Math.max(0, (coolAt - answers.length) / (coolAt - hotUntil)));
  const scored = [];
  eachChoice(model, post, answers, (q, gain) => {
    const { topic, direct, hook } = model.questions[q];
    if (gain < minGain || (opening && direct) || (!last && !hook) || topic === stale) return;
    // 最後の確かめと追加の質問は、残る候補の区別だけを考える。
    let score = gain;
    if (!sharp) score *= model.appeal[q] ** heat;
    // 「もう一度」の出だしは変える。後半はそのサークルの決め手をもう一度聞けるようにする。
    if (!sharp && recent.has(q)) score *= opening ? 0.3 : 0.8;
    if (!sharp && off[q]) score *= LIMITS.offWeight;
    scored.push({ q, gain, score });
  });
  if (!scored.length) return { q: -1, gain: 0 };
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a));
  if (sharp) return best;
  // 1問目は看板の偏見の中から、ほぼ均等に選ぶ。
  const [breadth, power] = !last ? [LIMITS.openBreadth, 0.6] : opening ? [LIMITS.openBreadth, 1.5] : [LIMITS.breadth, 3];
  const cutoff = best.score * breadth;
  const pool = scored.filter((s) => s.score >= cutoff);
  let t = rng() * pool.reduce((sum, s) => sum + s.score ** power, 0);
  return pool.find((s) => (t -= s.score ** power) <= 0) ?? best;
}

// ---- 会計 ----

/** 証拠1ビットの値段。 */
const YEN = 130;

/**
 * 会計。1行の値段は、その答えが「このサークルらしい」証拠としてどれだけ効いたか。
 * ふつうの人の答えと比べた見込みの比 (ビット) に単価を掛け、10円単位にする。
 * らしくない答えはマイナス (値引き) になり、合計がそのまま、その人の典型度になる。
 * 「わからない」は時価 (yen が null) で、合計に入れない。
 */
export function bill(model, answers, circle) {
  const { prior } = model;
  const crowd = prior.map((v) => v ** 0.45);
  const mass = crowd.reduce((a, b) => a + b, 0);
  const lines = answers.map(({ q, a }) => {
    if (a === UNK) return { q, a, yen: null };
    const yes = crowd.reduce((sum, w, c) => sum + w * rateOf(model, q, c), 0) / mass;
    const own = rateOf(model, q, circle);
    const bits = a === YES ? Math.log2(own / yes) : Math.log2((1 - own) / (1 - yes));
    return { q, a, yen: Math.round((bits * YEN) / 10) * 10 };
  });
  return { lines, total: lines.reduce((sum, { yen }) => sum + (yen ?? 0), 0) };
}

/**
 * レシートに印字する行を選ぶ。効いた順に k 行までと、いちばん大きい値引きを1行。残りは1行にまとめる。
 * 並びは聞いた順のまま。
 */
export function itemize({ lines, total }, k = 6) {
  const order = lines.map((line, i) => ({ ...line, i })).filter(({ yen }) => yen !== null);
  const up = order.filter(({ yen }) => yen > 0).sort((a, b) => b.yen - a.yen).slice(0, k);
  const off = order.filter(({ yen }) => yen < 0).sort((a, b) => a.yen - b.yen).slice(0, 1);
  const shown = [...up.sort((a, b) => a.i - b.i), ...off];
  const rest = lines.length - shown.length;
  return { shown, rest: { count: rest, yen: total - shown.reduce((sum, { yen }) => sum + yen, 0) }, total, count: lines.length };
}

/**
 * アンケートに出す質問。当たったサークルについて、裏付けの少ない割合と、割れている割合を優先する。
 * 同じ人にもう聞いたことと、答えの決まったことは聞かない。
 */
export function survey(model, answers, circle, rng, k = 3) {
  const { C, cell, table, prior, questions, appeal } = model;
  const skip = settled(model, answers);
  const crowd = (q) => {
    let sum = 0;
    for (let c = 0; c < C; c++) sum += prior[c] * rateOf(model, q, c);
    return sum;
  };
  const scored = [];
  for (let q = 0; q < model.Q; q++) {
    if (skip[q]) continue;
    const i = cell[q * C + circle];
    const own = table.p[i];
    // ほかのサークルと差が付きそうな質問ほど、確かめる価値がある。「はい」が見込めないことばかりは聞かない。
    const apart = Math.abs(own - crowd(q));
    scored.push({ q, score: ((table.h[i] + 0.15) * (apart + 0.1) * (0.35 + own)) / Math.sqrt(table.weight[i]) * (0.7 + 0.6 * rng()) * appeal[q] });
  }
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const { q } of scored) {
    if (picked.length >= k) break;
    if (picked.some((other) => questions[other].topic === questions[q].topic || (questions[q].x && questions[other].x === questions[q].x))) continue;
    picked.push(q);
  }
  return picked;
}

/**
 * 1回の遊びの進行。
 * state: 'ask' (question を出している) → 'guess' (guess を告げている) → 'done' (当たり) / 'giveup' (2回外れ)
 */
export class Game {
  constructor(model, rng = Math.random, recent = []) {
    this.model = model;
    this.rng = rng;
    this.recent = new Set(recent);
    this.off = Uint8Array.from({ length: model.Q }, () => rng() < LIMITS.offRate);
    this.answers = [];
    this.guesses = [];
    this.phase = 1; // 2 は、1度外したあとの追加の質問
    this.phaseStart = 0; // この段階の最初の回答の位置
    this.past = []; // 1手ごとの控え。戻るときに使う
    this.state = 'ask';
    this.question = pickQuestion(this, this.post()).q;
    this.guess = -1;
  }

  post() {
    return posterior(this.model, this.answers, this.guesses, priorPower(this.guesses.length));
  }

  /** まだ告げていないサークルを、見込みの高い順に並べる。 */
  candidates() {
    const post = this.post();
    return [...post.keys()].filter((c) => !this.guesses.includes(c)).sort((a, b) => post[b] - post[a] || a - b);
  }

  /** 正解を聞くときに、キーとして出すサークル。見込みの高い順に、合わせて cover に届くまで選ぶ。 */
  shortlist({ min = 4, max = 6, cover = 0.9 } = {}) {
    const post = this.post();
    const list = [];
    let mass = 0;
    for (const c of this.candidates()) {
      if (list.length >= max || (list.length >= min && mass >= cover)) break;
      list.push(c);
      mass += post[c];
    }
    return list;
  }

  /** いま何問目か (1始まり)。 */
  get number() {
    return this.answers.length + 1;
  }

  get canBack() {
    return this.past.length > 0;
  }

  /** 手を打つ前の状態を控える。answers と guesses は足すだけなので、長さで戻せる。 */
  #mark() {
    const { state, question, guess, phase, phaseStart } = this;
    this.past.push({ state, question, guess, phase, phaseStart, answered: this.answers.length, guessed: this.guesses.length });
  }

  answer(a) {
    if (this.state !== 'ask') throw new Error('not asking');
    this.#mark();
    this.answers.push({ q: this.question, a });
    this.#advance();
  }

  /** 直前の1手 (質問か会計への答え) を無かったことにする。会計のあとでも、外れたあとでも戻れる。 */
  back() {
    if (!this.canBack) return false;
    const { answered, guessed, ...before } = this.past.pop();
    Object.assign(this, before);
    this.answers.length = answered;
    this.guesses.length = guessed;
    return true;
  }

  #advance() {
    const post = this.post();
    const top = post[argmax(post)];
    const n = this.answers.length;
    let next = -1;
    if (this.phase === 1) {
      if (n < LIMITS.maxQ && !(n >= LIMITS.minQ && top >= LIMITS.sure)) {
        const likely = top >= LIMITS.stopAt;
        const pick = pickQuestion(this, post, likely);
        // ほぼ決まっていても、少ないサークルと区別できる質問が残っていれば、それを聞いてから会計する
        if (n < LIMITS.minQ || !likely || pick.gain >= LIMITS.decisive) next = pick.q;
      }
    } else if (top < LIMITS.retryAt && n - this.phaseStart < LIMITS.extraQ) {
      next = pickQuestion(this, post, true).q;
    }
    if (next < 0) {
      this.state = 'guess';
      this.guess = argmax(post);
      this.question = -1;
    } else {
      this.question = next;
    }
  }

  /** 告げたサークルが当たりかどうかを受け取る。 */
  confirm(ok) {
    if (this.state !== 'guess') throw new Error('not guessing');
    this.#mark();
    this.guesses.push(this.guess);
    if (ok) return void (this.state = 'done');
    if (this.guesses.length >= 2) return void (this.state = 'giveup');
    this.phase = 2;
    this.phaseStart = this.answers.length;
    this.state = 'ask';
    this.guess = -1;
    this.#advance();
  }

  /** 的中: 1 (1回目) / 2 (追加のあと)。外れ: 0。まだ決まっていなければ null。 */
  get hit() {
    if (this.state === 'done') return this.guesses.length;
    return this.state === 'giveup' ? 0 : null;
  }
}
