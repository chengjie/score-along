-- v0.1.0 records have no context. Null means unknown, never guess using today's preferences.
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, time INTEGER NOT NULL, skill TEXT NOT NULL, target INTEGER NOT NULL,
  passed INTEGER NOT NULL, duration INTEGER NOT NULL, score INTEGER NOT NULL
);
ALTER TABLE attempts ADD COLUMN session_id TEXT;
ALTER TABLE attempts ADD COLUMN instrument TEXT NOT NULL DEFAULT 'general';
ALTER TABLE attempts ADD COLUMN kind TEXT NOT NULL DEFAULT 'hold';
ALTER TABLE attempts ADD COLUMN scoring_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attempts ADD COLUMN a4 INTEGER;
ALTER TABLE attempts ADD COLUMN tolerance INTEGER;
ALTER TABLE attempts ADD COLUMN top_d INTEGER;
ALTER TABLE attempts ADD COLUMN hole INTEGER;
ALTER TABLE attempts ADD COLUMN draw INTEGER;
ALTER TABLE attempts ADD COLUMN slide INTEGER;
ALTER TABLE attempts ADD COLUMN answer TEXT;
UPDATE attempts SET kind = 'choice', instrument = 'harmonica' WHERE skill IN ('holes','slide','octave');
CREATE INDEX IF NOT EXISTS attempt_time ON attempts(time DESC);
CREATE INDEX attempt_by_session ON attempts(session_id, time);
CREATE INDEX attempt_by_task ON attempts(instrument, skill, target);
PRAGMA user_version = 1;
