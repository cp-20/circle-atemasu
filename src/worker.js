// 記録・学習・共有ページ。画面・質問・推論は public/ と data/ にあり、ブラウザだけで動く。
//
//   POST /api/plays        遊びの結果を記録する
//   POST /api/votes        レシートのアンケートへの答えを記録する
//   POST /api/undo         会計のあとに1つ前へ戻った回の記録を、数える前なら消す
//   GET  /api/model        みんなの回答の集計を返す (ブラウザが推論に混ぜる)
//   GET  /  /r/<符号>       画面の HTML に、共有用の見出しと前の客の控えを入れて返す (符号は public/share.js)
//   GET  /card/<符号>.png   共有に使うレシートの画像
//   10分ごと                plays と votes を数え上げて snapshot に書く
//
// workerd は、入口のファイルが関数のほかを export していると起動しない。ほかで使う値は、ここに置かない。

import { json } from './http.js';
import { card, page, readResult } from './pages.js';
import { postPlay, postUndo, postVote } from './plays.js';
import { aggregate, getModel } from './tally.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const read = request.method === 'GET' || request.method === 'HEAD';
    const only = (method, ok, run) => (ok ? run() : json({ error: 'method' }, 405, { allow: method }));
    if (pathname === '/api/plays') return only('POST', request.method === 'POST', () => postPlay(request, env));
    if (pathname === '/api/votes') return only('POST', request.method === 'POST', () => postVote(request, env));
    if (pathname === '/api/undo') return only('POST', request.method === 'POST', () => postUndo(request, env));
    if (pathname === '/api/model') return only('GET', read, () => getModel(request, env, ctx));
    if (pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    if (read && pathname === '/') return page(env, url);
    const shared = read && pathname.match(/^\/r\/([0-9A-Za-z-]+)\/?$/);
    if (shared) return page(env, url, await readResult(shared[1], env));
    const image = read && pathname.match(/^\/card\/([0-9A-Za-z-]+)\.png$/);
    const result = image && await readResult(image[1], env);
    if (result) return card(url, env, ctx, result, request.method === 'HEAD');
    if (pathname.startsWith('/card/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(aggregate(env));
  },
};
