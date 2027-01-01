ALTER TABLE leagues ADD COLUMN kind TEXT NOT NULL DEFAULT 'friend';

CREATE TABLE college_verifications (
  user_id INTEGER NOT NULL REFERENCES users (id),
  college_id INTEGER NOT NULL REFERENCES leagues (id),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, college_id)
) WITHOUT ROWID;
