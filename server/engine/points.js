'use strict';

const { get, all } = require('../db/database');
const rules = require('./rules');

// Transparent MVP points formula (documented in README). Every component is
// derived from ball logs, so recalculation after undo is automatic.
function playerMatchPoints(matchId, playerId) {
  const balls = all(
    'SELECT * FROM balls WHERE match_id = ? AND undone = 0',
    matchId
  );
  const batting = balls.filter((b) => b.batsman_id === playerId);
  const bowling = balls.filter((b) => b.bowler_id === playerId);
  const battingRuns = batting.reduce((sum, b) => sum + (b.batter_runs || 0), 0);
  const fours = batting.filter((b) => b.batter_runs === 4).length;
  const sixes = batting.filter((b) => b.batter_runs === 6).length;
  const ballsFaced = batting.filter((b) => rules.isLegal(b) || b.extra_type === 'no_ball').length;
  const wickets = bowling.reduce((sum, b) => sum + rules.bowlerWicket(b), 0);
  const runsConceded = bowling.reduce((sum, b) => sum + rules.bowlerRunsConceded(b), 0);
  const bowlingBalls = bowling.filter(rules.isLegal).length;
  const catches = balls.filter((b) => b.is_wicket && b.fielder_id === playerId && b.wicket_type === 'caught').length;
  const runOuts = balls.filter((b) => b.is_wicket && b.fielder_id === playerId && b.wicket_type === 'run_out').length;
  const stumpings = balls.filter((b) => b.is_wicket && b.fielder_id === playerId && b.wicket_type === 'stumped').length;
  const economy = bowlingBalls ? (runsConceded * 6) / bowlingBalls : 0;
  const strikeRate = ballsFaced ? (battingRuns * 100) / ballsFaced : 0;

  const breakdown = {
    runs: battingRuns * 1,
    boundaries: fours * 2 + sixes * 4,
    battingBonus: (battingRuns >= 50 ? 20 : 0) + (battingRuns >= 100 ? 35 : 0),
    strikeRateBonus: ballsFaced >= 10 ? Math.max(0, Math.round((strikeRate - 100) / 5)) : 0,
    wickets: wickets * 18,
    bowlingBonus:
      (wickets >= 4 ? 15 : 0) + (wickets >= 5 ? 20 : 0) +
      (bowlingBalls >= 6 && economy < 6 ? 10 : 0),
    fielding: catches * 6 + runOuts * 10 + stumpings * 8
  };
  const total = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  return { playerId, breakdown, total };
}

function matchMvp(matchId) {
  const players = all(
    `SELECT DISTINCT p.id, p.name FROM players p
     WHERE p.id IN (SELECT batsman_id FROM balls WHERE match_id = ?)
        OR p.id IN (SELECT bowler_id FROM balls WHERE match_id = ?)
        OR p.id IN (SELECT fielder_id FROM balls WHERE match_id = ? AND fielder_id IS NOT NULL)`,
    matchId,
    matchId,
    matchId
  );
  const match = get('SELECT motm_player_id FROM matches WHERE id = ?', matchId);
  return players
    .map((player) => {
      const points = playerMatchPoints(matchId, player.id);
      return {
        ...player,
        ...points,
        isMotm: match && match.motm_player_id === player.id
      };
    })
    .sort((a, b) => b.total - a.total);
}

function allPlayerPoints(matchId) {
  const ids = new Set();
  const balls = all('SELECT * FROM balls WHERE match_id = ? AND undone = 0', matchId);
  for (const ball of balls) {
    [ball.batsman_id, ball.bowler_id, ball.fielder_id].forEach((id) => id && ids.add(id));
  }
  return [...ids].map((id) => ({ playerId: id, total: playerMatchPoints(matchId, id).total }));
}

module.exports = { playerMatchPoints, matchMvp, allPlayerPoints };
