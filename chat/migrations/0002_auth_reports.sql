-- 팀원별 비밀번호(PBKDF2 해시), 로그인 세션, 실패 잠금
CREATE TABLE users (
  name       TEXT PRIMARY KEY,
  pw_hash    TEXT NOT NULL,
  salt       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user       TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user);
CREATE TABLE login_fail (
  user         TEXT PRIMARY KEY,
  count        INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

-- 오류·개선 신고
CREATE TABLE reports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user       TEXT NOT NULL,
  category   TEXT NOT NULL,           -- bug | quality | feature | other
  severity   TEXT NOT NULL,           -- low | medium | high
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  suggestion TEXT,                    -- 답변 품질 신고에서 AI 가 제안한 지침 문장
  context    TEXT,                    -- JSON: 모델·브라우저·최근 오류·(선택) 대화 일부
  status     TEXT NOT NULL DEFAULT 'open', -- open | doing | done | wontfix
  resolution TEXT,
  adopted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_reports_status ON reports (status, created_at DESC);

-- 팀이 채택한 추가 지침: 시스템 프롬프트 뒤에 붙는다
CREATE TABLE guidelines (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  text       TEXT NOT NULL,
  report_id  INTEGER,
  created_by TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
