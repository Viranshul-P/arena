ALTER TABLE leagues ADD COLUMN kind TEXT NOT NULL DEFAULT 'friend';
ALTER TABLE leagues ADD COLUMN email_domain TEXT;

ALTER TABLE league_members ADD COLUMN email_hmac TEXT;
CREATE UNIQUE INDEX league_members_email_hmac
  ON league_members (league_id, email_hmac)
  WHERE email_hmac IS NOT NULL;

CREATE TABLE college_verifications (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  college_id INTEGER NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  email_hmac TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  hour_window_start INTEGER NOT NULL,
  hour_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, college_id)
) WITHOUT ROWID;

CREATE TABLE college_email_sends (
  email_hmac TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);
CREATE INDEX college_email_sends_by_hmac ON college_email_sends (email_hmac, sent_at);

-- Seed colleges directly via migration (no admin endpoint).
-- Uses house.wobble (id=1) as the system owner for seeded college leagues.
INSERT INTO leagues (code, name, kind, email_domain, owner_id, created_at) VALUES
  ('mit', 'MIT', 'college', 'mit.edu', 1, 0),
  ('iitb', 'IIT Bombay', 'college', 'iitb.ac.in', 1, 0),
  ('stanford', 'Stanford', 'college', 'stanford.edu', 1, 0);
