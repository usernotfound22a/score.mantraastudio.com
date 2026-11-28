'use strict';

const { get, all } = require('../db/database');
const rules = require('./rules');

function playerName(id) {
  if (!id) return '';
  const row = get('SELECT name FROM players WHERE id = ?', id);
  return row ? row.name : '';
}

function teamInfo(id) {
  if (!id) return null;
  const row = get('SELECT id, name, short_name, color, logo_url FROM teams WHERE id = ?', id);
  return row || null;
}

const LEGAL_SQL = `(extra_type IS NULL OR (extra_type != 'wide' AND extra_type != 'no_ball'))`;

function inningBalls(inningId) {
  return all('SELECT * FROM balls WHERE inning_id = ? AND undone = 0 ORDER BY sequence', inningId);
}

function ballDisplay(ball) {
  if (ball.is_wicket) return 'W';
  if (ball.extra_type === 'wide') return ball.extra_runs > 0 ? `W${ball.extra_runs + 1}` : 'Wd';
  if (ball.extra_type === 'no_ball') return ball.batter_runs || ball.extra_runs ? `NB${ball.batter_runs + ball.extra_runs}` : 'NB';
  if (ball.extra_type === 'bye') return `B${ball.extra_runs}`;
  if (ball.extra_type === 'leg_bye') return `LB${ball.extra_runs}`;
  if (ball.batter_runs === 0) return '•';
  return String(ball.batter_runs);
}

function batterStats(inningId, balls) {
  const grouped = new Map();
  for (const ball of balls) {
    const id = ball.batsman_id;
    if (!grouped.has(id)) {
      grouped.set(id, { id, name: playerName(id), runs: 0, ballsFaced: 0, fours: 0, sixes: 0 });
    }
    const row = grouped.get(id);
    row.runs += ball.batter_runs || 0;
    if (rules.isLegal(ball) || ball.extra_type === 'no_ball') row.ballsFaced += 1;
    if (ball.batter_runs === 4) row.fours += 1;
    if (ball.batter_runs === 6) row.sixes += 1;
  }
  return [...grouped.values()].map((row) => ({
    ...row,
    strikeRate: row.ballsFaced ? Number(((row.runs * 100) / row.ballsFaced).toFixed(2)) : 0
  }));
}

function bowlerStats(inningId, balls) {
  const grouped = new Map();
  const perOver = new Map();
  for (const ball of balls) {
    const id = ball.bowler_id;
    if (!grouped.has(id)) {
      grouped.set(id, {
        id,
        name: playerName(id),
        runs: 0,
        wickets: 0,
        balls: 0,
        maidens: 0,
        wides: 0,
        noBalls: 0
      });
    }
    const row = grouped.get(id);
    row.runs += rules.bowlerRunsConceded(ball);
    row.wickets += rules.bowlerWicket(ball);
    if (rules.isLegal(ball)) row.balls += 1;
    if (ball.extra_type === 'wide') row.wides += 1;
    if (ball.extra_type === 'no_ball') row.noBalls += 1;
    const key = `${id}:${ball.over_number}`;
    if (!perOver.has(key)) perOver.set(key, { id, runs: 0, balls: 0 });
    const over = perOver.get(key);
    over.runs += rules.bowlerRunsConceded(ball);
    if (rules.isLegal(ball)) over.balls += 1;
  }
  for (const over of perOver.values()) {
    if (over.runs === 0 && over.balls > 0 && grouped.has(over.id)) {
      grouped.get(over.id).maidens += 1;
    }
  }
  return [...grouped.values()].map((row) => ({
    ...row,
    overs: rules.overLabel(row.balls),
    economy: row.balls ? Number(((row.runs * 6) / row.balls).toFixed(2)) : 0
  }));
}

function fallOfWickets(inningId, balls) {
  const result = [];
  let runningRuns = 0;
  for (const ball of balls) {
    if (ball.is_wicket) {
      result.push({
        player: playerName(ball.dismissed_batsman_id),
        runs: runningRuns,
        wicketNumber: result.length + 1,
        over: rules.overLabel(ball.legal_ball_number),
        type: ball.wicket_type,
        bowler: playerName(ball.bowler_id),
        fielder: playerName(ball.fielder_id)
      });
    }
    runningRuns += ball.total_runs || 0;
  }
  return result;
}

function overSummary(balls, maxOvers) {
  const grouped = new Map();
  for (const ball of balls) {
    const over = Math.floor(ball.legal_ball_number / 6) + (rules.isLegal(ball) ? 0 : 0);
    const key = ball.over_number || over;
    if (!grouped.has(key)) grouped.set(key, { over: key, runs: 0, wickets: 0, balls: [] });
    const row = grouped.get(key);
    row.runs += ball.total_runs || 0;
    row.wickets += ball.is_wicket ? 1 : 0;
    row.balls.push(ballDisplay(ball));
  }
  return [...grouped.values()].sort((a, b) => a.over - b.over).slice(0, maxOvers + 2);
}

function winProbability(match, inning, balls) {
  const totalBalls = match.overs * 6 || 120;
  const crr = rules.runRate(inning.runs, inning.balls);
  const target = match.revised_target || match.target;

  if (!target || match.phase === 'first') {
    // Before the chase the probability is a simple form-guide heuristic around 50%.
    return Number(rules.clamp(50 + (crr - 8) * 4, 5, 95).toFixed(1));
  }
  if (!inning.balls) return 50;

  // Logistic model: compare actual runs with a linear "par" score, with
  // uncertainty shrinking as the innings progresses (more balls = more certainty).
  const par = (target * inning.balls) / totalBalls;
  const spread = Math.max(5, Math.sqrt(inning.balls + 1) * 4);
  const z = (inning.runs - par) / spread;
  return Number((100 / (1 + Math.exp(-z))).toFixed(1));
}

function buildInningsData(match, inning) {
  const balls = inning ? inningBalls(inning.id) : [];
  const batters = batterStats(inning ? inning.id : '', balls);
  const bowlers = bowlerStats(inning ? inning.id : '', balls);
  const partnerships = inning
    ? all('SELECT * FROM partnerships WHERE inning_id = ? ORDER BY start_ball', inning.id)
    : [];
  const activePartnership = inning
    ? get('SELECT * FROM partnerships WHERE inning_id = ? AND end_ball IS NULL ORDER BY start_ball DESC LIMIT 1', inning.id)
    : null;

  return {
    id: inning ? inning.id : null,
    inningsNo: inning ? inning.innings_no : null,
    battingTeam: inning ? teamInfo(inning.batting_team_id) : null,
    bowlingTeam: inning ? teamInfo(inning.bowling_team_id) : null,
    runs: inning ? inning.runs : 0,
    wickets: inning ? inning.wickets : 0,
    balls: inning ? inning.balls : 0,
    overs: rules.overLabel(inning ? inning.balls : 0),
    runRate: rules.runRate(inning ? inning.runs : 0, inning ? inning.balls : 0),
    extras: inning
      ? {
          wides: inning.extras_wides,
          noBalls: inning.extras_no_ball,
          byes: inning.extras_bye,
          legByes: inning.extras_leg_bye,
          total:
            inning.extras_wides + inning.extras_no_ball + inning.extras_bye + inning.extras_leg_bye
        }
      : { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    isSuper: inning ? Boolean(inning.is_super) : false,
    completed: inning ? Boolean(inning.completed) : false,
    batters: batters.map((row) => ({
      ...row,
      onStrike: inning ? row.id === inning.striker_id : false
    })),
    bowlers,
    fallOfWickets: fallOfWickets(inning ? inning.id : '', balls),
    partnerships: partnerships.map((row) => ({
      ...row,
      batter1Name: playerName(row.batter1_id),
      batter2Name: playerName(row.batter2_id)
    })),
    activePartnership: activePartnership
      ? {
          runs: activePartnership.runs,
          balls: activePartnership.balls,
          batter1: playerName(activePartnership.batter1_id),
          batter2: playerName(activePartnership.batter2_id)
        }
      : null,
    lastBalls: balls.slice(-6).map(ballDisplay),
    overSummary: overSummary(balls, match.overs),
    allBalls: balls.map((ball) => ({
      ...ball,
      label: ballDisplay(ball),
      over: `${ball.over_number}.${ball.ball_in_over}`
    }))
  };
}

function getLiveState(matchId) {
  const match = get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!match) return null;
  const inningsRows = all('SELECT * FROM innings WHERE match_id = ? ORDER BY innings_no', matchId);
  const currentRow = inningsRows.find((row) => row.id === match.current_inning_id) || null;
  const current = buildInningsData(match, currentRow);
  const target = match.revised_target || match.target || 0;
  const runsNeeded = match.phase === 'second' || match.phase === 'super' ? Math.max(0, target - current.runs) : 0;
  const maxBalls = (currentRow && currentRow.is_super ? 1 : match.overs) * 6;
  const ballsLeft = Math.max(0, maxBalls - current.balls);
  const projected = current.balls ? Math.round((current.runs * (maxBalls / current.balls)) || 0) : 0;
  const events = all(
    'SELECT * FROM match_events WHERE match_id = ? ORDER BY id DESC LIMIT 40',
    matchId
  ).reverse();
  const squads = {
    [match.team_a_id]: all(
      `SELECT p.* FROM match_squads ms JOIN players p ON p.id = ms.player_id
       WHERE ms.match_id = ? AND ms.team_id = ? ORDER BY ms.rowid`,
      matchId,
      match.team_a_id
    ),
    [match.team_b_id]: all(
      `SELECT p.* FROM match_squads ms JOIN players p ON p.id = ms.player_id
       WHERE ms.match_id = ? AND ms.team_id = ? ORDER BY ms.rowid`,
      matchId,
      match.team_b_id
    )
  };

  const zeroBatter = (id, onStrike) =>
    id
      ? {
          id,
          name: playerName(id),
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          onStrike
        }
      : null;
  const striker =
    current.batters.find((b) => b.id === (currentRow && currentRow.striker_id)) ||
    zeroBatter(currentRow && currentRow.striker_id, true);
  const nonStriker =
    current.batters.find((b) => b.id === (currentRow && currentRow.non_striker_id)) ||
    zeroBatter(currentRow && currentRow.non_striker_id, false);
  const bowler =
    current.bowlers.find((b) => b.id === (currentRow && currentRow.current_bowler_id)) ||
    (currentRow && currentRow.current_bowler_id
      ? {
          id: currentRow.current_bowler_id,
          name: playerName(currentRow.current_bowler_id),
          runs: 0,
          wickets: 0,
          balls: 0,
          overs: '0',
          maidens: 0,
          economy: 0
        }
      : null);

  return {
    match: {
      id: match.id,
      title: match.title,
      matchNo: match.match_no,
      venue: match.venue,
      seriesId: match.series_id,
      status: match.status,
      phase: match.phase,
      overs: match.overs,
      target,
      revisedTarget: match.revised_target,
      resultText: match.result_text,
      motmPlayerId: match.motm_player_id,
      tossWinnerId: match.toss_winner_id,
      tossChoice: match.toss_choice,
      battingFirstId: match.batting_first_id,
      startedAt: match.started_at,
      endedAt: match.ended_at,
      powerplayOvers: rules.powerplayOvers(match.overs),
      teamA: teamInfo(match.team_a_id),
      teamB: teamInfo(match.team_b_id)
    },
    innings: current,
    allInnings: inningsRows.map((row) => buildInningsData(match, row)),
    striker,
    nonStriker,
    bowler,
    freeHit: Boolean(currentRow && currentRow.free_hit),
    powerplay: Boolean(currentRow && currentRow.balls < rules.powerplayOvers(match.overs) * 6),
    chase: {
      target,
      runsNeeded,
      ballsLeft,
      requiredRunRate: ballsLeft ? Number(((runsNeeded * 6) / ballsLeft).toFixed(2)) : 0,
      projectedScore: projected,
      winProbability: winProbability(match, currentRow || { runs: 0, balls: 0 }, []),
      statusText:
        match.status === 'complete'
          ? match.result_text
          : match.status === 'innings_break'
            ? `Target ${target}`
            : runsNeeded
              ? `${runsNeeded} runs needed from ${ballsLeft} balls`
              : 'Innings in progress'
    },
    squads,
    events,
    updatedAt: new Date().toISOString()
  };
}

function getScorecard(matchId) {
  const state = getLiveState(matchId);
  if (!state) return null;
  return {
    match: state.match,
    innings: state.allInnings,
    events: state.events,
    generatedAt: new Date().toISOString()
  };
}

module.exports = {
  getLiveState,
  getScorecard,
  playerName,
  teamInfo,
  ballDisplay,
  batterStats,
  bowlerStats,
  fallOfWickets,
  overSummary,
  winProbability
};
