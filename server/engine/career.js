'use strict';

const { get, all } = require('../db/database');
const rules = require('./rules');
const { allPlayerPoints } = require('./points');

function computeCareer() {
  const players = all(
    `SELECT p.*, t.name AS team_name, t.short_name AS team_short
     FROM players p LEFT JOIN teams t ON t.id = p.team_id ORDER BY p.name`
  );
  const balls = all(
    `SELECT b.*, m.overs, m.status AS match_status, i.innings_no
     FROM balls b JOIN innings i ON i.id = b.inning_id
     JOIN matches m ON m.id = b.match_id
     WHERE b.undone = 0 ORDER BY b.id`
  );
  const squadRows = all(
    `SELECT ms.player_id, ms.match_id, m.status FROM match_squads ms
     JOIN matches m ON m.id = ms.match_id
     WHERE ms.is_playing = 1 AND m.status != 'setup'`
  );
  const completedMatches = all("SELECT id FROM matches WHERE status = 'complete'");

  const stats = new Map();
  for (const player of players) {
    stats.set(player.id, {
      id: player.id,
      name: player.name,
      teamId: player.team_id,
      teamName: player.team_name,
      teamShort: player.team_short,
      photoUrl: player.photo_url,
      role: player.role,
      jerseyNo: player.jersey_no,
      matches: 0,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      highest: 0,
      battingAverage: 0,
      strikeRate: 0,
      fifties: 0,
      hundreds: 0,
      wickets: 0,
      runsConceded: 0,
      ballsBowled: 0,
      bestBowling: '0/0',
      economy: 0,
      fiveWicketHauls: 0,
      catches: 0,
      runOuts: 0,
      stumpings: 0,
      mvpPoints: 0
    });
  }

  const played = new Map();
  for (const row of squadRows) {
    if (!played.has(row.player_id)) played.set(row.player_id, new Set());
    played.get(row.player_id).add(row.match_id);
  }
  for (const ball of balls) {
    for (const id of [ball.batsman_id, ball.bowler_id, ball.fielder_id]) {
      if (!id) continue;
      if (!played.has(id)) played.set(id, new Set());
      played.get(id).add(ball.match_id);
    }
  }
  for (const [id, matches] of played) {
    if (stats.has(id)) stats.get(id).matches = matches.size;
  }

  const battingInnings = new Map();
  const bowlingInnings = new Map();
  for (const ball of balls) {
    const battingKey = `${ball.batsman_id}:${ball.match_id}:${ball.inning_id}`;
    if (!battingInnings.has(battingKey)) {
      battingInnings.set(battingKey, { id: ball.batsman_id, runs: 0, balls: 0, out: 0, fours: 0, sixes: 0 });
    }
    const bat = battingInnings.get(battingKey);
    bat.runs += ball.batter_runs || 0;
    if (rules.isLegal(ball) || ball.extra_type === 'no_ball') bat.balls += 1;
    if (ball.batter_runs === 4) bat.fours += 1;
    if (ball.batter_runs === 6) bat.sixes += 1;
    if (ball.is_wicket && ball.dismissed_batsman_id === ball.batsman_id) bat.out = 1;

    const bowlingKey = `${ball.bowler_id}:${ball.match_id}:${ball.inning_id}`;
    if (!bowlingInnings.has(bowlingKey)) {
      bowlingInnings.set(bowlingKey, { id: ball.bowler_id, runs: 0, balls: 0, wickets: 0 });
    }
    const bowl = bowlingInnings.get(bowlingKey);
    bowl.runs += rules.bowlerRunsConceded(ball);
    bowl.wickets += rules.bowlerWicket(ball);
    if (rules.isLegal(ball)) bowl.balls += 1;

    if (stats.has(ball.batsman_id) || stats.has(ball.bowler_id)) {
      if (ball.is_wicket && ball.fielder_id && stats.has(ball.fielder_id)) {
        const fielder = stats.get(ball.fielder_id);
        if (ball.wicket_type === 'caught') fielder.catches += 1;
        if (ball.wicket_type === 'run_out') fielder.runOuts += 1;
        if (ball.wicket_type === 'stumped') fielder.stumpings += 1;
      }
    }
  }

  for (const inn of battingInnings.values()) {
    const row = stats.get(inn.id);
    if (!row) continue;
    row.runs += inn.runs;
    row.ballsFaced += inn.balls;
    row.fours += inn.fours;
    row.sixes += inn.sixes;
    row.highest = Math.max(row.highest, inn.runs);
    row.dismissals = (row.dismissals || 0) + inn.out;
    if (inn.runs >= 50) row.fifties += 1;
    if (inn.runs >= 100) row.hundreds += 1;
  }
  for (const inn of bowlingInnings.values()) {
    const row = stats.get(inn.id);
    if (!row) continue;
    row.wickets += inn.wickets;
    row.runsConceded += inn.runs;
    row.ballsBowled += inn.balls;
    if (inn.wickets >= 5) row.fiveWicketHauls += 1;
    const [bestWickets, bestRuns] = row.bestBowling.split('/').map(Number);
    if (inn.wickets > bestWickets || (inn.wickets === bestWickets && inn.runs < bestRuns)) {
      row.bestBowling = `${inn.wickets}/${inn.runs}`;
    }
  }

  for (const row of stats.values()) {
    row.dismissals = row.dismissals || 0;
    row.battingAverage = row.dismissals ? Number((row.runs / row.dismissals).toFixed(2)) : row.runs;
    row.strikeRate = row.ballsFaced ? Number(((row.runs * 100) / row.ballsFaced).toFixed(2)) : 0;
    row.economy = row.ballsBowled ? Number(((row.runsConceded * 6) / row.ballsBowled).toFixed(2)) : 0;
  }

  for (const match of completedMatches) {
    for (const item of allPlayerPoints(match.id)) {
      if (stats.has(item.playerId)) stats.get(item.playerId).mvpPoints += item.total;
    }
  }

  return [...stats.values()];
}

function getPlayerProfile(playerId) {
  const player = get(
    `SELECT p.*, t.name AS team_name, t.short_name AS team_short, t.color AS team_color,
            t.logo_url AS team_logo
     FROM players p LEFT JOIN teams t ON t.id = p.team_id WHERE p.id = ?`,
    playerId
  );
  if (!player) return null;
  const career = computeCareer().find((row) => row.id === playerId) || null;
  const innings = all(
    `SELECT i.*, m.id AS match_id, m.title AS match_title, o.name AS opponent_name
     FROM balls b JOIN innings i ON i.id = b.inning_id JOIN matches m ON m.id = i.match_id
     LEFT JOIN teams o ON o.id = i.bowling_team_id
     WHERE b.batsman_id = ? AND b.undone = 0
     GROUP BY i.id ORDER BY m.created_at DESC LIMIT 20`,
    playerId
  );
  return {
    player: {
      ...player,
      photoUrl: player.photo_url || '/assets/player.svg',
      team: {
        name: player.team_name,
        shortName: player.team_short,
        color: player.team_color,
        logoUrl: player.team_logo
      }
    },
    career,
    recentInnings: innings.map((row) => ({
      matchId: row.match_id,
      matchTitle: row.match_title,
      opponent: row.opponent_name,
      runs: row.runs,
      balls: row.balls,
      overs: rules.overLabel(row.balls)
    }))
  };
}

function getLeaderboard(type = 'batsmen', limit = 10) {
  const career = computeCareer();
  if (type === 'bowlers') {
    return career
      .filter((row) => row.wickets > 0)
      .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
      .slice(0, limit);
  }
  if (type === 'mvp') {
    return career
      .filter((row) => row.mvpPoints > 0)
      .sort((a, b) => b.mvpPoints - a.mvpPoints)
      .slice(0, limit);
  }
  return career
    .filter((row) => row.runs > 0)
    .sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)
    .slice(0, limit);
}

module.exports = { computeCareer, getPlayerProfile, getLeaderboard };
