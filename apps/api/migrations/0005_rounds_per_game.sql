-- Each game has its own rounds, and a house bot belongs to one game.

-- Filled for house bots only. A player has one account for all games.
ALTER TABLE users ADD COLUMN game TEXT;
UPDATE users SET game = 'snake-royale' WHERE house IS NOT NULL;

-- SQLite cannot change a UNIQUE rule, so the table is made again. The ids must stay the same,
-- because match ids and replay file names are made from them.
CREATE TABLE new_rounds (
  id INTEGER PRIMARY KEY,
  game TEXT NOT NULL,
  -- Chosen by the runner, normally the date. Asking for the same game and key again returns the same round.
  key TEXT NOT NULL,
  season_id INTEGER NOT NULL REFERENCES seasons (id),
  -- Entrants and ratings when the round opened, as JSON. This is what makes a round repeatable.
  snapshot TEXT NOT NULL,
  -- Hash of the uploaded results. Null while the round is open.
  digest TEXT,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  UNIQUE (game, key)
);
INSERT INTO new_rounds (id, game, key, season_id, snapshot, digest, opened_at, closed_at)
  SELECT id, 'snake-royale', key, season_id, snapshot, digest, opened_at, closed_at FROM rounds;
DROP TABLE rounds;
ALTER TABLE new_rounds RENAME TO rounds;
CREATE INDEX open_rounds ON rounds (game, id) WHERE digest IS NULL;
