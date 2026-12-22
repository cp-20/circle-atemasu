// 画面の HTML と、共有に使うレシートの画像。
import catalog from '#catalog';
import { communityFromToken, unpackShare } from '../public/share.js';
import { composeCard } from './card.js';
import { SHARE_SLUGS } from './ids.js';
import { circleById } from './learned.js';
import { cardUrl, ogTags, POLICY, receiptHtml } from './metadata.js';

const { items } = catalog;
const cardHeaders = {
  'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff',
};

export async function card(url, env, ctx, result, head) {
  if (head) return new Response(null, { headers: cardHeaders });
  const cache = globalThis.caches?.default;
  const key = new Request(cardUrl(url.origin, result.token));
  const cached = await cache?.match(key);
  if (cached) return cached;
  const res = new Response(await composeCard(env.ASSETS, url.origin, result, items), { headers: cardHeaders });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export async function page(env, url, share) {
  const res = await env.ASSETS.fetch(new Request(new URL('/', url).href));
  if (!res.ok) return res;
  let html = (await res.text()).replace(/<!--og-->[\s\S]*?<!--\/og-->/, () => ogTags(url.origin, share, items));
  if (share) {
    html = html.replace('<div id="sample"></div>', () => `<div id="sample" data-hit="${share.hit}">${receiptHtml(share, items)}</div>`)
      .replace('>はじめる</button>', '>自分も会計する</button>')
      .replace('>いらっしゃいませ<', '>次のお客様、どうぞ<');
  }
  return new Response(html, {
    status: share === null ? 404 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300, no-transform', // 配信の途中で HTML に解析用のタグを足されないようにする
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'content-security-policy': POLICY,
    },
  });
}

/** 共有ページと画像で同じ結果を使う。公開を止めたサークルは、どちらも出さない。 */
export async function readResult(token, env) {
  const id = communityFromToken(token);
  const decoded = unpackShare(token, id ? [id] : SHARE_SLUGS, items.length);
  if (!decoded) return null;
  const circle = await circleById(env.DB, decoded.slug);
  if (!circle && decoded.slug !== 'miss') return null;
  return { ...decoded, token, circle };
}
