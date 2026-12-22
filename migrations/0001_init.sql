-- 1回の遊びの記録。IP アドレスと端末の情報は持たない。人が打つ文字は truth_other だけ。
CREATE TABLE plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pid TEXT NOT NULL UNIQUE,                -- ブラウザが遊びごとに作る乱数。あとから届く正解とアンケートの照合に使う
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  v TEXT NOT NULL,                         -- 質問データの版 (data/index.js の DATA_VERSION)
  answers TEXT NOT NULL,                   -- JSON [[質問id, 1 | 0 | -1], ...] 聞いた順
  n INTEGER NOT NULL,                      -- 質問数
  g1 TEXT NOT NULL,                        -- 1回目に告げたサークル
  g2 TEXT,                                 -- 2回目に告げたサークル
  truth TEXT,                              -- 正解。サークルの id、'other' (収録外)、NULL (教えてもらえなかった)
  truth_other TEXT,                        -- 収録外のときの入力 (OTHER_MAX 字まで。画面には出さない)
  hit INTEGER NOT NULL,                    -- 1: 1回目で的中、2: 2回目で的中、0: 外れ
  suggested_name TEXT,                     -- 公開に同意があったときだけ入る、書き方をそろえたサークル名
  correction_id INTEGER                    -- 数えた後で正解が届いた回だけに付く、届いた順の番号
);
CREATE INDEX plays_suggestions ON plays(suggested_name, created_at) WHERE suggested_name IS NOT NULL;
CREATE UNIQUE INDEX plays_corrections ON plays(correction_id) WHERE correction_id IS NOT NULL;
CREATE INDEX plays_unanswered ON plays(id, created_at) WHERE truth IS NULL;

-- レシートのアンケートへの答え。当たった遊びにだけ付き、同じ遊びで同じ質問には1回だけ答えられる。
CREATE TABLE votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  play_id INTEGER NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  q TEXT NOT NULL,                         -- 質問の id
  a INTEGER NOT NULL CHECK (a IN (0, 1)),
  UNIQUE (play_id, q)
);

-- 投稿から入荷したサークル。同じ名前を3人が、ちがう答え方で教えると入る。
CREATE TABLE community_circles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)) -- 0 にすると、候補からも共有ページからも消える
);

-- plays と votes を数え上げた結果。10分ごとに更新し、/api/model がそのまま返す。
CREATE TABLE snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_play_id INTEGER NOT NULL,           -- ここまでの plays を数え済み
  last_correction_id INTEGER NOT NULL,     -- ここまでの訂正を数え済み
  last_vote_id INTEGER NOT NULL,           -- ここまでの votes を数え済み
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL                       -- JSON。形は src/tally.js の emptyTally と public/tally.js を参照
);
INSERT INTO snapshot VALUES (1, 0, 0, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '');
