-- アンケートの答えを選び直せるようにする。答えるたびに1行足し、いちばん新しい行をその人の答えとする。
-- 集計は数えた行の番号で進むので、もう数えた行は書きかえない (src/tally.js が、前の答えを引いて新しい答えを足す)。
CREATE TABLE votes_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  play_id INTEGER NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  q TEXT NOT NULL,                         -- 質問の id
  a INTEGER NOT NULL CHECK (a IN (0, 1))
);
INSERT INTO votes_log (id, play_id, q, a) SELECT id, play_id, q, a FROM votes;
DROP TABLE votes;
ALTER TABLE votes_log RENAME TO votes;
CREATE INDEX votes_answers ON votes(play_id, q);
