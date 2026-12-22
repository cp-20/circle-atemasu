// 収録外の名前と、投稿から入荷したサークルの照合。
import catalog from '#catalog';
import { activityKey, makeFinder, proposalName } from '../public/names.js';

const initial = new Map(catalog.CIRCLES.map((c) => [c.id, c]));
const find = makeFinder(catalog.CIRCLES, catalog.NEAR);
export const additions = new Map(catalog.additions.map((c) => [c.id, c]));
const byName = new Map(catalog.byName.map(([key, id]) => [key, additions.get(id)]));

/** 近いサークルの分かっている収録外の名前。 */
export const candidateFor = (input) => byName.get(activityKey(input));
export const activityKeys = () => [...byName.keys()];

/** 公開の候補にする名前。辞書にある名前と、公開に向かない名前は null。 */
export function suggestedName(input) {
  const name = proposalName(input);
  return name && !candidateFor(name) && !find(name, true) ? name : null;
}

export const communityId = (id) => typeof id === 'string' && /^u[1-9]\d{0,9}$/.test(id);

// 入荷した名前が、あとで初期の収録に入ることがある。そのときは収録したほうにまとめる。
function definition({ id, name }) {
  const found = find(name, true);
  return found ? catalog.CIRCLES[found.ids[0]] : { id: 'u' + id, name, near: [] };
}

export async function circleById(db, id) {
  if (!communityId(id)) return additions.get(id) ?? initial.get(id) ?? null;
  const row = await db.prepare('SELECT id, name FROM community_circles WHERE id = ?1 AND enabled = 1').bind(Number(id.slice(1))).first();
  return row && definition(row);
}

/** 同じ名前を、ちがう答え方の3人が教えたら入荷する。止めた名前は自動では戻さない。 */
export const PROMOTE_AT = 3;

/** 集計を始めるときの状態。入荷の判定と、入荷済みの一覧も同じトランザクションで読む。 */
export async function aggregationInputs(db, before) {
  const [snapshot, , circles] = await db.batch([
    // 追加分がないときに必要なのは、数え直しの要否を決める2項目だけ
    db.prepare(`SELECT last_play_id, last_correction_id, last_vote_id, pending, corrections, votes, CASE
        WHEN last_play_id = 0 THEN NULL
        WHEN pending OR corrections OR votes THEN body
        WHEN json_valid(body) THEN json_object('version', json_extract(body, '$.version'), 'registry', json_extract(body, '$.registry'))
        END AS body
      FROM (SELECT last_play_id, last_correction_id, last_vote_id, body,
        EXISTS (SELECT 1 FROM plays WHERE id > snapshot.last_play_id AND created_at < ?1) AS pending,
        EXISTS (SELECT 1 FROM plays WHERE correction_id > snapshot.last_correction_id) AS corrections,
        EXISTS (SELECT 1 FROM votes WHERE id > snapshot.last_vote_id) AS votes
        FROM snapshot WHERE id = 1)`).bind(before),
    db.prepare(`INSERT OR IGNORE INTO community_circles (name)
      SELECT suggested_name FROM plays WHERE suggested_name IS NOT NULL AND created_at < ?1
      GROUP BY suggested_name HAVING COUNT(DISTINCT answers) >= ${PROMOTE_AT}`).bind(before),
    db.prepare('SELECT id, name FROM community_circles WHERE enabled = 1 ORDER BY id'),
  ]);
  const community = new Map();
  for (const row of circles.results) {
    const circle = definition(row);
    community.set('u' + row.id, circle);
    community.set(row.name, circle);
  }
  return { snap: snapshot.results[0], community };
}
