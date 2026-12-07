-- 올린 파일의 주인. 다른 사람 파일 ID 를 첨부하거나 지우지 못하게 한다.
CREATE TABLE uploads (
  file_id    TEXT PRIMARY KEY,
  user       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
