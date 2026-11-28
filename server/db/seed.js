'use strict';

const bcrypt = require('bcryptjs');
const { uuid, now, get, run, transaction, getSetting, setSetting } = require('./database');
const config = require('../config');

const TEAMS = [
  { id: 'team_mumbai', name: 'Mumbai Titans', short_name: 'MT', color: '#ef4444' },
  { id: 'team_kathmandu', name: 'Kathmandu Kings', short_name: 'KK', color: '#2563eb' }
];

const SQUADS = {
  team_mumbai: [
    ['Rohan Sharma', 'batsman', 'Right-hand bat', 'Right-arm offbreak'],
    ['Aarav Mehta', 'batsman', 'Left-hand bat', 'Right-arm medium'],
    ['Vikram Patel', 'batsman', 'Right-hand bat', 'Right-arm offbreak'],
    ['Sahil Khan', 'all-rounder', 'Right-hand bat', 'Right-arm fast-medium'],
    ['Nikhil Verma', 'all-rounder', 'Left-hand bat', 'Slow left-arm orthodox'],
    ['Dev Shah', 'wicket-keeper', 'Right-hand bat', null],
    ['Karan Singh', 'all-rounder', 'Right-hand bat', 'Right-arm legbreak'],
    ['Ishaan Gupta', 'bowler', 'Right-hand bat', 'Right-arm fast'],
    ['Rahul Chauhan', 'bowler', 'Left-hand bat', 'Left-arm fast-medium'],
    ['Manav Joshi', 'bowler', 'Right-hand bat', 'Right-arm offbreak'],
    ['Arjun Nair', 'bowler', 'Right-hand bat', 'Right-arm legbreak'],
    ['Prateek Roy', 'batsman', 'Right-hand bat', null],
    ['Yash Flora', 'all-rounder', 'Right-hand bat', 'Right-arm medium']
  ],
  team_kathmandu: [
    ['Bipin Shah', 'batsman', 'Right-hand bat', 'Right-arm medium'],
    ['Aakash Thapa', 'batsman', 'Left-hand bat', 'Slow left-arm orthodox'],
    ['Sanjay Rai', 'batsman', 'Right-hand bat', 'Right-arm offbreak'],
    ['Pranav Karki', 'all-rounder', 'Right-hand bat', 'Right-arm fast-medium'],
    ['Nirvan Joshi', 'all-rounder', 'Left-hand bat', 'Right-arm legbreak'],
    ['Suman Gurung', 'wicket-keeper', 'Right-hand bat', null],
    ['Rajan Dutta', 'all-rounder', 'Right-hand bat', 'Right-arm medium'],
    ['Bikash Pandey', 'bowler', 'Left-hand bat', 'Left-arm orthodox'],
    ['Kiran Limbu', 'bowler', 'Right-hand bat', 'Right-arm fast'],
    ['Samrat Tamang', 'bowler', 'Right-hand bat', 'Right-arm offbreak'],
    ['Anmol Shrestha', 'bowler', 'Left-hand bat', 'Left-arm fast-medium'],
    ['Diwash Nepal', 'batsman', 'Right-hand bat', null],
    ['Roshan Magar', 'all-rounder', 'Right-hand bat', 'Right-arm medium']
  ]
};

const DEFAULT_THEME = {
  primary: '#7c3aed',
  secondary: '#f59e0b',
  accent: '#22d3ee',
  background: '#0b1020',
  text: '#ffffff',
  font: 'Roboto',
  teamLogos: { team_mumbai: '', team_kathmandu: '' },
  sponsorLogo: '',
  sponsorText: '',
  showSponsor: true,
  compact: false
};

function ensureSeed() {
  // Idempotent on every boot so password changes in .env take effect immediately.
  transaction(() => {
    const createdAt = now();

    for (const team of TEAMS) {
      run(
        `INSERT INTO teams (id, name, short_name, logo_url, color, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, short_name = excluded.short_name, color = excluded.color`,
        team.id,
        team.name,
        team.short_name,
        `/assets/team-${team.id === 'team_mumbai' ? 'red' : 'blue'}.svg`,
        team.color,
        createdAt
      );
    }

    let playerIndex = 0;
    for (const [teamId, squad] of Object.entries(SQUADS)) {
      squad.forEach(([name, role, battingStyle, bowlingStyle], idx) => {
        playerIndex += 1;
        const id = `p_${teamId === 'team_mumbai' ? 'm' : 'k'}${String(idx + 1).padStart(2, '0')}`;
        run(
          `INSERT INTO players
             (id, team_id, name, photo_url, role, batting_style, bowling_style, jersey_no, is_substitute, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role,
             batting_style = excluded.batting_style, bowling_style = excluded.bowling_style`,
          id,
          teamId,
          name,
          `/assets/player.svg`,
          role,
          battingStyle,
          bowlingStyle,
          idx + 1,
          idx >= 11 ? 1 : 0,
          createdAt
        );
      });
    }

    run(
      `INSERT OR IGNORE INTO series (id, name, season, created_at) VALUES (?, ?, ?, ?)`,
      'series_demo',
      'Demo T20 Series',
      '2026',
      createdAt
    );

    for (const [username, role, password] of [
      ['admin', 'admin', config.adminPassword],
      ['scorer', 'scorer', config.scorerPassword]
    ]) {
      const existing = get('SELECT id FROM users WHERE username = ?', username);
      const hash = bcrypt.hashSync(password, 10);
      if (existing) {
        run('UPDATE users SET password_hash = ?, role = ? WHERE username = ?', hash, role, username);
      } else {
        run(
          'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
          uuid(),
          username,
          hash,
          role,
          createdAt
        );
      }
    }

    if (!getSetting('theme')) setSetting('theme', DEFAULT_THEME);
    if (!getSetting('language')) setSetting('language', config.defaultLanguage);
    if (!getSetting('scene_state')) setSetting('scene_state', 'setup');
    setSetting('seeded_version', 3);
  });

  return true;
}

function pickNewBatter(matchId, teamId, strikerId, nonStrikerId) {
  const { all, get } = require('./database');
  const outIds = all(
    `SELECT b.dismissed_batsman_id AS id FROM balls b
     WHERE b.match_id = ? AND b.is_wicket = 1 AND b.undone = 0 AND b.dismissed_batsman_id IS NOT NULL`,
    matchId
  ).map((row) => row.id);
  const xi = all(
    `SELECT p.id FROM match_squads ms JOIN players p ON p.id = ms.player_id
     WHERE ms.match_id = ? AND ms.team_id = ? AND ms.is_playing = 1 ORDER BY ms.rowid`,
    matchId,
    teamId
  );
  const candidate = xi.find(
    (row) => row.id !== strikerId && row.id !== nonStrikerId && !outIds.includes(row.id)
  );
  return candidate ? candidate.id : null;
}

function bowlingOptions(matchId, teamId) {
  const { all } = require('./database');
  return all(
    `SELECT p.id FROM match_squads ms JOIN players p ON p.id = ms.player_id
     WHERE ms.match_id = ? AND ms.team_id = ? AND ms.is_playing = 1 ORDER BY ms.rowid`,
    matchId,
    teamId
  ).map((row) => row.id);
}

function ensureDemoMatches() {
  const { get, run } = require('./database');
  const scoring = require('../engine/scoring');
  if (get("SELECT id FROM matches WHERE id = 'demo_completed'")) {
    if (!get("SELECT id FROM matches WHERE id = 'demo_setup'")) createSetupMatch(scoring);
    return false;
  }

  try {
    const match = scoring.createMatch({
      id: 'demo_completed',
      title: 'Demo: Mumbai Titans vs Kathmandu Kings',
      teamAId: 'team_mumbai',
      teamBId: 'team_kathmandu',
      overs: 20,
      seriesId: 'series_demo',
      venue: 'Demo Stadium',
      tossWinnerId: 'team_mumbai',
      tossChoice: 'bat',
      battingFirstId: 'team_mumbai'
    });
    scoring.startMatch(match.id);

    const pattern = [0, 1, 4, 1, 0, 6, 2, 0, 1, 4, 0, 1, 6, 0, 2, 1, 4, 0, 1, 2, 6, 0, 1, 4];
    let ballCounter = 0;

    function bowlInnings(maxBalls) {
      const live = () => require('../engine/live').getLiveState(match.id);
      let count = 0;
      while (count < maxBalls) {
        const state = live();
        if (state.match.status !== 'live' || state.innings.completed) break;
        const inning = get('SELECT * FROM innings WHERE id = ?', state.innings.id);
        if (!inning) break;
        const bowlers = bowlingOptions(match.id, inning.bowling_team_id);
        const overIndex = Math.floor(inning.balls / 6) % 6;
        const bowlerId = inning.current_bowler_id || bowlers[overIndex];
        const wicket = ballCounter > 0 && ballCounter % 23 === 0 && state.innings.wickets < 9;
        const wicketType = ['bowled', 'caught', 'lbw', 'run_out', 'stumped'][ballCounter % 5];
        const newBatsmanId = wicket
          ? pickNewBatter(match.id, inning.batting_team_id, inning.striker_id, inning.non_striker_id)
          : null;
        const phase = get('SELECT phase FROM matches WHERE id = ?', match.id).phase;
        const baseRuns = pattern[ballCounter % pattern.length];
        const runs = phase === 'second' && ballCounter % 12 === 0 ? baseRuns + 1 : baseRuns;
        const payload = {
          bowlerId,
          runs,
          wicket: Boolean(wicket && newBatsmanId),
          wicketType: wicket && newBatsmanId ? wicketType : undefined,
          newBatsmanId: wicket && newBatsmanId ? newBatsmanId : undefined,
          fielderId: ['caught', 'run_out', 'stumped'].includes(wicketType)
            ? bowlers[(overIndex + 1) % bowlers.length]
            : undefined
        };
        try {
          scoring.recordBall(match.id, payload);
        } catch (error) {
          // A generated delivery can be invalid if all batters are used; skip wicket and retry as a dot.
          scoring.recordBall(match.id, { bowlerId, runs: 0 });
        }
        ballCounter += 1;
        count += 1;
      }
    }

    bowlInnings(120);
    if (get("SELECT status FROM matches WHERE id = 'demo_completed'").status === 'innings_break') {
      scoring.startNextInnings(match.id);
      bowlInnings(120);
    }

    const { matchMvp } = require('../engine/points');
    const mvp = matchMvp(match.id)[0];
    if (mvp) run('UPDATE matches SET motm_player_id = ? WHERE id = ?', mvp.playerId, match.id);
    createSetupMatch(scoring);
    return true;
  } catch (error) {
    run('DELETE FROM matches WHERE id = ?', 'demo_completed');
    loggerSafeWarn(`Demo match generation failed: ${error.message}`);
    createSetupMatch(scoring);
    return false;
  }
}

function loggerSafeWarn(message) {
  try {
    require('../utils/logger').warn(message);
  } catch {
    console.warn(message);
  }
}

function createSetupMatch(scoring) {
  const { get } = require('./database');
  if (get("SELECT id FROM matches WHERE id = 'demo_setup'")) return;
  scoring.createMatch({
    id: 'demo_setup',
    title: 'New Match - Mumbai Titans vs Kathmandu Kings',
    teamAId: 'team_mumbai',
    teamBId: 'team_kathmandu',
    overs: 20,
    seriesId: 'series_demo',
    venue: 'Main Ground'
  });
}

module.exports = { ensureSeed, ensureDemoMatches, DEFAULT_THEME, TEAMS, SQUADS };
