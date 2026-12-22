-- One ranked bot per player and game. Submitting again adds a version.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  -- 'player', 'house' (ours) or 'sample' (made up by the local seed command, never in production)
  kind TEXT NOT NULL DEFAULT 'player',
  github_id INTEGER UNIQUE,
  -- Used in links. House and sample logins contain a dot, which GitHub does not allow, so they never clash.
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  -- Which bot in games/*/bots this is, for house bots only.
  house TEXT,
  created_at INTEGER NOT NULL
);
INSERT INTO users (kind, login, name, house, created_at) VALUES
  ('house', 'house.wobble', 'Wobble', 'random', 0),
  ('house', 'house.glutton', 'Glutton', 'greedy', 0),
  ('house', 'house.surveyor', 'Surveyor', 'flood', 0);

-- The code itself is in R2 under code/<user>/<hash>.
CREATE TABLE versions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id),
  game TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX versions_by_user ON versions (user_id, game, id);

CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  game TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL
);

CREATE TABLE rounds (
  id INTEGER PRIMARY KEY,
  -- Chosen by the runner, normally the date. Asking for the same key again returns the same round.
  key TEXT NOT NULL UNIQUE,
  season_id INTEGER NOT NULL REFERENCES seasons (id),
  -- Entrants and ratings when the round opened, as JSON. This is what makes a round repeatable.
  snapshot TEXT NOT NULL,
  -- Hash of the uploaded results. Null while the round is open.
  digest TEXT,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX open_rounds ON rounds (id) WHERE digest IS NULL;

CREATE TABLE ratings (
  season_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  -- The version these numbers belong to. 0 for house bots.
  version_id INTEGER NOT NULL,
  mu REAL NOT NULL,
  sigma REAL NOT NULL,
  points INTEGER NOT NULL,
  played INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  PRIMARY KEY (season_id, user_id)
) WITHOUT ROWID;
CREATE INDEX ratings_by_points ON ratings (season_id, points DESC);

CREATE TABLE history (
  user_id INTEGER NOT NULL,
  season_id INTEGER NOT NULL,
  round_id INTEGER NOT NULL,
  closed_at INTEGER NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (user_id, season_id, round_id)
) WITHOUT ROWID;

-- id is round_id * 100000 + position in the round. The replay is in R2 under replays/<id>.json.
CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  round_id INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  -- Null for a normal match.
  void_reason TEXT
);
CREATE TABLE match_players (
  match_id INTEGER NOT NULL,
  seat INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  -- Null when the match was void.
  place INTEGER,
  -- Sum of the rivals' points, used to pick a best win.
  rivals INTEGER NOT NULL,
  PRIMARY KEY (match_id, seat)
) WITHOUT ROWID;
CREATE INDEX matches_by_user ON match_players (user_id, match_id DESC);

CREATE TABLE leagues (
  id INTEGER PRIMARY KEY,
  -- Random, and part of the invite link. Whoever has it can look and join.
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL
);
CREATE INDEX leagues_by_owner ON leagues (owner_id);
CREATE TABLE league_members (
  league_id INTEGER NOT NULL REFERENCES leagues (id),
  user_id INTEGER NOT NULL REFERENCES users (id),
  PRIMARY KEY (league_id, user_id)
) WITHOUT ROWID;
CREATE INDEX leagues_by_member ON league_members (user_id);
