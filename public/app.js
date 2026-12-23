// 画面の進行。推論は engine.js、質問とサークルの定義は data/ にある。
//
// 確認用の指定 (URL の ? 以降):
//   seed=数字  質問の出る順を固定する
//   still      動きを止める (画面の撮影とテスト用)

import { buildModel, bill, itemize, survey, rateOf, mulberry32, Game, YES, NO, UNK } from './engine.js';
import { activityKey, makeFinder, proposalName } from './names.js';
import { packShare, postText, itemName, yen, ITEMS } from './share.js';
import { qrPath, QR_SIZE } from './qr.js';
import { unpackTally } from './tally.js';
import * as sound from './sound.js';
import { initAnalytics, trackGuess, trackShare, trackStart, trackUndo, trackVerdict } from './analytics.js';

// 質問と割合の表。画面よりずっと大きいので、別のファイルに分けて裏で読む。表紙はこれを待たない
let data = null;
const stock = import('../data/index.js').then((m) => { data = m; });

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const still = params.has('still') || matchMedia('(prefers-reduced-motion: reduce)').matches;
const rng = params.has('seed') ? mulberry32(Number(params.get('seed'))) : Math.random;
// 飾りに使う乱数。出題の乱数を進めないよう、別に持つ
const decoRng = params.has('seed') ? mulberry32(Number(params.get('seed')) + 101) : Math.random;

// 少ない件数の割合は、当てにならないので出さない。
const MIN_PLAYS = 50;
const MIN_VOTES = 10;
const MODEL_TTL = 5 * 60_000; // /api/model のキャッシュ期間

const LINE = 24; // 印字の1行の高さ
// 1行を送る長さ (ミリ秒)。質問は待たせず、サークル名はもったいぶり、レシートは一気に出す。
const FEED = { ask: 26, name: 58, bill: 25 };
const REWIND = { step: 260, receipt: 840 }; // 1手戻す長さと、会計したレシートごと戻す長さ
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EXIT = 'cubic-bezier(0.5, 0, 1, 0.6)';

const el = {};
for (const id of ['unk', 'shop', 'tray', 'roll', 'paper', 'tape', 'register', 'vfd', 'plu', 'other', 'propose', 'proposal', 'share', 'send', 'save', 'sound', 'about', 'skip']) el[id] = $(id);
el.vfdText = $('vfd-text');
el.vfdNum = $('vfd-num');
el.otherInput = $('other-input');
el.sides = [$('left'), $('right')];
el.sets = [...document.querySelectorAll('.keys')];
el.backs = [...document.querySelectorAll('[data-back]')];

let learned = null;
let refreshAt = 0;
let model;
let game = null;
let playId = '';
let saved = Promise.resolve(false); // いまの遊びを記録できたか。アンケートは、記録が済んでから送る
let voting = Promise.resolve(); // アンケートの送信。前の答えが届いてから次を送る
let busy = false;

// ---- 小さな道具 ----

const wait = (ms) => (still ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));

/** 動きの途中は、押しても受けつけない。外 (テスト) からも、動きが終わったかを見られる。 */
function setBusy(v) {
  busy = v;
  document.documentElement.dataset.busy = v ? '1' : '0';
}

function setScreen(name) {
  el.shop.dataset.screen = name;
}

const setTitle = (label) => { document.title = `${label} | 大学のサークル、偏見で当てます`; };
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** 要素を作る。文字は必ず textContent で入れる。 */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('data-') || key.startsWith('aria-')) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

/** 文節の区切り (|) でだけ折り返す。 */
const phrases = (text) => text.split('|').map((part) => h('span', { class: 'ph' }, part));
const row = (left, right, cls = '') => h('p', { class: `row ${cls}`.trim() }, h('span', {}, left), h('span', {}, right));
const rule = (cls = '') => h('div', { class: `rule ${cls}`.trim() });

/** 表示器。レジからの返事は全部ここに出す。 */
function show(text, num = '') {
  el.vfdText.textContent = text;
  el.vfdNum.textContent = num;
}

function animate(node, frames, options) {
  if (still) return Promise.resolve();
  return node.animate(frames, options).finished.catch(() => {});
}

/** 動き終えた姿のまま中身を入れかえ、元の位置に戻す。入れかえる前の姿は、1コマも見せない。 */
async function animateThen(node, frames, options, swap) {
  if (still) return swap();
  const move = node.animate(frames, { ...options, fill: 'forwards' });
  await move.finished.catch(() => {});
  swap();
  move.cancel();
}

/** 表示器の数字を回す。draw には0から1へ進む値を渡し、false が返ったら止める。読み上げるのは、止まったあとの文だけ。 */
function spin(ms, draw) {
  if (still) return Promise.resolve();
  el.vfd.setAttribute('aria-busy', 'true');
  const start = performance.now();
  return new Promise((done) => {
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      if (draw(t) !== false && t < 1) return void requestAnimationFrame(step);
      el.vfd.removeAttribute('aria-busy');
      done();
    };
    requestAnimationFrame(step);
  });
}

const coarse = matchMedia('(pointer: coarse)').matches;

/**
 * 指先への小さな手ごたえ。Android は振動。iPhone は振動の API が無いので、
 * スイッチ部品を切りかえたときの手ごたえを借りる (iOS 17.4 以降)。
 */
function tick(ms = 6) {
  if (still) return;
  try {
    if (navigator.vibrate) return void navigator.vibrate(ms);
    if (!coarse) return;
    const input = h('input', { type: 'checkbox' });
    input.setAttribute('switch', '');
    const label = h('label', {}, input);
    document.head.append(label);
    label.click();
    label.remove();
  } catch {
    // 手ごたえが無くても遊びは止めない
  }
}

// ---- 紙 ----

/** 1行ずつ、送って止まるをくり返す位置の並び。 */
function lineFeed(distance, lines) {
  const frames = [];
  for (let i = 0; i < lines; i++) {
    frames.push(
      { offset: i / lines, transform: `translateY(${distance * (1 - i / lines)}px)` },
      { offset: (i + 0.7) / lines, transform: `translateY(${distance * (1 - (i + 1) / lines)}px)` },
    );
  }
  frames.push({ offset: 1, transform: 'none' });
  return frames;
}

/**
 * 紙の末尾に印字し、そのぶんだけ口から送り出す。紙の下端はいつも口にあるので、増えた高さだけ下げて戻す。
 * あとで頭から読む清書は、上へ送られた分も捨てない (keep)。
 */
async function print(nodes, ms = FEED.ask, keep = false) {
  const before = el.paper.offsetHeight;
  el.tape.append(...nodes);
  const distance = el.paper.offsetHeight - before;
  if (still || distance <= 0) return keep || prune();
  const lines = Math.max(1, Math.round(distance / LINE));
  sound.feedSound(lines, ms);
  await animate(el.paper, lineFeed(distance, lines), { duration: lines * ms, easing: 'linear' });
  if (!keep) prune();
}

/** 上へ送られて見えなくなった印字を捨てる。紙は下端でそろうので、見えている部分は動かない。 */
function prune() {
  while (el.tape.children.length > 12 && el.tape.firstElementChild.getBoundingClientRect().bottom < -400) el.tape.firstElementChild.remove();
}

/** 口で切って、紙を上へ抜く。次の紙を出せるようにする。 */
async function tear() {
  sound.cutSound();
  tick(10);
  el.paper.classList.add('cut');
  if (el.shop.dataset.screen === 'result' && wide.matches) await setAside();
  else await animate(el.paper, [
    { transform: 'none' },
    { transform: 'translateY(-14px) rotate(-0.6deg)', offset: 0.3 },
    { transform: `translateY(-${el.tray.clientHeight + 80}px) rotate(-3deg)` },
  ], { duration: 300, easing: EXIT });
  el.paper.classList.remove('cut');
  el.roll.hidden = false;
  el.tape.replaceChildren();
  el.paper.querySelector('.stamp')?.remove();
  el.tray.classList.remove('open');
  el.tray.scrollTop = 0;
}

// 広い画面では、レジの左右にもレシートを置ける。はじめは見本で、遊ぶと自分の控えがたまっていく。
const wide = matchMedia('(min-width: 1180px)');
let side = 0;

/** 見本の控えを作って、左右に置く。中身は、典型的な人が遊んだときに本当に出るレシート。 */
function showSamples() {
  const base = buildModel(data);
  for (const place of el.sides) {
    const c = Math.floor(decoRng() * data.CIRCLES.length);
    const sample = new Game(base, decoRng);
    while (sample.state === 'ask') sample.answer(rateOf(base, sample.question, c) >= 0.5 ? YES : NO);
    if (sample.guess !== c) continue;
    sample.confirm(true);
    const circle = data.CIRCLES[c];
    const tape = h('div', { class: 'tape' }, ...receipt(sample, circle, circle.name, true).nodes, rule(), h('p', { class: 'memo' }, ...phrases(circle.memo)));
    const stamp = stampNode(true);
    stamp.hidden = false;
    const kept = h('div', { class: 'kept' }, h('div', { class: 'paper cut' }, tape, stamp));
    place.append(kept);
    tilt(kept);
    shrinkName(tape);
  }
}

function tilt(node) {
  const angle = (decoRng() * 5 - 2.5).toFixed(1);
  node.style.setProperty('--lean', `${angle}deg`);
  return angle;
}

/** 読み終えたレシートを、皿の横へ重ねて置く。 */
async function setAside() {
  const from = el.paper.getBoundingClientRect();
  const copy = el.paper.cloneNode(true);
  copy.removeAttribute('id');
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
  const kept = h('div', { class: 'kept' }, copy);
  const place = el.sides[side++ % 2];
  place.append(kept);
  const angle = tilt(kept);
  const to = kept.getBoundingClientRect();
  el.roll.hidden = true;
  const x = from.left + from.width / 2 - to.left - to.width / 2;
  await animate(kept, [{ transform: `translate(${x}px, ${from.top - to.top}px)` }, { transform: `rotate(${angle}deg)` }], { duration: 420, easing: EASE });
  while (place.children.length > 3) place.firstElementChild.remove();
}

/** 名前を縦倍角で印字する。幅に入らない長さは、プリンターと同じく横だけ縮める。 */
function fitName(node) {
  const text = node.firstElementChild;
  const { paddingLeft, paddingRight } = getComputedStyle(node);
  const scale = Math.min(1, (node.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)) / text.offsetWidth);
  if (scale < 1) text.style.transform = `scaleX(${scale.toFixed(3)})`;
}

// ---- キー ----

/** キーの組を入れかえる。組によって高さが違うときは、レジごと動いて見えるようにする。 */
function setKeys(name) {
  const next = el.sets.find((s) => s.dataset.set === name);
  if (!next.hidden) return;
  const before = el.register.offsetHeight;
  for (const s of el.sets) s.hidden = s !== next;
  const grow = el.register.offsetHeight - before;
  if (still) return;
  const options = { duration: 260, easing: EASE };
  if (grow) {
    el.register.animate([{ transform: `translateY(${grow}px)` }, { transform: 'none' }], options);
    if (!el.tray.classList.contains('open')) el.roll.animate([{ transform: `translateY(${grow}px)` }, { transform: 'none' }], options);
  }
  // 入れかわったキーが、沈んだ所から戻ってくる
  [...next.querySelectorAll('.key')].forEach((key, i) => {
    key.animate([{ transform: 'translateY(6px)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 180, delay: i * 24, easing: EASE, fill: 'backwards' });
  });
}

function release() {
  for (const key of document.querySelectorAll('.key.is-on')) key.classList.remove('is-on');
}

// ---- 質問 ----

const points = () => `${game.answers.length}点`;

/** いま聞く質問を、紙に印字する形にする。 */
function askBlock() {
  const q = data.QUESTIONS[game.question];
  return h('section', { class: 'ask' },
    h('p', { class: 'no' }, `${String(game.number).padStart(2, '0')}`),
    h('h2', { class: 'qtext', id: 'qtext', 'data-q': q.id }, ...phrases(q.q)));
}

function retire(note) {
  const ask = el.tape.querySelector('.ask:not(.asked)');
  if (!ask) return [];
  ask.classList.add('asked');
  ask.querySelector('.qtext').removeAttribute('id');
  return [row(note.name, note.mark, 'item'), rule()];
}

async function startGame() {
  loadLearned();
  model ??= buildModel(data);
  trackStart(Boolean(game));
  game = new Game(model, rng, game?.answers.map((a) => a.q));
  playId = newId();
  steps.length = 0;
  show('お伺いします', points());
  setTitle('お会計中');
  await tear();
  setKeys('answer');
  setScreen('ask');
  dim();
  el.tape.append(h('header', { class: 'mini' }, h('p', { class: 'small' }, '大学のサークル、偏見で当てます')), rule());
  await print([askBlock()], FEED.ask);
  ready();
}

async function answer(key, a) {
  setBusy(true);
  key.classList.add('is-on');
  sound.keySound();
  tick();
  const { k } = data.QUESTIONS[game.question];
  mark(key);
  game.answer(a);
  show('お買い上げ', points());
  // 答えはその場で商品になる。「いいえ」は抜き、「わからない」は時価
  const done = retire({ name: itemName(k, a), mark: a === UNK ? '時価' : '1点' });
  await wait(50);
  release();
  if (game.state === 'ask') {
    await print([...done, askBlock()]);
  } else {
    await print(done);
    await showGuess();
  }
  ready();
}

// ---- 時を戻す ----

const steps = []; // 1手ごとの控え。手を打つ前の画面と、その画面になった時刻を持つ
let since = 0;

/** 手を打つ前の画面を控える。key は、その手で押すキー。 */
function mark(key) {
  const live = el.tape.querySelector('#qtext, #guess');
  steps.push({
    key, live, id: live?.id, tape: [...el.tape.children], at: since,
    set: el.sets.find((s) => !s.hidden).dataset.set, screen: el.shop.dataset.screen, title: document.title, num: el.vfdNum.textContent,
    turn: game.state !== 'giveup', // 正解を教える手は、推論を進めない
  });
}

/** いま押せないキーの刻印をうすくする。 */
function dim() {
  for (const key of el.backs) key.disabled = !steps.length;
  el.unk.disabled = game.state !== 'ask';
}

/** 1手が済んだ。次を受けつける。 */
function ready() {
  since = Date.now();
  dim();
  setBusy(false);
}

/**
 * 1つ前へ戻る。取り消しの行は足さず、時を戻す。印字した物は口へ巻きもどり、うすくなった質問は濃くなり、
 * 表示器の時計は、その画面だった時刻までさかのぼる。
 */
async function onBack() {
  if (busy || !steps.length) return;
  setBusy(true);
  sound.keySound();
  tick();
  const step = steps.pop();
  const { screen } = el.shop.dataset;
  if (step.turn && game.hit !== null) trackUndo(game.hit);
  if (step.turn) game.back();
  if (screen === 'result' || screen === 'teach') takeBack();
  if (step.live) {
    step.live.id = step.id;
    step.live.closest('.ask')?.classList.remove('asked');
  }
  step.key.classList.add('is-on'); // あのとき押したキーは、沈んだところから浮いてくる
  const ms = screen === 'result' ? REWIND.receipt : REWIND.step;
  const now = Date.now();
  sound.rewindSound(ms);
  await Promise.all([
    spin(ms, (t) => show('巻き戻し', clock(now + (step.at - now) * t))),
    screen === 'result' ? unfinish(step) : unprint(step.tape),
  ]);
  setKeys(step.set);
  setScreen(step.screen);
  document.title = step.title;
  show('時を戻しました', step.num);
  release();
  ready();
}

const clock = (time) => new Date(time).toTimeString().slice(0, 8);

/** 1手ぶんの印字を口へ巻きもどす。少し巻きすぎて止まり、文字の位置に合わせて送り直す。 */
async function unprint(tape) {
  // 上へ送って捨てた印字も、紙と一緒に下りてくる
  el.tape.prepend(...tape.filter((node) => !node.isConnected));
  const printed = [...el.tape.children].filter((node) => !tape.includes(node));
  const before = el.paper.offsetHeight;
  for (const node of printed) node.hidden = true;
  const distance = before - el.paper.offsetHeight;
  for (const node of printed) node.hidden = false;
  await animateThen(el.paper, [
    { transform: 'none', easing: 'cubic-bezier(0.5, 0, 0.3, 1)' },
    { transform: `translateY(${distance + 8}px)`, offset: 0.8, easing: 'ease-out' },
    { transform: `translateY(${distance}px)` },
  ], { duration: REWIND.step }, () => el.tape.replaceChildren(...tape));
}

/** 会計を無かったことにする。判が離れ、切ったレシートが口へ戻り、上へ抜けた伝票が下りてくる。 */
async function unfinish({ tape, set }) {
  const stamp = el.paper.querySelector('.stamp');
  const rest = `rotate(${stamp.style.getPropertyValue('--tilt')})`;
  await animate(stamp, [{ opacity: 1, transform: rest }, { opacity: 0, transform: `translate(10px, -28px) ${rest} scale(1.6)` }], { duration: 120, easing: EXIT });
  stamp.remove();
  const from = el.paper.getBoundingClientRect().top;
  el.tray.scrollTop = 0;
  el.tray.classList.remove('open');
  el.paper.classList.remove('cut');
  const to = el.paper.getBoundingClientRect().top;
  await animateThen(el.paper, [
    { transform: `translateY(${from - to}px)` },
    { transform: `translateY(${el.paper.offsetHeight + 8}px)` },
  ], { duration: 420, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' }, () => el.tape.replaceChildren(...tape));
  setKeys(set);
  await animate(el.paper, [
    { transform: `translateY(-${el.tray.clientHeight + 80}px) rotate(-3deg)`, easing: EASE },
    { transform: 'translateY(-14px) rotate(-0.6deg)', offset: 0.7, easing: 'ease-in' },
    { transform: 'none' },
  ], { duration: 300 });
  tick(10);
}

/** もう送った記録を取り消す。この先は、別の番号の回として送る。 */
function takeBack() {
  const pid = playId;
  const sent = saved;
  voting.then(() => sent).then((ok) => ok && fetch('/api/undo', post({ pid }))).catch(() => {});
  playId = newId();
  if (game.state === 'giveup') saved = send({ truth: null });
}

// ---- 会計 ----

/** 「お客様は」で一度止めてから、名前を1行ずつゆっくり出す。 */
async function showGuess() {
  const circle = game.model.circles[game.guess];
  const retry = game.guesses.length > 0;
  setScreen('guess');
  setTitle('お会計');
  show('お会計', points());
  await print([h('p', { class: 'say' }, retry ? 'では、' : 'お客様は、')], FEED.name);
  await wait(retry ? 320 : 560);
  const name = h('h2', { class: 'guess', id: 'guess', 'data-circle': circle.id }, h('span', {}, circle.name));
  el.tape.append(name);
  fitName(name);
  name.remove();
  dim();
  await print([name, h('p', { class: 'say' }, 'でよろしかったでしょうか')], FEED.name);
  trackGuess(retry);
}

async function confirm(key, ok) {
  setBusy(true);
  key.classList.add('is-on');
  sound.keySound();
  tick();
  const { name } = game.model.circles[game.guess];
  mark(key);
  game.confirm(ok);
  trackVerdict(game.hit, game.answers.length);
  $('guess').removeAttribute('id');
  await wait(90);
  release();
  if (ok) {
    const circle = game.model.circles[game.guesses.at(-1)];
    saved = send({ truth: circle.id });
    await finish(circle);
  } else {
    sound.errorSound();
    show('失礼しました', points());
    const cancel = [h('div', { class: 'feed' }), row(name, '取消'), rule()];
    if (game.state === 'ask') {
      await print([...cancel, h('p', { class: 'say' }, 'あと少しだけ、伺います'), h('div', { class: 'feed' }), askBlock()]);
      setScreen('ask');
    } else if (game.state === 'guess') {
      await print(cancel);
      await showGuess();
    } else {
      await showTeach(cancel);
    }
  }
  ready();
}

// ---- レシート ----

/** 清書のレシート。当たりは品目と合計、外れは取り消した会計とご返金を並べる。 */
function receipt({ model: m, answers, guesses, hit }, circle, name, sample = false) {
  const nodes = [
    h('p', { class: 'row small' }, h('span', {}, '大学のサークル、偏見で当てます')),
    h('p', { class: 'row small' }, sample ? h('span', { class: 'inverse' }, '見本') : h('time', {}, stampTime(new Date())), h('span', {}, '担当 偏見')),
    rule(),
    h('p', { class: 'to' }, h('strong', {}, h('span', {}, name)), '様'),
    rule(),
  ];
  if (!hit) {
    nodes.push(...guesses.map((c) => row(m.circles[c].name, '取消')), rule('double'), row('ご返金', '全額', 'total'));
    return { nodes, lines: [], total: 0 };
  }
  const { shown, rest, total } = itemize(bill(m, answers, m.circles.indexOf(circle)));
  nodes.push(...shown.map(({ q, a, yen: price }) => row(itemName(data.QUESTIONS[q].k, a), yen(price), price < 0 ? 'off' : '')));
  if (rest.count > 0) nodes.push(row(`ほか${rest.count}点`, yen(rest.yen), 'rest'));
  nodes.push(rule('double'), h('p', { class: 'row total' }, h('span', {}, '合計 ', h('small', {}, `${answers.length}点`)), h('span', {}, yen(total))));
  return { nodes, lines: shown.filter((line) => line.yen > 0).sort((x, y) => y.yen - x.yen), total };
}

const stampTime = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** 遊び終わり。伝票を抜いて、清書を一気に印字し、切って皿に置き、判を押す。 */
async function finish(circle, { answer = '' } = {}) {
  const hit = game.hit > 0;
  const name = answer || circle?.name || 'ひみつ';
  const { nodes, lines, total } = receipt(game, circle, name);
  const link = prepareShare(circle, lines, total, answer);
  setScreen('print');
  show(hit ? 'ありがとうございます' : 'ご返金いたします');
  await tear();

  const memo = h('p', { class: 'memo', id: 'memo' }, ...phrases(hit ? circle.memo ?? 'またのご来店を、|お待ちしております' : answer || circle ? '覚えておきます。|次は当てます' : 'お客様の勝ちです'));
  const polls = hit ? survey(game.model, game.answers, game.guesses.at(-1), decoRng) : [];
  const tail = [rule(), memo];
  if (polls.length) tail.push(rule(), h('p', { class: 'say' }, 'お客様アンケート'), ...polls.map((q) => poll(q, circle)));
  if (link) tail.push(rule(), h('div', { class: 'qr' }, qrSvg(link), h('p', {}, ...phrases('隣の人も、|どうぞ'))));
  const stamp = stampNode(hit);
  el.paper.append(stamp);

  if (hit) countUp(total, (nodes.length + tail.length) * FEED.bill);
  const all = [...nodes, ...tail];
  el.tape.append(...all);
  shrinkName(el.tape);
  for (const node of all) node.remove();
  await print(all, FEED.bill, true);
  sound.cutSound();
  el.paper.classList.add('cut');
  setKeys('result');
  await layOut();
  setScreen('result');
  setTitle(hit ? `${name}、${points()}で的中` : `${points()}、逃げ切った`);
  await press(stamp);
  if (hit) sound.bellSound();
  show(hit ? '合計' : 'ご返金', hit ? yen(total) : '全額');
}

/** 宛名は、「様」の場所を空けて幅に合わせる。 */
function shrinkName(root) {
  const to = root.querySelector('.to');
  const text = to.querySelector('span');
  const strong = text.parentElement;
  text.style.display = 'inline-block';
  text.style.transformOrigin = '0 50%';
  const room = to.clientWidth - 24;
  const width = text.offsetWidth;
  if (width <= room) return;
  text.style.transform = `scaleX(${(room / width).toFixed(3)})`;
  strong.style.width = `${room}px`;
}

/** 切ったレシートを、皿の上で頭から読める位置に置き直す。 */
async function layOut() {
  const from = el.paper.getBoundingClientRect().top;
  el.tray.classList.add('open');
  el.tray.scrollTop = 0;
  const to = el.paper.getBoundingClientRect().top;
  await animate(el.paper, [{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], { duration: 380, easing: EASE });
}

function countUp(total, ms) {
  if (total <= 0) return;
  spin(ms, (t) => {
    if (el.shop.dataset.screen !== 'print') return false;
    show('合計', yen(Math.round((total * t) / 10) * 10));
  });
}

const svg = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content.firstElementChild;
};
const qrSvg = (link) => svg(`<svg viewBox="0 0 ${QR_SIZE} ${QR_SIZE}" role="img" aria-label="この結果のQRコード" shape-rendering="crispEdges"><path d="${qrPath(link)}"/></svg>`);

function stampNode(hit) {
  return h('img', { class: 'stamp', src: `/stamps/${hit ? 'hit' : 'miss'}.png`, alt: hit ? '毎度あり' : '返金', width: 80, height: 80, hidden: true });
}

/** 判を押す。上から落ちて、紙に当たって少しつぶれ、離れる。当たった瞬間に手ごたえと音を付ける。 */
async function press(node) {
  const tilt = still ? -10 : -14 + Math.random() * 8; // 人が押すので、傾きは毎回すこしちがう
  node.style.setProperty('--tilt', `${tilt.toFixed(1)}deg`);
  await node.decode().catch(() => {}); // 絵が届く前に押さない
  node.hidden = false;
  if (still) return;
  const rest = `rotate(${tilt.toFixed(1)}deg)`;
  const fall = node.animate([
    { opacity: 0, transform: `translate(10px, -28px) rotate(${(tilt - 12).toFixed(1)}deg) scale(1.6)`, easing: 'cubic-bezier(0.6, 0, 1, 0.5)' },
    { opacity: 1, transform: `${rest} scale(0.94)`, offset: 0.4, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
    { opacity: 1, transform: `${rest} scale(1.02)`, offset: 0.72 },
    { opacity: 1, transform: rest },
  ], { duration: 340 });
  await wait(136);
  sound.stampSound();
  tick(18);
  el.tape.animate([{ transform: 'none' }, { transform: 'translateY(3px)', offset: 0.3 }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
  await fall.finished.catch(() => {});
}

// ---- アンケート ----

/** 当たったサークルについて、まだ回答の少ない質問を聞く。答えは次の人の予想に使う。 */
function poll(q, circle) {
  const { id, q: text } = data.QUESTIONS[q];
  const box = (a, label) => h('label', { class: 'box', 'data-vote': a }, h('input', { type: 'radio', name: `poll-${id}`, value: a }),
    svg('<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="16" height="16"/><use href="#i-tick" class="pen"/></svg>'), label);
  const boxes = h('div', { class: 'boxes' }, box(YES, 'はい'), box(NO, 'いいえ'));
  const node = h('fieldset', { class: 'poll', 'data-q': id }, h('legend', {}, data.plain(text)), boxes);
  boxes.addEventListener('change', (e) => {
    const a = Number(e.target.value);
    tick();
    sound.keySound();
    const [yes, no] = learned?.cells?.[id]?.[circle.id] ?? [0, 0];
    const total = yes + no + 1;
    const same = (a === YES ? yes : no) + 1;
    show(total >= MIN_VOTES ? `仲間の${Math.round((same / total) * 100)}%が同意見` : `${total}人目の証言です`);
    vote(id, a, e.target);
  });
  return node;
}

/** 選び直しが先に届かないよう、1つずつ順に送る。送る前に選び直されていたら、その答えは送らない。 */
function vote(q, a, input) {
  const pid = playId;
  const play = saved;
  voting = voting.then(async () => {
    if (input.checked && await play) await fetch('/api/votes', post({ pid, q, a }));
  }).catch(() => {});
}

// ---- 共有 ----

const online = document.documentElement.dataset.api !== 'off' && /^https?:$/.test(location.protocol);

function shareUrl(path, via) {
  const url = new URL(path, location.origin);
  if (via) url.searchParams.set('via', via);
  return url.href;
}

function prepareShare(circle, lines, total, answer) {
  const { hit, guesses, answers } = game;
  const token = packShare({
    hit, slug: circle?.id ?? 'miss', count: answers.length, total,
    items: lines.slice(0, ITEMS).map((line) => ({ ...line, q: data.QUESTIONS[line.q].no })),
  });
  const path = `/r/${token}`;
  const text = postText({
    hit, circle: circle?.name, count: answers.length, total, answer: answer || circle?.name,
    lines: lines.map(({ q, a, yen: price }) => ({ name: itemName(data.QUESTIONS[q].k, a), yen: price })),
    guesses: guesses.map((c) => game.model.circles[c].name),
  });
  const intent = new URL('https://x.com/intent/post');
  intent.searchParams.set('text', online ? `${text}\n${shareUrl(path, 'x')}` : text);
  el.share.href = intent.href;
  el.save.href = `/card/${token}.png`;
  el.save.hidden = !online;
  const native = typeof navigator.share === 'function' && coarse;
  el.send.textContent = native ? '友達に送る' : 'リンクをコピー'; // 刻印
  el.send.onclick = async () => {
    sound.keySound();
    tick();
    const url = shareUrl(path, native ? 'native' : 'copy');
    try {
      if (native) await navigator.share({ text: hit ? `偏見だけで${circle.name}とバレた。そっちも会計してきて` : '偏見レジに勝った。そっちも会計してきて', url });
      else {
        await navigator.clipboard.writeText(url);
        show('コピーしました');
      }
      trackShare(native ? 'native' : 'copy');
    } catch (error) {
      if (error.name === 'AbortError') return;
      showLink(url);
    }
  };
  return online ? shareUrl(path, 'qr') : '';
}

/** コピーの権限が無いときは、レシートの末尾にリンクを選んだ状態で出し、手で写してもらう。 */
function showLink(url) {
  let input = el.tape.querySelector('.link');
  if (!input) {
    input = h('input', { type: 'text', class: 'link', readOnly: true, value: url, 'aria-label': 'この結果のリンク' });
    el.tape.append(input);
  }
  input.focus();
  input.select();
  input.scrollIntoView({ block: 'center' });
  show('この欄からどうぞ');
}

// ---- 正解を教えてもらう ----

let dictionary;
let find;

function updateProposal() {
  const name = proposalName(el.otherInput.value);
  el.propose.checked = false;
  el.proposal.hidden = !online || !name || !dictionary || dictionary.has(activityKey(name)) || Boolean(find(name, true))
    || game.answers.filter(({ a }) => a !== UNK).length < 5;
}

/** 2回外れた。近そうなサークルを、登録済みの商品キーとして並べる。ほかは手で打ってもらう。 */
async function showTeach(cancel) {
  saved = send({ truth: null }); // 正解を教えてもらえなくても、外れたことは記録する
  setScreen('teach');
  setTitle('正しくは');
  el.plu.replaceChildren(...game.shortlist().map((c) => {
    const { id, name } = game.model.circles[c];
    return h('button', { type: 'button', class: 'key key-plu', 'data-truth': id }, h('span', {}, name));
  }));
  el.otherInput.value = '';
  find = makeFinder(game.model.circles, data.NEAR);
  updateProposal();
  if (online && !dictionary) {
    // 正解を尋ねるときだけ照合用の表を取得する。入力途中の文字はサーバーに送らない。
    fetch('/activities.json').then((r) => r.json()).then((keys) => {
      dictionary = new Set(keys);
      updateProposal();
    }).catch(() => {});
  }
  await print([...cancel, h('p', { class: 'say' }, '申し訳ございません'), h('p', { class: 'guess' }, h('span', {}, '正しくは'))]);
  setKeys('teach');
  for (const key of el.plu.children) fitName(key);
  show('商品登録', '');
  await wait(180);
}

/** 正解を教えてもらった (truth が null なら、教えずに終わった)。other は打ちこまれた名前。 */
async function finishMiss(key, truth, other = '') {
  if (busy) return;
  setBusy(true);
  mark(key);
  sound.keySound();
  tick();
  const circle = game.model.circles.find((c) => c.id === truth);
  const answer = other || circle?.name || '';
  const pid = playId;
  if (truth) saved = send({ truth, other, propose: truth === 'other' && el.propose.checked });
  await finish(circle, { answer });
  // 覚えたと言うのは、サーバーで記録できたときだけ。
  if (truth) saved.then((ok) => {
    if (pid !== playId) return;
    show(!ok ? '登録できませんでした' : circle && !other ? '登録しました' : '入荷リストに入れました');
  });
  ready();
}

// ---- 記録 ----

const post = (body) => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true, signal: AbortSignal.timeout(8000),
});

function send({ truth, other = '', propose = false }) {
  if (!online) return Promise.resolve(false);
  // 記録できなくても遊びは止めない
  return fetch('/api/plays', post({
    pid: playId,
    v: data.DATA_VERSION,
    answers: game.answers.map(({ q, a }) => [data.QUESTIONS[q].id, a]),
    guesses: game.guesses.map((c) => game.model.circles[c].id),
    hit: game.hit,
    truth,
    other,
    ...(propose && { propose }),
  })).then((r) => r.ok).catch(() => false);
}

async function loadLearned() {
  if (!online || Date.now() < refreshAt) return;
  refreshAt = Date.now() + MODEL_TTL;
  try {
    const res = await fetch('/api/model', { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error('model');
    const next = unpackTally(await res.json());
    if (!next?.circles || !next.cells || !Array.isArray(next.additions) || ![next.hit1, next.hit2, next.miss].every(Number.isSafeInteger)) throw new Error('invalid model');
    await stock;
    model = buildModel(data, next);
    learned = next;
    // 最初のタップは集計を待たせない。1問目に答えるまでは、表示中の質問を残して集計だけ反映できる。
    if (game?.state === 'ask' && !game.answers.length) game.model = model;
    // みんなが教えて棚に並んだサークル。遊び方の紙に、新しい順に載せる
    const arrivals = next.additions.slice(-4).reverse().map((c) => c.name.replace(/サークル$/, ''));
    $('arrivals').hidden = !arrivals.length;
    $('arrivals').textContent = `新入荷は、${arrivals.join('、')}`;
    const decided = next.hit1 + next.hit2 + next.miss;
    if (!game && decided >= MIN_PLAYS) show(`会計${decided.toLocaleString('ja-JP')}人`, `的中${Math.round(((next.hit1 + next.hit2) / decided) * 100)}%`);
  } catch {
    refreshAt = 0; // 前回の集計で遊び続け、次に始めるときにもう一度取りに行く。
  }
}

// ---- はじめ ----

/** 表紙のレシートに、偏見の品目を並べる。遊び方の説明の代わりになる。 */
function fillCover() {
  const root = $('sample');
  if (root.children.length) return; // 共有された表紙では、前の客の品目を Worker が印字している
  const pool = COVER_ITEMS.split('|'); // 組み立てのときに、看板の偏見の品名を入れる (scripts/lib/assets.mjs の coverItems)
  const picked = new Set();
  while (picked.size < Math.min(6, pool.length)) picked.add(Math.floor(decoRng() * pool.length));
  root.append(...[...picked].map((i) => {
    const a = decoRng() < 0.7 ? YES : NO;
    return row(itemName(pool[i], a), '1点');
  }), rule('double'), h('p', { class: 'row total' }, h('span', {}, '合計'), h('span', {}, 'あなた')));
}

function init() {
  if (still) document.documentElement.classList.add('still');
  $('clock').textContent = stampTime(new Date());
  fillCover();

  const start = async () => {
    if (busy) return;
    setBusy(true);
    sound.keySound();
    tick();
    if (!data) show('少々お待ちください');
    try {
      await stock;
    } catch {
      return location.reload(); // 途中で切れた読みこみは、ページごとやり直す
    }
    await startGame();
  };
  $('start').addEventListener('click', start);
  $('again').addEventListener('click', start);
  for (const link of [el.share, el.save]) link.addEventListener('click', () => { sound.keySound(); tick(); });
  el.share.addEventListener('click', () => trackShare('x'));
  el.save.addEventListener('click', () => {
    show('領収書をお渡しします');
    trackShare('image');
  });
  el.sound.addEventListener('click', () => {
    const on = !sound.soundOn();
    sound.setSound(on);
    sound.keySound();
    tick();
    el.sound.setAttribute('aria-checked', on);
  });
  // はい、いいえ、わからないは、質問への答えにも、会計が合っているかの答えにも使う
  const respond = (key) => {
    if (!key || busy || !game) return;
    const a = Number(key.dataset.a);
    if (game.state === 'ask') answer(key, a);
    else if (game.state === 'guess' && a !== UNK) confirm(key, a === YES);
  };
  document.querySelector('[data-set="answer"]').addEventListener('click', (e) => respond(e.target.closest('[data-a]')));
  for (const key of el.backs) key.addEventListener('click', onBack);
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || el.about.open || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const a = { ArrowLeft: 1, ArrowRight: 0, ArrowDown: -1 }[e.key];
    if (a !== undefined) respond(document.querySelector(`[data-set="answer"] [data-a="${a}"]`));
    else if (e.key === 'Backspace') onBack();
  });
  el.plu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-truth]');
    if (b) finishMiss(b, b.dataset.truth);
  });
  el.otherInput.addEventListener('input', updateProposal);
  el.other.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = [...el.otherInput.value.trim()].slice(0, data.OTHER_MAX).join('');
    if (!text) return void el.otherInput.focus();
    el.otherInput.blur();
    // 近いサークルがいくつかある名前は、回答にいちばん合うものとして受けとる。
    const found = el.propose.checked ? null : find(text);
    const circle = found ? game.candidates().find((c) => found.ids.includes(c)) : undefined;
    const key = el.other.querySelector('[type="submit"]');
    if (circle === undefined) finishMiss(key, 'other', text);
    else finishMiss(key, game.model.circles[circle].id, !found.same || dictionary?.has(activityKey(text)) ? text : '');
  });
  el.skip.addEventListener('click', () => finishMiss(el.skip, null));
  $('about-open').addEventListener('click', () => {
    sound.keySound();
    el.about.showModal();
  });
  $('about-start').addEventListener('click', () => {
    el.about.close();
    start();
  });
  el.about.addEventListener('click', (e) => { if (e.target === el.about) el.about.close(); });
  // iOS は、タッチの受け手が無いと :active (押したときの沈み) が付かない
  document.addEventListener('touchstart', () => {}, { passive: true });

  if (wide.matches) Promise.all([stock, document.fonts.ready]).then(showSamples, () => {});
  stock.catch(() => show('つながりません', 'もう1度'));
  loadLearned();
  setBusy(true);
  // 開いた瞬間に、店名入りのレシートが口から出てくる
  document.fonts.ready.then(async () => {
    document.fonts.load("16px 'ReceiptMore'").catch(() => {}); // 質問の字は、はじめの画面が出たあとに読む
    const height = el.paper.offsetHeight;
    const lines = Math.round(height / LINE);
    const from = $('sample').dataset.hit;
    if (from) shrinkName(el.tape);
    await animate(el.paper, lineFeed(height, lines), { duration: lines * 30, easing: 'linear' });
    if (!from) return;
    const stamp = stampNode(from !== '0');
    el.tape.querySelector('.to').append(stamp);
    await press(stamp);
  });
  setBusy(false);
  // 読めない共有リンクの案内ページは数えない
  initAnalytics(location.pathname === '/' ? 'home' : $('sample').dataset.hit && 'shared');
}

init();
