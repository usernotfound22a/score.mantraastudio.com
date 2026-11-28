-- SQLite schema. All statements are idempotent; migrations run on every boot.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS series (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  season      TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  short_name  TEXT NOT NULL,
  logo_url    TEXT,
  color       TEXT NOT NULL DEFAULT '#2563eb',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  id             TEXT PRIMARY KEY,
  team_id        TEXT REFERENCES teams(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  photo_url      TEXT,
  role           TEXT NOT NULL DEFAULT 'batsman',
  batting_style  TEXT,
  bowling_style  TEXT,
  jersey_no      INTEGER,
  is_substitute  INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_players_team ON players(team_id);

CREATE TABLE IF NOT EXISTS match_squads (
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id   TEXT NOT NULL REFERENCES teams(id),
  player_id TEXT NOT NULL REFERENCES players(id),
  is_playing INTEGER NOT NULL DEFAULT 1,
  is_captain INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK(role IN ('admin','scorer')),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  series_id         TEXT REFERENCES series(id) ON DELETE SET NULL,
  match_no          TEXT,
  title             TEXT NOT NULL,
  team_a_id         TEXT NOT NULL REFERENCES teams(id),
  team_b_id         TEXT NOT NULL REFERENCES teams(id),
  venue             TEXT,
  overs             INTEGER NOT NULL DEFAULT 20,
  toss_winner_id    TEXT REFERENCES teams(id),
  toss_choice       TEXT CHECK(toss_choice IN ('bat','bowl') OR toss_choice IS NULL),
  batting_first_id  TEXT REFERENCES teams(id),
  target            INTEGER,
  revised_target    INTEGER,
  status            TEXT NOT NULL DEFAULT 'setup' CHECK(status IN ('setup','live','innings_break','complete')),
  phase             TEXT NOT NULL DEFAULT 'first' CHECK(phase IN ('first','second','super','complete')),
  current_inning_id TEXT,
  result_text       TEXT,
  motm_player_id    TEXT REFERENCES players(id),
  notes             TEXT,
  created_at        TEXT NOT NULL,
  started_at        TEXT,
  ended_at          TEXT
);
CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);

CREATE TABLE IF NOT EXISTS innings (
  id               TEXT PRIMARY KEY,
  match_id         TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_no       INTEGER NOT NULL,
  batting_team_id  TEXT NOT NULL REFERENCES teams(id),
  bowling_team_id  TEXT NOT NULL REFERENCES teams(id),
  runs             INTEGER NOT NULL DEFAULT 0,
  wickets          INTEGER NOT NULL DEFAULT 0,
  balls            INTEGER NOT NULL DEFAULT 0,
  extras_wides     INTEGER NOT NULL DEFAULT 0,
  extras_no_ball   INTEGER NOT NULL DEFAULT 0,
  extras_bye       INTEGER NOT NULL DEFAULT 0,
  extras_leg_bye   INTEGER NOT NULL DEFAULT 0,
  striker_id       TEXT REFERENCES players(id),
  non_striker_id   TEXT REFERENCES players(id),
  current_bowler_id TEXT REFERENCES players(id),
  opening_batsman_id TEXT REFERENCES players(id),
  opening_partner_id TEXT REFERENCES players(id),
  free_hit         INTEGER NOT NULL DEFAULT 0,
  is_super         INTEGER NOT NULL DEFAULT 0,
  completed        INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_innings_match ON innings(match_id);

CREATE TABLE IF NOT EXISTS balls (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id            TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  inning_id           TEXT NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  sequence            INTEGER NOT NULL,
  over_number         INTEGER NOT NULL,
  ball_in_over        INTEGER NOT NULL,
  legal_ball_number   INTEGER NOT NULL,
  batsman_id          TEXT NOT NULL REFERENCES players(id),
  bowler_id           TEXT NOT NULL REFERENCES players(id),
  batter_runs         INTEGER NOT NULL DEFAULT 0,
  total_runs          INTEGER NOT NULL DEFAULT 0,
  extra_type          TEXT,
  extra_runs          INTEGER NOT NULL DEFAULT 0,
  secondary_extra_type TEXT,
  penalty_runs        INTEGER NOT NULL DEFAULT 0,
  partner_id          TEXT REFERENCES players(id),
  dismissed_batsman_id TEXT REFERENCES players(id),
  new_batsman_id      TEXT REFERENCES players(id),
  is_wicket           INTEGER NOT NULL DEFAULT 0,
  wicket_type         TEXT,
  fielder_id          TEXT REFERENCES players(id),
  is_free_hit         INTEGER NOT NULL DEFAULT 0,
  is_powerplay        INTEGER NOT NULL DEFAULT 0,
  timestamp           TEXT NOT NULL,
  undone              INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_balls_inning ON balls(inning_id, sequence);
CREATE INDEX IF NOT EXISTS idx_balls_match ON balls(match_id, sequence);

CREATE TABLE IF NOT EXISTS partnerships (
  id               TEXT PRIMARY KEY,
  match_id         TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  inning_id        TEXT NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  batter1_id       TEXT NOT NULL REFERENCES players(id),
  batter2_id       TEXT NOT NULL REFERENCES players(id),
  runs             INTEGER NOT NULL DEFAULT 0,
  balls            INTEGER NOT NULL DEFAULT 0,
  start_ball       INTEGER NOT NULL DEFAULT 0,
  end_ball         INTEGER,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_events (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id          TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  inning_id         TEXT REFERENCES innings(id) ON DELETE CASCADE,
  type              TEXT NOT NULL,
  label             TEXT NOT NULL,
  over_label        TEXT,
  legal_ball_number INTEGER,
  player_id         TEXT REFERENCES players(id),
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_match ON match_events(match_id, id);

CREATE TABLE IF NOT EXISTS points_table (
  series_id   TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  team_id     TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  played      INTEGER NOT NULL DEFAULT 0,
  won         INTEGER NOT NULL DEFAULT 0,
  lost        INTEGER NOT NULL DEFAULT 0,
  tied        INTEGER NOT NULL DEFAULT 0,
  no_result   INTEGER NOT NULL DEFAULT 0,
  points      INTEGER NOT NULL DEFAULT 0,
  net_rr      REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (series_id, team_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
