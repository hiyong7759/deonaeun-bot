CREATE TABLE conversations (
  id         TEXT PRIMARY KEY,
  user       TEXT NOT NULL,
  title      TEXT NOT NULL,
  model      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_conv_user ON conversations (user, updated_at DESC);

-- content 는 API 가 돌려준 블록 배열 그대로(다음 턴에 그대로 되돌려 보내야 하므로 가공하지 않는다).
CREATE TABLE messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  role            TEXT NOT NULL,
  content         TEXT NOT NULL,
  meta            TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_msg_conv ON messages (conversation_id, id);

CREATE TABLE usage (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user            TEXT NOT NULL,
  conversation_id TEXT,
  model           TEXT NOT NULL,
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_read      INTEGER NOT NULL DEFAULT 0,
  cache_write     INTEGER NOT NULL DEFAULT 0,
  searches        INTEGER NOT NULL DEFAULT 0,
  cost_usd        REAL    NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_usage_time ON usage (created_at);

-- 정보 게시판(수집 결과)
CREATE TABLE items (
  key        TEXT PRIMARY KEY,
  grp        TEXT,
  org        TEXT,
  board      TEXT,
  title      TEXT NOT NULL,
  date       TEXT,
  url        TEXT,
  summary    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_items_date ON items (date DESC, created_at DESC);
