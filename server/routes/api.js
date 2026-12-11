'use strict';

const express = require('express');
const { get, all, run, uuid, now, getSetting, setSetting } = require('../db/database');
const config = require('../config');
const auth = require('../utils/auth');
const scoring = require('../engine/scoring');
const { getLiveState, getScorecard } = require('../engine/live');
const { getPlayerProfile, getLeaderboard } = require('../engine/career');
const { generateReport, renderReportPdfBuffer, renderShareSvg } = require('../engine/report');
const { createBackup, toCsv, tableNames, writeBackupFiles } = require('../utils/export');
const integrations = require('../integrations');
const cricapi = require('../integrations/cricapi');
const logger = require('../utils/logger');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const scorerAuth = auth.requireAuth(['admin', 'scorer']);
const adminAuth = auth.requireAuth(['admin']);

function notFound(res, message = 'Not found') {
  return res.status(404).json({ error: message });
}

function pushState(matchId, ballEvents = false) {
  const state = getLiveState(matchId);
  integrations.notifyState(state, { ballEvent: ballEvents });
  return state;
}

router.get('/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));

router.get('/config', (_req, res) =>
  res.json({
    authEnabled: config.authEnabled,
    publicScorer: config.publicScorer,
    defaultLanguage: config.defaultLanguage,
    version: '1.0.0',
    integrations: {
      cricketApi: config.cricketApi.enabled,
      obs: config.obs.enabled,
      youtube: config.youtube.enabled
    }
  })
);

router.post('/auth/login', wrap((req, res) => {
  const result = auth.login(req.body.username, req.body.password);
  if (!result) return res.status(401).json({ error: 'Invalid username or password' });
  res.cookie('cricket_token', result.token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 });
  return res.json(result);
}));

router.post('/auth/signup', wrap((req, res) => {
  const result = auth.createUser(req.body.username, req.body.password, 'scorer');
  if (result.error) return res.status(400).json({ error: result.error });
  res.cookie('cricket_token', result.token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 });
  return res.status(201).json(result);
}));

router.post('/auth/logout', (req, res) => {
  res.clearCookie('cricket_token', { httpOnly: true, sameSite: 'lax' });
  return res.json({ ok: true });
});

router.get('/auth/me', (req, res) => res.json({ user: auth.optionalUser(req) }));

router.get('/users', adminAuth, (_req, res) =>
  res.json(all('SELECT id, username, role, created_at FROM users ORDER BY username'))
);

router.post('/users', adminAuth, wrap((req, res) => {
  const result = auth.createUser(req.body.username, req.body.password, req.body.role || 'scorer');
  if (result.error) return res.status(400).json({ error: result.error });
  return res.status(201).json(result.user);
}));

router.get('/teams', (_req, res) =>
  res.json(all('SELECT * FROM teams ORDER BY name'))
);

router.post('/teams', adminAuth, wrap((req, res) => {
  const id = req.body.id || uuid();
  if (!req.body.name || !req.body.shortName) return res.status(400).json({ error: 'name and shortName are required' });
  run(
    'INSERT INTO teams (id, name, short_name, logo_url, color, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    String(req.body.name),
    String(req.body.shortName),
    req.body.logoUrl || null,
    req.body.color || '#2563eb',
    now()
  );
  return res.status(201).json({ id });
}));

router.put('/teams/:id', adminAuth, wrap((req, res) => {
  const team = get('SELECT * FROM teams WHERE id = ?', req.params.id);
  if (!team) return notFound(res, 'Team not found');
  run(
    'UPDATE teams SET name = ?, short_name = ?, logo_url = ?, color = ? WHERE id = ?',
    req.body.name || team.name,
    req.body.shortName || team.short_name,
    req.body.logoUrl === undefined ? team.logo_url : req.body.logoUrl,
    req.body.color || team.color,
    req.params.id
  );
  return res.json({ ok: true });
}));

router.get('/players', (req, res) => {
  const rows = req.query.teamId
    ? all('SELECT * FROM players WHERE team_id = ? ORDER BY is_substitute, jersey_no', req.query.teamId)
    : all('SELECT * FROM players ORDER BY team_id, is_substitute, jersey_no');
  return res.json(rows);
});

router.post('/players', adminAuth, wrap((req, res) => {
  if (!req.body.name || !req.body.teamId) return res.status(400).json({ error: 'name and teamId are required' });
  const id = req.body.id || uuid();
  run(
    `INSERT INTO players (id, team_id, name, photo_url, role, batting_style, bowling_style, jersey_no, is_substitute, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    req.body.teamId,
    String(req.body.name),
    req.body.photoUrl || '/assets/player.svg',
    req.body.role || 'batsman',
    req.body.battingStyle || null,
    req.body.bowlingStyle || null,
    req.body.jerseyNo || null,
    req.body.isSubstitute ? 1 : 0,
    now()
  );
  return res.status(201).json({ id });
}));

router.put('/players/:id', adminAuth, wrap((req, res) => {
  const player = get('SELECT * FROM players WHERE id = ?', req.params.id);
  if (!player) return notFound(res, 'Player not found');
  run(
    `UPDATE players SET name = ?, photo_url = ?, role = ?, batting_style = ?, bowling_style = ?,
     jersey_no = ?, is_substitute = ? WHERE id = ?`,
    req.body.name || player.name,
    req.body.photoUrl === undefined ? player.photo_url : req.body.photoUrl,
    req.body.role || player.role,
    req.body.battingStyle === undefined ? player.batting_style : req.body.battingStyle,
    req.body.bowlingStyle === undefined ? player.bowling_style : req.body.bowlingStyle,
    req.body.jerseyNo === undefined ? player.jersey_no : req.body.jerseyNo,
    req.body.isSubstitute === undefined ? player.is_substitute : req.body.isSubstitute ? 1 : 0,
    req.params.id
  );
  return res.json({ ok: true });
}));

router.delete('/players/:id', adminAuth, wrap((req, res) => {
  const result = run('DELETE FROM players WHERE id = ?', req.params.id);
  return result.changes ? res.json({ ok: true }) : notFound(res, 'Player not found');
}));

router.get('/series', (_req, res) => res.json(all('SELECT * FROM series ORDER BY created_at DESC')));

router.post('/series', adminAuth, wrap((req, res) => {
  if (!req.body.name) return res.status(400).json({ error: 'name is required' });
  const id = req.body.id || uuid();
  run('INSERT INTO series (id, name, season, created_at) VALUES (?, ?, ?, ?)', id, String(req.body.name), req.body.season || null, now());
  return res.status(201).json({ id });
}));

router.get('/matches', (req, res) => {
  const status = req.query.status;
  const rows = status
    ? all('SELECT * FROM matches WHERE status = ? ORDER BY created_at DESC', status)
    : all('SELECT * FROM matches ORDER BY created_at DESC');
  return res.json(rows);
});

router.get('/matches/:id', wrap((req, res) => {
  const state = getLiveState(req.params.id);
  return state ? res.json(state) : notFound(res, 'Match not found');
}));

router.get('/matches/:id/state', wrap((req, res) => {
  const state = getLiveState(req.params.id);
  if (!state) return notFound(res, 'Match not found');
  const external = integrations.getExternalScore();
  return res.json({ ...state, external });
}));

router.get('/matches/:id/scorecard', wrap((req, res) => {
  const card = getScorecard(req.params.id);
  return card ? res.json(card) : notFound(res, 'Match not found');
}));

router.post('/matches', scorerAuth, wrap((req, res) => {
  const match = scoring.createMatch(req.body);
  pushState(match.id);
  return res.status(201).json(match);
}));

router.delete('/matches/:id', adminAuth, wrap((req, res) => {
  scoring.deleteMatch(req.params.id);
  return res.json({ ok: true });
}));

router.post('/matches/:id/start', scorerAuth, wrap((req, res) => {
  const state = scoring.startMatch(req.params.id, req.body);
  pushState(req.params.id);
  integrations.notifyEvents(req.params.id, [{ type: 'toss', label: 'Match started' }]);
  return res.json(state);
}));

router.post('/matches/:id/ball', scorerAuth, wrap((req, res) => {
  const result = scoring.recordBall(req.params.id, req.body);
  integrations.notifyEvents(req.params.id, result.events);
  pushState(req.params.id, true);

  if (result.inningsBreak) {
    const seconds = Number(process.env.INNINGS_BREAK_SECONDS || 0);
    if (seconds > 0) {
      setTimeout(() => {
        try {
          integrations.notifyEvents(req.params.id, [{ type: 'info', label: 'Innings break over - batting starting' }]);
          scoring.startNextInnings(req.params.id);
          pushState(req.params.id);
        } catch (error) {
          logger.warn(`Auto innings start failed: ${error.message}`);
        }
      }, seconds * 1000).unref();
    }
  }
  return res.json(result);
}));

router.post('/matches/:id/undo', scorerAuth, wrap((req, res) => {
  const result = scoring.undoLastBall(req.params.id);
  pushState(req.params.id);
  return res.json(result);
}));

router.post('/matches/:id/swap', scorerAuth, wrap((req, res) => {
  const state = scoring.swapBatsmen(req.params.id);
  pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/bowler', scorerAuth, wrap((req, res) => {
  const state = scoring.setBowler(req.params.id, req.body.bowlerId);
  pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/next-innings', scorerAuth, wrap((req, res) => {
  const state = scoring.startNextInnings(req.params.id, req.body);
  pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/super-over', scorerAuth, wrap((req, res) => {
  const state = scoring.createSuperOver(req.params.id);
  pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/finish', scorerAuth, wrap((req, res) => {
  const state = scoring.finishMatch(req.params.id, req.body);
  integrations.notifyEvents(req.params.id, [{ type: 'result', label: state.match.resultText }]);
  pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/motm', scorerAuth, wrap((req, res) => {
  if (!req.body.playerId) return res.status(400).json({ error: 'playerId is required' });
  run('UPDATE matches SET motm_player_id = ? WHERE id = ?', req.body.playerId, req.params.id);
  const state = pushState(req.params.id);
  return res.json(state);
}));

router.post('/matches/:id/revise-target', scorerAuth, wrap((req, res) => {
  const target = Number(req.body.target);
  if (!target || target < 1) return res.status(400).json({ error: 'Valid target is required' });
  run('UPDATE matches SET revised_target = ? WHERE id = ?', target, req.params.id);
  return res.json(pushState(req.params.id));
}));

router.get('/matches/:id/report', wrap((req, res) => {
  const report = generateReport(req.params.id);
  return report ? res.json(report) : notFound(res, 'Match not found');
}));

router.get('/matches/:id/report/pdf', wrap(async (req, res) => {
  const report = generateReport(req.params.id);
  if (!report) return notFound(res, 'Match not found');
  const buffer = await renderReportPdfBuffer(report);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="report-${req.params.id}.pdf"`);
  return res.send(buffer);
}));

router.get('/matches/:id/report/share.svg', wrap((req, res) => {
  const report = generateReport(req.params.id);
  if (!report) return notFound(res, 'Match not found');
  res.setHeader('Content-Type', 'image/svg+xml');
  return res.send(renderShareSvg(report));
}));

router.get('/matches/:id/report/youtube', wrap((req, res) => {
  const report = generateReport(req.params.id);
  return report ? res.json(report.youtube) : notFound(res, 'Match not found');
}));

router.get('/players/:id/profile', wrap((req, res) => {
  const profile = getPlayerProfile(req.params.id);
  return profile ? res.json(profile) : notFound(res, 'Player not found');
}));

router.get('/leaderboard/:type', wrap((req, res) => {
  const allowed = ['batsmen', 'bowlers', 'mvp'];
  if (!allowed.includes(req.params.type)) {
    return res.status(400).json({ error: `Invalid leaderboard type. Use: ${allowed.join(', ')}` });
  }
  return res.json(getLeaderboard(req.params.type, Number(req.query.limit) || 10));
}));

router.get('/points/:seriesId', wrap((req, res) => {
  const rows = all(
    `SELECT pt.*, t.name AS team_name, t.short_name AS team_short FROM points_table pt
     JOIN teams t ON t.id = pt.team_id WHERE pt.series_id = ? ORDER BY pt.points DESC, pt.net_rr DESC`,
    req.params.seriesId
  );
  return res.json(rows);
}));

router.post('/points/:seriesId/recalculate', adminAuth, wrap((req, res) => {
  const matches = all(
    "SELECT * FROM matches WHERE series_id = ? AND status = 'complete'",
    req.params.seriesId
  );
  const teams = new Set();
  const table = new Map();
  for (const match of matches) {
    for (const teamId of [match.team_a_id, match.team_b_id]) {
      teams.add(teamId);
      if (!table.has(teamId)) {
        table.set(teamId, { played: 0, won: 0, lost: 0, tied: 0, noResult: 0, points: 0, runsFor: 0, ballsFor: 0, runsAgainst: 0, ballsAgainst: 0 });
      }
    }
    const first = get('SELECT * FROM innings WHERE match_id = ? AND innings_no = 1', match.id);
    const second = get('SELECT * FROM innings WHERE match_id = ? AND innings_no = 2', match.id);
    if (!first || !second) continue;
    const a = table.get(match.team_a_id);
    const b = table.get(match.team_b_id);
    a.played += 1;
    b.played += 1;
    const firstRuns = first.runs;
    const secondRuns = second.runs;
    const firstBalls = first.balls || 1;
    const secondBalls = second.balls || 1;
    if (first.batting_team_id === match.team_a_id) {
      a.runsFor += firstRuns; a.ballsFor += firstBalls;
      b.runsAgainst += firstRuns; b.ballsAgainst += firstBalls;
      a.runsAgainst += secondRuns; a.ballsAgainst += secondBalls;
      b.runsFor += secondRuns; b.ballsFor += secondBalls;
    } else {
      b.runsFor += firstRuns; b.ballsFor += firstBalls;
      a.runsAgainst += firstRuns; a.ballsAgainst += firstBalls;
      a.runsFor += secondRuns; a.ballsFor += secondBalls;
      b.runsAgainst += secondRuns; b.ballsAgainst += secondBalls;
    }
    const text = match.result_text || '';
    if (/tied/i.test(text)) {
      a.tied += 1; b.tied += 1; a.points += 1; b.points += 1;
    } else if (/no result/i.test(text)) {
      a.noResult += 1; b.noResult += 1; a.points += 1; b.points += 1;
    } else {
      const winnerId = text.startsWith(get('SELECT name FROM teams WHERE id = ?', match.team_a_id).name)
        ? match.team_a_id
        : match.team_b_id;
      const loserId = winnerId === match.team_a_id ? match.team_b_id : match.team_a_id;
      table.get(winnerId).won += 1;
      table.get(winnerId).points += 2;
      table.get(loserId).lost += 1;
    }
  }
  for (const teamId of teams) {
    const row = table.get(teamId);
    const nrr = row.ballsFor && row.ballsAgainst
      ? Number(((row.runsFor * 6) / row.ballsFor - (row.runsAgainst * 6) / row.ballsAgainst).toFixed(3))
      : 0;
    run(
      `INSERT INTO points_table (series_id, team_id, played, won, lost, tied, no_result, points, net_rr)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(series_id, team_id) DO UPDATE SET played = excluded.played, won = excluded.won,
       lost = excluded.lost, tied = excluded.tied, no_result = excluded.no_result,
       points = excluded.points, net_rr = excluded.net_rr`,
      req.params.seriesId,
      teamId,
      row.played,
      row.won,
      row.lost,
      row.tied,
      row.noResult,
      row.points,
      nrr
    );
  }
  return res.json({ ok: true, teams: teams.size });
}));

router.get('/theme', (_req, res) => res.json(getSetting('theme', {})));

router.post('/theme', adminAuth, wrap((req, res) => {
  const theme = { ...getSetting('theme', {}), ...req.body };
  setSetting('theme', theme);
  integrations.notifyTheme(theme);
  return res.json(theme);
}));

router.get('/language', (_req, res) => res.json({ language: getSetting('language', config.defaultLanguage) }));

router.post('/language', scorerAuth, wrap((req, res) => {
  const language = ['en', 'hi', 'ne'].includes(req.body.language) ? req.body.language : 'en';
  setSetting('language', language);
  integrations.notifyTheme({ language });
  return res.json({ language });
}));

router.get('/export/json', adminAuth, (_req, res) =>
  res.setHeader('Content-Type', 'application/json').send(JSON.stringify(createBackup(), null, 2))
);

router.get('/export/csv', adminAuth, (req, res) => {
  const table = tableNames().includes(req.query.table) ? String(req.query.table) : 'matches';
  const rows = all(`SELECT * FROM ${table}`);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${table}.csv"`);
  return res.send(toCsv(rows));
});

router.post('/admin/backup', adminAuth, wrap((req, res) => res.json(writeBackupFiles())));

router.get('/external/score', (_req, res) => res.json(integrations.getExternalScore()));

router.post('/integrations/sync', adminAuth, wrap(async (_req, res) => {
  const external = await cricapi.poll();
  if (external) integrations.notifyExternal(external);
  return res.json(external || { ok: false, reason: 'sync disabled or failed' });
}));

router.post('/integrations/control', scorerAuth, wrap((req, res) => {
  const visible = req.body.visible !== false;
  integrations.notifyControl(visible, req.body.overlay || null);
  return res.json({ ok: true, visible, overlay: req.body.overlay || null });
}));

module.exports = router;
