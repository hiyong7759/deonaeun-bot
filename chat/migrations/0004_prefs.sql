-- 사람별 답변 스타일(개인 지침). 모든 대화의 시스템 프롬프트 끝에 붙는다.
CREATE TABLE user_prefs (
  user         TEXT PRIMARY KEY,
  instructions TEXT NOT NULL DEFAULT '',
  updated_at   TEXT NOT NULL
);
