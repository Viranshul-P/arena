/** Everything the API sends or receives, shared with the site and the runner. */

export type Kind = 'player' | 'house' | 'sample'

export interface Me {
  user: { id: number; login: string; name: string } | null
  /** Which sign-in buttons to show. */
  github: boolean
  dev: boolean
  submissionsLeft: number
  /** Hash of the player's current ranked code. */
  current: string | null
}
export interface Row {
  rank: number
  login: string
  name: string
  kind: Kind
  points: number
  played: number
  wins: number
}
export interface Season {
  id: number
  game: string
  starts_at: number
  ends_at: number
}
export interface Leaderboard {
  season: Season | null
  /** Numbers of all seasons, newest first. */
  seasons: number[]
  updatedAt: number | null
  rows: Row[]
}
export interface Climber {
  login: string
  name: string
  kind: Kind
  points: number
  climb: number
}
export interface LatestRound {
  round: {
    id: number
    at: number
    bots: number
    matches: number
    upset: { id: number; login: string; name: string; gap: number } | null
    longest: { id: number; turns: number } | null
  } | null
}
export interface MatchSummary {
  id: number
  place: number | null
  turns: number
  void_reason: string | null
  players: { login: string; name: string; place: number | null }[]
}
export interface Profile {
  login: string
  name: string
  kind: Kind
  season: Season | null
  versions: number
  standing: Omit<Row, 'login' | 'name' | 'kind'> | null
  history: { at: number; points: number }[]
  matches: MatchSummary[]
  bestWin: MatchSummary | null
}
export interface Strike {
  match: number
  turn: number
  reason: string
  disqualified: boolean
}
export interface League {
  code: string
  name: string
  member: boolean
  owner: string
  rows: Row[]
}
export interface CollegeRow {
  rank: number
  code: string
  name: string
  score: number
  activePlayers: number
  totalPlayers: number
  member: boolean
}

// ---- The ladder runner ----

export interface SnapshotEntrant {
  id: number
  name: string
  /** Which bot in games/<game>/bots this is, for house bots only. */
  house: string | null
  /** 0 for house bots, whose code is in this repository. */
  version: number
  hash: string
  mu: number
  sigma: number
  placement: boolean
}
export interface Round {
  id: number
  game: string
  key: string
  season: number
  done: boolean
  entrants: SnapshotEntrant[]
}
/** Results of a whole round, sent once and applied all together or not at all. */
export interface RoundResults {
  /** Must be the round's game. Older runners leave it out, which means Snake Royale. */
  game?: string
  digest: string
  matches: { id: number; turns: number; void_reason: string | null }[]
  players: { match: number; seat: number; user: number; place: number | null; rivals: number }[]
  ratings: { user: number; version: number; mu: number; sigma: number; points: number; played: number; wins: number }[]
  /** Why bots were refused a move. Only the bot's owner may read these. */
  strikes: { match: number; user: number; turn: number; reason: string; disqualified: boolean }[]
}

export type ParticipantKind = Kind | 'deleted'

export interface SeasonParticipant {
  id: number
  kind: ParticipantKind
  house: string | null
}

export interface SeasonRoundEntrant {
  id: number
  /** Integer version id (0 for house bots). Never bot source code or hashes. */
  version: number
  mu: number
  sigma: number
  points: number
  placement: boolean
}

export interface SeasonRoundSnapshot {
  id: number
  closedAt: number
  /** Pre-round snapshot entries only for participants appearing in matches on this page. */
  entrants: SeasonRoundEntrant[]
}

export interface SeasonMatchPlayer {
  seat: number
  userId: number
  place: number | null
  rivals: number
}

export interface SeasonMatch {
  id: number
  roundId: number
  turns: number
  void: boolean
  /** Relative path to the public replay endpoint, or null when the match was void. */
  replayPath: string | null
  players: SeasonMatchPlayer[]
}

export interface SeasonMatchesPage {
  season: { id: number; game: string; startsAt: number; endsAt: number }
  participants: SeasonParticipant[]
  rounds: SeasonRoundSnapshot[]
  matches: SeasonMatch[]
  nextCursor: number | null
}
