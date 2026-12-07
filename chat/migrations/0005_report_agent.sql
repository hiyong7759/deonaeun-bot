-- 신고 접수 에이전트: 실행된 세션 주소와 마지막 실행 시각
ALTER TABLE reports ADD COLUMN agent_url TEXT;
ALTER TABLE reports ADD COLUMN agent_at TEXT;
