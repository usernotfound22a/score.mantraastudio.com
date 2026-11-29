'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { run, get, now, transaction } = require('./database');
const { ensureSeed } = require('./seed');
const scoring = require('../engine/scoring');

const desktop = path.join(process.env.USERPROFILE || process.env.HOME || '', 'Desktop');
const TEAMS = [
  {
    id: 'team_australia_csv',
    name: 'Australia',
    shortName: 'AUS',
    color: '#f59e0b',
    file: process.env.AUS_CSV || path.join(desktop, 'australia_playing_11.csv'),
    captainId: 'AUS08'
  },
  {
    id: 'team_india_csv',
    name: 'India',
    shortName: 'IND',
    color: '#2563eb',
    file: process.env.IND_CSV || path.join(desktop, 'india_playing_11.csv'),
    captainId: 'IND01'
  }
];

const ROLES = {
  batter: 'batsman',
  'batter (captain)': 'batsman',
  'all-rounder': 'all-rounder',
  'wicketkeeper batter': 'wicket-keeper',
  bowler: 'bowler',
  'bowler (captain)': 'bowler'
};

function parseCsv(file) {
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const headers = lines.shift().split(',').map((value) => value.trim());
  return lines
    .map((line) => {
      const values = line.split(',').map((value) => value.trim());
      return Object.fromEntries(headers.map((header, index) => [header, values[index] || '']));
    })
    .filter((row) => row.player_id);
}

function normalizeRole(value) {
  return ROLES[String(value || '').toLowerCase()] || 'batsman';
}

function normalizeStyle(value) {
  const style = String(value || '').trim();
  return style && style !== '-' ? style : null;
}

function seedTestTeams() {
  ensureSeed();

  const squads = {};
  const captainIds = {};

  transaction(() => {
    const createdAt = now();

    for (const team of TEAMS) {
      const rows = parseCsv(team.file);
      if (!rows.length) throw new Error(`No players found in ${team.file}`);

      run(
        `INSERT INTO teams (id, name, short_name, logo_url, color, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, short_name = excluded.short_name,
           logo_url = excluded.logo_url, color = excluded.color`,
        team.id,
        team.name,
        team.shortName,
        '/assets/team-blue.svg',
        team.color,
        createdAt
      );

      rows.forEach((row, index) => {
        run(
          `INSERT INTO players
             (id, team_id, name, photo_url, role, batting_style, bowling_style, jersey_no, is_substitute, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET team_id = excluded.team_id, name = excluded.name,
             role = excluded.role, batting_style = excluded.batting_style,
             bowling_style = excluded.bowling_style, jersey_no = excluded.jersey_no,
             is_substitute = excluded.is_substitute`,
          row.player_id,
          team.id,
          row.name,
          '/assets/player.svg',
          normalizeRole(row.role),
          normalizeStyle(row.batting_style),
          normalizeStyle(row.bowling_style),
          Number(row.batting_order) || index + 1,
          0,
          createdAt
        );
      });

      squads[team.id] = rows.map((row) => row.player_id);
      captainIds[team.id] = rows.some((row) => row.player_id === team.captainId) ? team.captainId : rows[0].player_id;
    }

    const matchId = 'csv_test_match';
    if (!get('SELECT id FROM matches WHERE id = ?', matchId)) {
      scoring.createMatch({
        id: matchId,
        title: 'CSV Test: Australia vs India',
        teamAId: TEAMS[0].id,
        teamBId: TEAMS[1].id,
        overs: 20,
        seriesId: 'series_demo',
        venue: 'Test Ground',
        tossWinnerId: TEAMS[0].id,
        tossChoice: 'bat',
        battingFirstId: TEAMS[0].id,
        squads: {
          [TEAMS[0].id]: squads[TEAMS[0].id],
          [TEAMS[1].id]: squads[TEAMS[1].id],
          captainA: captainIds[TEAMS[0].id],
          captainB: captainIds[TEAMS[1].id]
        }
      });
    }
  });

  return { matchId: 'csv_test_match', teams: TEAMS.map((team) => team.name) };
}

if (require.main === module) {
  const result = seedTestTeams();
  console.log(`Seeded test teams: ${result.teams.join(' vs ')}`);
  console.log(`Test match ID: ${result.matchId}`);
}

module.exports = { seedTestTeams };
