// 表紙と共有された結果で、検索と SNS に渡す情報。
import { LIMITS } from '../public/engine.js';
import { itemName, yen } from '../public/share.js';

export const CARD = { width: 1200, height: 630, version: 1 };
/** 表紙の共有画像に並べる品名と、「抜き」 (いいえ) にするか。変えたら node scripts/make-og.mjs で描き直し、画像の版数を上げる。 */
export const COVER = { version: 2, rows: [['合宿で総入れ替え'], ['肝臓への学費'], ['男子9割', '抜き']] };
export const cardUrl = (origin, token) => `${origin}/card/${token}.png?v=${CARD.version}`;
export const ORIGIN = 'https://circle.cp20.dev';
export const TITLE = '大学のサークル、偏見で当てます';
const DESCRIPTION = `「男子が9割以上」「夏合宿の前後でカップルの顔ぶれが変わる」。偏見まみれの質問に${LIMITS.minQ}〜${LIMITS.maxQ}問答えると、レジ係が大学のサークルを当てて、レシートを出します。無料、登録不要。`;

export const privacyHtml = `<div class="rule"></div>
    <p class="privacy">答えと、教わったサークル名を保存し、次のお客様の会計に役立てます。公開に同意した名前は、ほかの人にも表示されます。氏名や大学名は書かないでください。IPアドレスは保存しません。</p>
    <p class="privacy">Google アナリティクスで、訪問元と遊びの進み方を調べています。答えとサークル名は送りません。</p>
    <p class="privacy"><a href="https://policies.google.com/technologies/partner-sites?hl=ja" target="_blank" rel="noopener noreferrer">Googleによるデータの利用</a><br><a href="https://tools.google.com/dlpage/gaoptout?hl=ja" target="_blank" rel="noopener noreferrer">計測を止める公式アドオン</a></p>`;

export const escapeHtml = (s) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

export const POLICY = [
  "default-src 'self'", "img-src 'self' data: https://*.google-analytics.com https://www.googletagmanager.com",
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

function pageTags({ title, description, url, image, alt, canonical, schema }) {
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta name="robots" content="${canonical ? 'max-image-preview:large' : 'noindex, follow'}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="ja_JP">',
    `<meta property="og:site_name" content="${TITLE}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
  ];
  for (const [key, value] of Object.entries({ title, description, image, 'image:alt': alt })) {
    tags.push(`<meta property="og:${key}" content="${escapeHtml(value)}">`, `<meta name="twitter:${key}" content="${escapeHtml(value)}">`);
  }
  tags.push('<meta property="og:image:type" content="image/png">',
    `<meta property="og:image:width" content="${CARD.width}">`, `<meta property="og:image:height" content="${CARD.height}">`);
  if (canonical) tags.push(`<link rel="canonical" href="${escapeHtml(canonical)}">`);
  if (schema) tags.push(`<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`);
  return tags.join('\n');
}

/** share: 共有された結果。undefined は表紙、null は読めない符号 (検索には出さない)。items は品名の表。 */
export function ogTags(origin, share, items) {
  if (share) {
    const { circle, token, hit, count, total } = share;
    const top = share.items[0];
    return pageTags({
      title: hit ? `${circle.name} 様、${count}点で${yen(total)}` : `偏見レジに勝ちました | ${TITLE}`,
      description: hit
        ? `偏見だけで${circle.name}とバレた。${top ? `決め手は「${itemName(items[top.q], top.a)}」。` : ''}そっちも会計する？`
        : `${count}問答えて、逃げ切った。そっちのサークルは当てられる？`,
      url: `${origin}/r/${token}`,
      image: cardUrl(origin, token),
      alt: hit
        ? `${circle.name}様のレシート。${share.items.map((i) => `${itemName(items[i.q], i.a)} ${yen(i.yen)}`).join('、')}、合計${yen(total)}`
        : 'お客様の勝ち。全額をご返金したレシート',
    });
  }
  const image = `/og/default.png?v=${COVER.version}`;
  return pageTags({
    title: TITLE,
    description: DESCRIPTION,
    url: origin + '/',
    image: origin + image,
    alt: '大学のサークル、偏見で当てます。会計皿に載ったレシート',
    canonical: share === null ? null : ORIGIN + '/',
    schema: share !== null && {
      '@context': 'https://schema.org', '@type': 'WebSite', name: TITLE, url: ORIGIN + '/', inLanguage: 'ja',
      mainEntity: {
        '@type': 'VideoGame', name: TITLE, url: ORIGIN + '/', description: DESCRIPTION, image: ORIGIN + image,
        inLanguage: 'ja', gamePlatform: 'Web browser', genre: 'クイズ', isAccessibleForFree: true,
      },
    },
  });
}

/** 共有ページの表紙に印字する、前のお客様の控え。画面の部品 (public/app.js の receipt) と同じ形。 */
export function receiptHtml({ circle, hit, count, total, items: lines }, items) {
  const row = (left, right, cls = '') => `<p class="row${cls && ' ' + cls}"><span>${left}</span><span>${right}</span></p>`;
  if (!hit) {
    return row('前のお客様の控え', '', 'small')
      + '<p class="to"><strong><span>レジの負け</span></strong></p><div class="rule"></div>'
      + row('1回目の会計', '取消') + row('2回目の会計', '取消')
      + '<div class="rule double"></div>' + row('ご返金', '全額', 'total');
  }
  return row('前のお客様の控え', '', 'small')
    + `<p class="to"><strong><span>${escapeHtml(circle.name)}</span></strong>様</p><div class="rule"></div>`
    + lines.map((i) => row(escapeHtml(itemName(items[i.q], i.a)), yen(i.yen))).join('')
    + '<div class="rule double"></div>' + row(`合計 <small>${count}点</small>`, yen(total), 'total');
}
