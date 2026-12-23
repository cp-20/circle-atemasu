// 遊びの記録、レシートのアンケートへの答え、記録の取り消しを受けとる。
import catalog from '#catalog';
import { LIMITS } from '../public/engine.js';
import { json } from './http.js';
import { RECORDED_IDS, validId } from './ids.js';
import { communityId, suggestedName } from './learned.js';

const PID = /^[0-9a-f]{32}$/;
const MAX_BODY = 4096;
const MAX_ANSWERS = LIMITS.maxQ + LIMITS.extraQ;
export const MAX_VOTES = 3; // 1回の遊びに付くアンケートの数
export const MAX_VOTE_ROWS = 30; // 選び直しも含めて残す行の数

/** 受け取った内容を検査し、保存する形にして返す。おかしければ null。 */
export function parsePlay(b) {
  if (!b || typeof b !== 'object') return null;
  if (typeof b.pid !== 'string' || !PID.test(b.pid)) return null;
  if (typeof b.v !== 'string' || !/^[\w.-]{1,20}$/.test(b.v)) return null;

  if (!Array.isArray(b.answers) || b.answers.length < LIMITS.minQ || b.answers.length > MAX_ANSWERS) return null;
  const seen = new Set();
  for (const item of b.answers) {
    if (!Array.isArray(item) || item.length !== 2) return null;
    const [qid, a] = item;
    if (!RECORDED_IDS.has(qid) || seen.has(qid)) return null;
    if (a !== 1 && a !== 0 && a !== -1) return null;
    seen.add(qid);
  }

  if (!Array.isArray(b.guesses) || b.guesses.length < 1 || b.guesses.length > 2) return null;
  if (!b.guesses.every(validId) || new Set(b.guesses).size !== b.guesses.length) return null;
  const [g1, g2 = null] = b.guesses;

  const truth = b.truth ?? null;
  let other = null;
  if (b.hit === 1) {
    if (g2 !== null || truth !== g1) return null;
  } else if (b.hit === 2) {
    if (g2 === null || truth !== g2) return null;
  } else if (b.hit === 0) {
    if (g2 === null) return null;
    // 打ちこまれた名前。制御文字を除き、入力欄と同じ字数に切る
    const typed = typeof b.other === 'string' ? [...b.other.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, catalog.OTHER_MAX).join('') : '';
    if (truth === 'other') {
      if (!typed) return null;
      other = typed;
    } else if (truth !== null) {
      if (!validId(truth) || truth === g1 || truth === g2) return null;
      // 収録していない名前を、近いサークルとして受けとったとき (ハンドボール → バスケ)。もとの名前も残す
      other = typed || null;
    }
  } else {
    return null;
  }

  const proposal = b.propose === true && truth === 'other' && b.answers.filter(([, a]) => a !== -1).length >= LIMITS.minQ - 1
    ? suggestedName(other) : null;
  return { pid: b.pid, v: b.v, answers: JSON.stringify(b.answers), n: b.answers.length, g1, g2, truth, other, hit: b.hit, proposal };
}

/** 本文を読む。形がおかしいか、同じ送り元から続けて届いたら、返す応答を error に入れる。 */
async function readBody(request, env) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return { error: json({ error: 'content-type' }, 415) };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: json({ error: 'too large' }, 413) };
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: json({ error: 'json' }, 400) };
  }
  // 送り元のアドレスは、この判定にだけ使い、保存しない
  if (env.LIMIT) {
    const { success } = await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
    if (!success) return { error: json({ error: 'slow down' }, 429) };
  }
  return { body };
}

export async function postPlay(request, env) {
  const { body, error } = await readBody(request, env);
  if (error) return error;
  const play = parsePlay(body);
  if (!play) return json({ error: 'invalid' }, 400);

  const ids = [...new Set([play.g1, play.g2, play.truth].filter(communityId))];
  if (ids.length) {
    const active = await env.DB.prepare(`SELECT count(*) AS n FROM community_circles WHERE enabled = 1 AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids.map((id) => Number(id.slice(1)))).first();
    if (active.n !== ids.length) return json({ error: 'invalid' }, 400);
  }

  // 同じ pid の記録を書きかえられるのは、外れたあとに正解を教わったときだけ。
  // もう数えた回なら、正解の保存と同時に訂正の番号を割り当てる。
  const conflict = play.hit === 0 && play.truth !== null
    ? `UPDATE SET truth = excluded.truth, truth_other = excluded.truth_other, suggested_name = excluded.suggested_name,
         correction_id = CASE WHEN plays.id <= (SELECT last_play_id FROM snapshot WHERE id = 1)
           THEN (SELECT COALESCE(MAX(correction_id), 0) + 1 FROM plays WHERE correction_id IS NOT NULL) END
       WHERE plays.hit = 0 AND plays.truth IS NULL
         AND plays.g1 = excluded.g1 AND plays.g2 = excluded.g2 AND plays.answers = excluded.answers`
    : 'NOTHING';
  await env.DB.prepare(
    `INSERT INTO plays (pid, v, answers, n, g1, g2, truth, truth_other, hit, suggested_name)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
     ON CONFLICT (pid) DO ${conflict}`,
  ).bind(play.pid, play.v, play.answers, play.n, play.g1, play.g2, play.truth, play.other, play.hit, play.proposal).run();
  return json({ ok: true });
}

/**
 * 会計のあとに1つ前へ戻ったら、その記録を消す (アンケートの答えも一緒に消える)。
 * もう数えた記録は消さない。集計から引けないまま行だけが消えると、数え直したときに結果が変わる。
 */
export async function postUndo(request, env) {
  const { body: b, error } = await readBody(request, env);
  if (error) return error;
  if (typeof b?.pid !== 'string' || !PID.test(b.pid)) return json({ error: 'invalid' }, 400);
  const gone = await env.DB.prepare('DELETE FROM plays WHERE pid = ?1 AND id > (SELECT last_play_id FROM snapshot WHERE id = 1)').bind(b.pid).run();
  return json({ ok: gone.meta.changes > 0 });
}

/** アンケートは、当たった遊びにだけ、まだ聞いていない質問を3つまで付けられる。選び直したら、新しい行を足す。 */
export async function postVote(request, env) {
  const { body: b, error } = await readBody(request, env);
  if (error) return error;
  if (typeof b?.pid !== 'string' || !PID.test(b.pid) || !RECORDED_IDS.has(b.q) || (b.a !== 0 && b.a !== 1)) return json({ error: 'invalid' }, 400);
  const saved = await env.DB.prepare(
    `INSERT INTO votes (play_id, q, a)
     SELECT id, ?2, ?3 FROM plays WHERE pid = ?1 AND hit > 0
       AND NOT EXISTS (SELECT 1 FROM json_each(plays.answers) WHERE json_extract(value, '$[0]') = ?2)
       AND (SELECT count(DISTINCT q) FROM votes WHERE play_id = plays.id AND q <> ?2) < ${MAX_VOTES}
       AND (SELECT count(*) FROM votes WHERE play_id = plays.id) < ${MAX_VOTE_ROWS}
       AND ?3 IS NOT (SELECT a FROM votes WHERE play_id = plays.id AND q = ?2 ORDER BY id DESC LIMIT 1)`,
  ).bind(b.pid, b.q, b.a).run();
  return json({ ok: saved.meta.changes > 0 });
}
