// GA4 のプロパティを、public/analytics.js が送る内容に合わせて作る、直す。何度走らせても同じ結果になる。
//
//   node scripts/ga-setup.mjs
//
// gcloud の利用者に、鍵の無いサービスアカウント ga-admin@cp20-platform の roles/iam.serviceAccountTokenCreator が要る。
// 出力された測定 ID を public/analytics.js の ID に入れる。
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ACCOUNT = 'accounts/193988026';
const NAME = '大学のサークル、偏見で当てます';
const HOST = 'circle.cp20.dev';

export const DIMENSIONS = {
  entry_point: ['Entry point', 'home or shared. Where the visitor entered the game.'],
  share_via: ['Share source', 'Link from X, native share, clipboard, the QR code on a receipt, or an untagged link.'],
  play_type: ['Play type', 'first or replay in this page visit.'],
  guess_stage: ['Guess stage', 'first or retry prediction.'],
  game_outcome: ['Game outcome', 'hit, retry_hit or miss after two attempts.'],
  share_action: ['Share action', 'compose opens a draft, handoff opens a share target, copy copies a link, save downloads the receipt image.'],
};
export const METRICS = {
  question_count: ['Questions answered', 'Number of questions in a finished game.', 'STANDARD'],
  play_seconds: ['Play seconds', 'Seconds from first question to final verdict in a finished game.', 'SECONDS'],
};
export const KEY_EVENTS = ['game_complete', 'shared_play'];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = execFileSync('gcloud', ['auth', 'print-access-token', '--impersonate-service-account=ga-admin@cp20-platform.iam.gserviceaccount.com',
    '--scopes=https://www.googleapis.com/auth/analytics.edit', '--verbosity=error'], { encoding: 'utf8' }).trim();
  const api = async (method, path, body) => {
    const res = await fetch(`https://analyticsadmin.googleapis.com/${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, 'x-goog-user-project': 'cp20-platform', 'content-type': 'application/json' },
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.error?.message}`);
    return json;
  };
  const list = async (path, key) => (await api('GET', `${path}${path.includes('?') ? '&' : '?'}pageSize=200`))[key] ?? [];
  const property = (await list(`v1beta/properties?filter=parent:${ACCOUNT}`, 'properties')).find((p) => p.displayName === NAME)
    ?? await api('POST', 'v1beta/properties', { parent: ACCOUNT, displayName: NAME, timeZone: 'Asia/Tokyo', currencyCode: 'JPY', industryCategory: 'GAMES' });
  const root = property.name;
  const uri = `https://${HOST}`;
  const stream = (await list(`v1beta/${root}/dataStreams`, 'dataStreams')).find((s) => s.webStreamData?.defaultUri === uri)
    ?? await api('POST', `v1beta/${root}/dataStreams`, { type: 'WEB_DATA_STREAM', displayName: HOST, webStreamData: { defaultUri: uri } });
  // ページの URL には結果の符号が入るので、自動の計測は切り、analytics.js が選んだ物だけを受けとる
  await api('PATCH', `v1alpha/${stream.name}/enhancedMeasurementSettings?updateMask=streamEnabled`, { streamEnabled: false });
  await api('PATCH', `v1alpha/${root}/googleSignalsSettings?updateMask=state`, { state: 'GOOGLE_SIGNALS_DISABLED' });
  const have = async (kind, key) => new Set((await list(`v1beta/${root}/${kind}`, kind)).map((item) => item[key]));
  const dimensions = await have('customDimensions', 'parameterName');
  for (const [parameterName, [displayName, description]] of Object.entries(DIMENSIONS)) {
    if (!dimensions.has(parameterName)) await api('POST', `v1beta/${root}/customDimensions`, { parameterName, displayName, description, scope: 'EVENT' });
  }
  const metrics = await have('customMetrics', 'parameterName');
  for (const [parameterName, [displayName, description, measurementUnit]] of Object.entries(METRICS)) {
    if (!metrics.has(parameterName)) await api('POST', `v1beta/${root}/customMetrics`, { parameterName, displayName, description, measurementUnit, scope: 'EVENT' });
  }
  const events = await have('keyEvents', 'eventName');
  for (const eventName of KEY_EVENTS) if (!events.has(eventName)) await api('POST', `v1beta/${root}/keyEvents`, { eventName, countingMethod: 'ONCE_PER_EVENT' });
  console.log(`${root} (${stream.name.split('/').at(-1)})  測定 ID ${stream.webStreamData.measurementId}`);
}
