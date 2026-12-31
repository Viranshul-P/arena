-- Why a ranked bot was refused a move. Private to the bot's owner.
CREATE TABLE strikes (
  user_id INTEGER NOT NULL,
  match_id INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  -- Cut short, and written by strangers' code: show it as plain text only.
  reason TEXT NOT NULL,
  disqualified INTEGER NOT NULL,
  PRIMARY KEY (user_id, match_id, turn)
) WITHOUT ROWID;
