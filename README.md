# 大学のサークル、偏見で当てます

**https://circle.cp20.dev**

「飲んだ金が教科書代を超えている」「就活の時期に副代表が急に増える」。偏見まみれの質問に「はい」「いいえ」で答えると、レジ係がサークルを当てて会計するブラウザゲーム。

![当たったときのレシート](docs/images/result.png)

- サークルは393種類、質問は3,194問。答えに合わせて次の質問を選び、6〜25問で会計する。外れたら最大5問足して、もう1度当てにいく。
- 答えはレシートの品目になる。「いいえ」は「男子9割 抜き」、「わからない」は時価。値段は、当てる決め手になった度合い。
- 2回外れたら全額返金して、正解を教わる。みんなの答えは次の人の会計に使い、知らないサークルも候補に加える。

模擬実験の的中率は、1回目で72%、2回目までで88%。答えたのは言語モデルが演じた48人で、実際の人ではまだ測っていない ([測り方と限界](docs/evaluation.md))。

## 動かす

```sh
pnpm install
pnpm db:local   # 手元の D1 を作る (初回と migrations/ の変更時)
pnpm dev        # http://localhost:8787
pnpm check      # 見た目と文言の検査、すべてのテスト
```

ブラウザを使うテストと撮影には、Playwright の Chromium が要る (`pnpm exec playwright-core install chromium`)。

## 仕組み

推論はブラウザだけで動く。サークルごとの「はい」の割合の表を使う単純ベイズで、Worker は記録、集計、共有ページを受け持つ。

| 場所 | 中身 |
| --- | --- |
| `data/` | サークル (`circles.js`)、質問 (`questions.js`)、割合の表 (`rates.js`、読み方は `levels.js`)、出すのをやめた質問 (`retired.js`)、店員のひとこと (`memos.js`)、収録外の名前と近いサークル (`near.js`) |
| `public/engine.js` | 推論、質問の選び方、会計の値段、アンケートの選び方 |
| `public/app.js`、`style.css`、`sound.js` | 画面、動き、音 |
| `public/names.js` | 打ちこまれた名前の照合と、公開してよい名前の検査 |
| `public/share.js`、`qr.js` | 共有リンクの符号、Xの下書き、レシートの QR コード |
| `public/analytics.js`、`src/analytics-worker.js` | アクセス解析 |
| `src/worker.js` | 入口。`plays.js` (記録)、`tally.js` (集計)、`pages.js` (共有ページと画像) に分ける |
| `scripts/` | ビルド、検査、撮影、模擬実験、書体と共有画像の作成 |

### 質問の選び方

- 質問ごとに毒の強さ (0〜9) を持つ。出だしは毒の強い物を強く優先し、9問目から少しずつ弱め、21問目からは残る候補を絞れるかどうかだけで選ぶ。毒を強くするほど当たりにくくなるので、その釣り合いで決めた ([比べた結果](docs/evaluation.md#毒を優先するとどれだけ外れるか))。
- 1問目は、看板の偏見49問 (`hook`) から毎回ちがう物を出す。はじめの3問には、答えが見えやすい質問 (`direct`) を出さない。
- 遊びごとに半分の質問を控えに回すので、同じサークルの人が遊んでも、ちがうレシートになる。
- 「はい」と答えやすい人と、厳密に考えて「いいえ」と答える人がいる。答え方の癖を3通り仮定し、サークルと一緒に推定する。

### みんなの回答が効くところ

| 集まる物 | 使い道 |
| --- | --- |
| 正解の分かった遊びの答え | そのサークルの「はい」の割合に足す。はじめの表は回答20件分として扱い、20件集まると実測と半々になる |
| 当たった後のアンケート3問 | 同じく割合に足す。まだ回答が少なく、サークルを見分けるのに役立つ質問を選んで聞く |
| 取り違えた回数 | 取り違えやすいサークルどうしの違いが分かる質問を、先に聞く |
| 「わからない」の割合 | 多い質問を出にくくする |

集計は10分ごと。外れた回は正解の入力を2分待ってから数える。ブラウザは、前の取得から5分たって遊びはじめるときに集計を取り直す。

### 新しいサークル

1. ハンドボールのように近いサークルの分かる名前 (`data/near.js`) は、1人が教えた時点で候補になる。割合は、教えた人の答えにいちばん合う近いサークルから写す。
2. どこにも無い名前は、公開に同意した人の答えだけを使う。同じ名前を、ちがう答え方で3件教わると候補になる。大学名、人名、連絡先に見える名前は採用しない。

入荷したサークルも、共有リンクと画像を出せる。外すときは `community_circles` の該当行を `enabled = 0` にする。行を消すと、同じ名前がまた入荷する。

### 保存する物

質問への答え、予想、正解、アンケートの答えだけを保存する。IP アドレスは連投の制限に使い、保存しない。打ちこまれた名前は原文のまま D1 に残るので、画面で「氏名や大学名は書かないでください」と断っている。ほかの人の画面には、検査を通った名前しか出さない。

### 共有

結果のリンクは `/r/<21字>`、画像は `/card/<21字>.png`。符号には、サークル、点数、合計、値段の高い品目が入り、サーバーに結果を保存しなくても控えを描ける。符号を作る手順は画面のプログラムに入っているので、遊ばずにリンクを作ることは防いでいない。

## 直す

### 質問やサークルを足す

割合の表は1字に1つの符号なので、`scripts/table.mjs` で見て直す。

```sh
node scripts/table.mjs q nomikai                        # 「飲み会」に「はい」と答えそうなサークルの順
node scripts/table.mjs c tennis                         # テニスサークルらしい質問の順
node scripts/table.mjs set nomikai tennis=80 shogi=20   # 割合 (%) を直す
node scripts/table.mjs set newq tennis=80 rest=5        # 新しい質問の割合を足す
node scripts/table.mjs like handball basket             # 新しいサークルを、バスケの割合を写して足す
```

- 質問は `data/questions.js` の末尾に、最後の番号の次から足す。番号は共有リンクが使うので、公開した後は変えず、使い回さない。足したら `UPDATE_ORDER=1 node --test test/data.test.js` で番号を記録する。
- 質問をやめるときは、番号、id、品名を `data/retired.js` に移す。前に配った共有リンクと、開いたままの画面から届く記録が、これを使う。
- 意味を変えるときは id も変える。前の答えと混ざらない。
- サークルは `data/circles.js` と `data/memos.js` に足す。あとから入荷した名前を収録するときは、別の呼び名に同じ名前を入れ、`src/tally.js` の `TALLY_VERSION` を上げて数え直す。
- `data/index.js` の `DATA_VERSION` を上げ、`pnpm fonts` で新しい字を書体に入れ、`pnpm sim` で的中率を確かめる。

### 見た目を変える

画面の部品の意味と決まりは [docs/design.md](docs/design.md) にある。決まりは `pnpm lint` が検査する。

- `pnpm shots shots` で、主な画面を `shots/` に撮る。
- 書体、色、判子を変えたら `pnpm og` で共有画像の下地とアイコンを描き直し、`src/metadata.js` の `CARD.version` を上げる。表紙の共有画像に並べる品名は、同じファイルの `COVER` で変える。

## アクセス解析

[GA4](https://analytics.google.com/analytics/web/#/a193988026p571136114/reports/intelligenthome) で、訪問元と遊びの進み方を数える。サークル名、答え、打ちこまれた字、共有の符号は送らない。

| イベント | いつ送るか |
| --- | --- |
| `page_view`、`game_start` | ページを開いた、遊びはじめた (`play_type` で1回目とやり直しを分ける) |
| `guess_shown`、`retry_start` | サークルを告げた (`guess_stage`)、外れて質問を足した |
| `game_complete` | 勝負がついた。結果 (`game_outcome`)、質問数 (`question_count`)、秒数 (`play_seconds`) |
| `game_undo` | 勝負がついたあとに、1つ前へ戻った。`game_complete` の数から引く |
| `share` | Xの画面を開いた、リンクをコピーした、端末の共有に渡した、画像を保存した (`share_action`)。投稿したかどうかは分からない |
| `shared_play` | 共有された結果から来た人が、はじめて遊んだ |

どのイベントにも、入口 (`entry_point`) と、来たときのリンクの種類 (`share_via`。QR コードは `qr`) が付く。`game_complete` と `shared_play` をキーイベントにしてある。

- 計測するのは本番のホストだけ。操作が途切れてから、別スレッド (Partytown) でタグを読む。
- 計測を断る設定、通信量の節約、[Google 公式のアドオン](https://tools.google.com/dlpage/gaoptout?hl=ja) がある端末では送らない。
- 項目を変えるときは `public/analytics.js` と `scripts/ga-setup.mjs` を直し、`node scripts/ga-setup.mjs` でプロパティに反映する。
- 送った内容は、`localStorage.setItem('ga-debug', 'on')` で開き直すと `window.dataLayer` で見られる。

## 公開する

公開先は https://circle.cp20.dev (Worker と D1 の名前は、どちらも `circle-atemasu`)。

1. `migrations/` を変えたときは、先に `pnpm exec wrangler d1 migrations apply circle-atemasu --remote` で D1 を更新する。
2. `pnpm run deploy` (検査とテストを通してから公開する)。
3. 表紙と共有リンクを開く。10分後の集計のあとに、`/api/model` の `n` を見る。

別の場所に公開するときは、`wrangler.jsonc` の `routes` と `database_id`、`src/metadata.js` の `ORIGIN`、`public/analytics.js` の `ID` と `HOST` を変える。

## 使っている書体

[DotGothic16](https://github.com/fontworks-fonts/DotGothic16) と [M PLUS Rounded 1c](https://fonts.google.com/specimen/M+PLUS+Rounded+1c)。どちらも SIL Open Font License で、使う字だけを切り出して `public/fonts/` に置いている。
