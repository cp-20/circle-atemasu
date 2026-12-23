// 記録を数え上げて snapshot に書き、ブラウザに配る。
import { packTally, unpackTally } from '../public/tally.js';
import { CIRCLE_IDS, QUESTION_IDS } from './ids.js';
import { additions, aggregationInputs, candidateFor, communityId } from './learned.js';

const SETTLE_MS = 120_000; // 正解が届くのと、1つ前へ戻って取り消されるのを待つ時間。これより新しい記録は、次の回に数える
const BATCH = 2000;
const MAX_BATCHES = 10;
const TALLY_VERSION = 3; // 数え方、詰め方、名前の対応を変えたら上げ、保存済みの記録を読み直す

/**
 * n: 数えた遊びの数。hit1 / hit2 / miss: 1回目で的中、2回目で的中、外れ。
 * circles: { [サークルid]: [正解がそのサークルだった回数, うち的中した回数] }
 * cells: { [質問id]: { [サークルid]: [はい, いいえ] } }  正解が分かった遊びと、当たった遊びのアンケート
 * responses: { [質問id]: [○か×, △] }  正解が分からなかった回も含む
 * mistakes: { [予想したサークルid]: { [正解のサークルid]: 取り違えた回数 } }
 * additions: [{ id, name, near }]  収録外から入荷したサークル
 */
export const emptyTally = () => ({ n: 0, hit1: 0, hit2: 0, miss: 0, circles: {}, cells: {}, responses: {}, mistakes: {}, additions: [] });

function recordedAnswers(row) {
  try {
    // 消した質問と、記録の壊れた回答は学習に混ぜない
    return JSON.parse(row.answers).filter(([qid, a]) => QUESTION_IDS.has(qid) && (a === 1 || a === 0 || a === -1));
  } catch {
    return [];
  }
}

export function addToTally(tally, row, community = new Map()) {
  tally.n++;
  if (row.hit === 1) tally.hit1++;
  else if (row.hit === 2) tally.hit2++;
  else tally.miss++;
  const answers = recordedAnswers(row);
  for (const [qid, a] of answers) (tally.responses[qid] ??= [0, 0])[a === -1 ? 1 : 0]++;
  if (row.truth) learnTruth(tally, row, community, answers);
}

/** この遊びを、どのサークルの記録として数えるか。候補に無い名前なら null。 */
function circleOf(row, community) {
  const added = community.get(row.suggested_name) ?? community.get(row.truth)
    ?? (row.truth_other ? candidateFor(row.truth_other) : null) ?? additions.get(row.truth);
  return added ?? (CIRCLE_IDS.has(row.truth) ? { id: row.truth } : null);
}

function countAnswer(tally, qid, id, a, n = 1) {
  ((tally.cells[qid] ??= {})[id] ??= [0, 0])[a === 1 ? 0 : 1] += n;
}

// 正解だけが遅れて届いたときは、遊びの回数や質問の答えやすさを数え直さない。
function learnTruth(tally, row, community, answers) {
  const circle = circleOf(row, community);
  if (!circle) return;
  const { id } = circle;
  if (circle.near && !tally.circles[id]) tally.additions.push(circle);
  const counts = (tally.circles[id] ??= [0, 0]);
  counts[0]++;
  if (row.hit > 0) counts[1]++;
  for (const raw of [row.g1, row.g2]) {
    const guess = community.get(raw)?.id ?? raw;
    if (guess === id || (!CIRCLE_IDS.has(guess) && !community.has(guess))) continue;
    const wrong = (tally.mistakes[guess] ??= {});
    wrong[id] = (wrong[id] ?? 0) + 1;
  }
  for (const [qid, a] of answers) if (a !== -1) countAnswer(tally, qid, id, a);
}

/**
 * 保存する文字列にする。D1 の1行の上限 (2MB) を超えるなら、答えの少ないますから、収まるまで落とす。
 * 質問 × サークルのますは100万を超えるので、全部が埋まると詰めても収まらない。答えが少ないますは、落としても割合がほとんど変わらない。
 */
export function writeSnapshot(tally, limit = 1_900_000) {
  const bytes = (text) => new TextEncoder().encode(text).length;
  let body = JSON.stringify(packTally(tally));
  for (let size; (size = bytes(body)) > limit; body = JSON.stringify(packTally(tally))) {
    const cells = Object.entries(tally.cells).flatMap(([q, row]) => Object.entries(row).map(([id, [yes, no]]) => ({ q, id, n: yes + no })));
    if (!cells.length) break;
    cells.sort((a, b) => a.n - b.n);
    for (const { q, id } of cells.slice(0, Math.ceil(cells.length * (1.02 - limit / size)))) delete tally.cells[q][id];
  }
  return body;
}

function readSnapshot(body) {
  try {
    return body ? unpackTally(JSON.parse(body)) : null;
  } catch {
    return null;
  }
}

/** 新しい遊び、あとから届いた正解、アンケートを snapshot に足す。処理した件数を返す。 */
export async function aggregate(env, now = Date.now()) {
  const before = new Date(now - SETTLE_MS).toISOString();
  const { snap, community } = await aggregationInputs(env.DB, before);
  const previous = snap.last_play_id && readSnapshot(snap.body);
  const registry = [...community.keys()].filter(communityId).join(',');
  const resume = Boolean(previous) && previous.version === TALLY_VERSION && previous.registry === registry;
  if (!snap.pending && !snap.corrections && !snap.votes && (resume || !snap.last_play_id)) return 0;
  const tally = resume ? previous : { ...emptyTally(), version: TALLY_VERSION, registry };
  const start = resume ? snap.last_play_id : 0;
  let last = start;
  let corrected = snap.last_correction_id;
  let voted = resume ? snap.last_vote_id : 0;
  let added = 0;
  let unanswered = 0;
  // 途中から続けるときだけ、すでに数えた範囲に届いた正解を別に読む。先頭から数え直すときは、最新の正解を読むので済んでいる。
  if (resume && snap.corrections) {
    const rows = await env.DB.prepare(
      'SELECT correction_id, answers, g1, g2, truth, truth_other, suggested_name, hit FROM plays WHERE correction_id > ?1 ORDER BY correction_id LIMIT ?2',
    ).bind(corrected, BATCH).raw();
    for (const [id, answers, g1, g2, truth, truth_other, suggested_name, hit] of rows) {
      const row = { answers, g1, g2, truth, truth_other, suggested_name, hit };
      learnTruth(tally, row, community, recordedAnswers(row));
      corrected = id;
    }
    added += rows.length;
  }
  for (let i = 0; (!resume || snap.pending) && i < MAX_BATCHES; i++) {
    const rows = await env.DB.prepare(
      'SELECT id, answers, g1, g2, truth, truth_other, suggested_name, hit FROM plays WHERE id > ?1 AND created_at < ?2 ORDER BY id LIMIT ?3',
    ).bind(last, before, BATCH).raw();
    for (const [id, answers, g1, g2, truth, truth_other, suggested_name, hit] of rows) {
      if (truth === null) unanswered++;
      addToTally(tally, { answers, g1, g2, truth, truth_other, suggested_name, hit }, community);
      last = id;
    }
    added += rows.length;
    if (rows.length < BATCH) break;
  }
  for (let i = 0; (!resume || snap.votes) && i < MAX_BATCHES; i++) {
    // アンケートは、当たったサークルの割合にだけ足す。選び直した答えなら、1つ前の答えを引く。
    // まだ数えていない遊びは取り消されるかもしれないので、その遊びへの答えが出てきたら、続きは次の回に回す
    const rows = await env.DB.prepare(
      `SELECT v.id, v.q, v.a, p.truth, (SELECT a FROM votes WHERE play_id = v.play_id AND q = v.q AND id < v.id ORDER BY id DESC LIMIT 1)
       FROM votes v JOIN plays p ON p.id = v.play_id
       WHERE v.id > ?1 AND v.id < COALESCE((SELECT MIN(id) FROM votes WHERE play_id > ?3), 9e15) ORDER BY v.id LIMIT ?2`,
    ).bind(voted, BATCH, last).raw();
    for (const [id, q, a, truth, before] of rows) {
      const circle = QUESTION_IDS.has(q) && circleOf({ truth }, community);
      if (circle) {
        if (before !== null) countAnswer(tally, q, circle.id, before, -1);
        countAnswer(tally, q, circle.id, a);
      }
      voted = id;
    }
    added += rows.length;
    if (rows.length < BATCH) break;
  }
  if (!added) return 0;
  tally.at = new Date(now).toISOString();
  // 今回読んだ外れに、読んだ後で正解が届いていることがある。正解は空から確定にしか変わらないので、
  // 保存と同時に空のままの件数を照合し、減っていたら進めずに次の回で読み直す。
  const saved = await env.DB.prepare(
    `UPDATE snapshot SET last_play_id = ?1, updated_at = ?2, body = ?3, last_vote_id = ?10,
       last_correction_id = COALESCE(?8, (SELECT MAX(correction_id) FROM plays WHERE correction_id IS NOT NULL), 0)
     WHERE id = 1 AND last_play_id = ?4 AND last_correction_id = ?9 AND last_vote_id = ?11 AND (?5 = 0 OR ?5 = (
       SELECT COUNT(*) FROM plays WHERE id > ?6 AND id <= ?1 AND truth IS NULL AND created_at < ?7
     ))`,
  ).bind(last, tally.at, writeSnapshot(tally), snap.last_play_id, unanswered, start, before,
    resume ? corrected : null, snap.last_correction_id, voted, snap.last_vote_id).run();
  return saved.meta.changes ? added : 0;
}

export async function getModel(request, env, ctx) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL('/api/model?v=' + TALLY_VERSION, request.url).href);
  const cached = await cache?.match(key);
  if (cached) return cached;
  // 今の版の JSON は、Worker で展開せずにそのまま返す
  const row = await env.DB.prepare(`SELECT body, CASE WHEN json_valid(body) THEN json_extract(body, '$.version') END AS version FROM snapshot WHERE id = 1`).first();
  let body = row?.body;
  if (row?.version !== TALLY_VERSION) {
    // 数え方を変えた直後は、数え直しが済むまで全体の成績だけを返す
    const { n = 0, hit1 = 0, hit2 = 0, miss = 0 } = readSnapshot(body) ?? {};
    body = JSON.stringify(packTally({ ...emptyTally(), n, hit1, hit2, miss }));
  }
  const res = new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-robots-tag': 'noindex' },
  });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
