'use strict';

const { uuid, now, get, all, run, transaction } = require('../db/database');
const rules = require('./rules');
const { getLiveState } = require('./live');

class ScoringError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ScoringError';
    this.status = status;
  }
}

const fail = (message, status) => {
  throw new ScoringError(message, status);
};

function teamExists(id) {
  return Boolean(get('SELECT id FROM teams WHERE id = ?', id));
}

function playerOnTeam(playerId, teamId) {
  return Boolean(
    get(
      `SELECT p.id FROM players p
       JOIN match_squads ms ON ms.player_id = p.id
       WHERE p.id = ? AND ms.team_id = ? AND ms.is_playing = 1`,
      playerId,
      teamId
    )
  );
}

function playingXi(matchId, teamId) {
  const rows = all(
    `SELECT p.id FROM match_squads ms
     JOIN players p ON p.id = ms.player_id
     WHERE ms.match_id = ? AND ms.team_id = ? AND ms.is_playing = 1
     ORDER BY ms.rowid`,
    matchId,
    teamId
  );
  if (rows.length === 0) {
    return all(
      'SELECT id FROM players WHERE team_id = ? AND is_substitute = 0 ORDER BY jersey_no LIMIT 11',
      teamId
    );
  }
  return rows;
}

function defaultSquad(teamId) {
  return all(
    'SELECT id FROM players WHERE team_id = ? ORDER BY is_substitute, jersey_no LIMIT 13',
    teamId
  ).map((row) => row.id);
}

function insertSquad(matchId, teamId, ids, captainId) {
  for (const playerId of ids || []) {
    if (!get('SELECT id FROM players WHERE id = ?', playerId)) fail(`Unknown player ${playerId}`);
    const index = (ids || []).indexOf(playerId);
    run(
      `INSERT OR REPLACE INTO match_squads (match_id, team_id, player_id, is_playing, is_captain)
       VALUES (?, ?, ?, ?, ?)`,
      matchId,
      teamId,
      playerId,
      index < 11 ? 1 : 0,
      captainId ? (playerId === captainId ? 1 : 0) : index === 0 ? 1 : 0
    );
  }
}

function createMatch(input = {}) {
  const teamAId = input.teamAId || input.teamA;
  const teamBId = input.teamBId || input.teamB;
  if (!teamExists(teamAId) || !teamExists(teamBId)) fail('Both teams must exist', 404);
  if (teamAId === teamBId) fail('Teams must be different');

  const overs = rules.clampInt(input.overs, 1, 100, 20);
  const tossWinnerId = input.tossWinnerId || null;
  const tossChoice = input.tossChoice === 'bowl' ? 'bowl' : input.tossChoice === 'bat' ? 'bat' : null;
  let battingFirstId = input.battingFirstId || null;
  if (!battingFirstId && tossWinnerId && tossChoice) {
    battingFirstId = tossChoice === 'bat' ? tossWinnerId : tossWinnerId === teamAId ? teamBId : teamAId;
  }
  battingFirstId = battingFirstId || teamAId;
  const bowlingFirstId = battingFirstId === teamAId ? teamBId : teamAId;

  return transaction(() => {
    const id = input.id || uuid();
    const createdAt = now();
    run(
      `INSERT INTO matches
        (id, series_id, match_no, title, team_a_id, team_b_id, venue, overs,
         toss_winner_id, toss_choice, batting_first_id, status, phase, created_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'setup', 'first', ?, ?)`,
      id,
      input.seriesId || null,
      input.matchNo || null,
      input.title || `${teamAId} vs ${teamBId}`,
      teamAId,
      teamBId,
      input.venue || 'Main Ground',
      overs,
      tossWinnerId,
      tossChoice,
      battingFirstId,
      createdAt,
      input.notes || null
    );

    const squads = input.squads || {};
    insertSquad(id, teamAId, squads[teamAId] || defaultSquad(teamAId), squads.captainA);
    insertSquad(id, teamBId, squads[teamBId] || defaultSquad(teamBId), squads.captainB);

    const inningId = uuid();
    run(
      `INSERT INTO innings
        (id, match_id, innings_no, batting_team_id, bowling_team_id, created_at)
       VALUES (?, ?, 1, ?, ?, ?)`,
      inningId,
      id,
      battingFirstId,
      bowlingFirstId,
      createdAt
    );
    run('UPDATE matches SET current_inning_id = ? WHERE id = ?', inningId, id);
    return get('SELECT * FROM matches WHERE id = ?', id);
  });
}

function startMatch(matchId, input = {}) {
  const match = get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!match) fail('Match not found', 404);
  if (match.status !== 'setup') fail('Match has already started');

  return transaction(() => {
    const tossWinnerId = input.tossWinnerId || match.toss_winner_id;
    const tossChoice = input.tossChoice || match.toss_choice;
    const battingFirstId =
      input.battingFirstId ||
      match.batting_first_id ||
      (tossWinnerId && tossChoice === 'bat'
        ? tossWinnerId
        : tossWinnerId
          ? tossWinnerId === match.team_a_id
            ? match.team_b_id
            : match.team_a_id
          : match.team_a_id);
    const bowlingFirstId = battingFirstId === match.team_a_id ? match.team_b_id : match.team_a_id;

    run(
      `UPDATE matches SET toss_winner_id = ?, toss_choice = ?, batting_first_id = ?,
       status = 'live', phase = 'first', started_at = COALESCE(started_at, ?) WHERE id = ?`,
      tossWinnerId,
      tossChoice,
      battingFirstId,
      now(),
      matchId
    );
    const inning = get('SELECT * FROM innings WHERE match_id = ? AND innings_no = 1', matchId);
    const xi = playingXi(matchId, battingFirstId);
    const striker = input.strikerId || (xi[0] && xi[0].id);
    const nonStriker = input.nonStrikerId || (xi[1] && xi[1].id);
    if (!striker || !nonStriker) fail('Select two opening batsmen');
    run(
      `UPDATE innings SET batting_team_id = ?, bowling_team_id = ?,
       striker_id = ?, non_striker_id = ?, opening_batsman_id = ?, opening_partner_id = ?,
       current_bowler_id = ?, free_hit = 0 WHERE id = ?`,
      battingFirstId,
      bowlingFirstId,
      striker,
      nonStriker,
      striker,
      nonStriker,
      input.bowlerId || null,
      inning.id
    );
    run(
      'INSERT INTO match_events (match_id, type, label, created_at) VALUES (?, ?, ?, ?)',
      matchId,
      'toss',
      `Toss: ${tossWinnerId || battingFirstId} chose to ${tossChoice || 'bat'}`,
      now()
    );
    return getLiveState(matchId);
  });
}

function validateBallInput(match, inning, input) {
  const bowlerId = input.bowlerId || inning.current_bowler_id;
  if (!bowlerId) fail('Select a bowler for this over');
  if (!playerOnTeam(bowlerId, inning.bowling_team_id)) fail('Bowler is not in the bowling XI');
  if (inning.current_bowler_id && bowlerId !== inning.current_bowler_id) {
    fail('The current over must be completed before changing bowler');
  }
  if (!inning.striker_id || !inning.non_striker_id) fail('Opening batsmen are not set');

  const extraType = input.extraType || null;
  if (extraType && !rules.EXTRA_TYPES.includes(extraType)) fail('Invalid extra type');
  if (!['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'hit_ball_twice', 'handled_ball'].includes(
    input.wicketType || ''
  ) && input.wicket) {
    fail('Select a valid wicket type');
  }
  if (input.wicket && !input.newBatsmanId) fail('Select the incoming batsman');
  if (input.wicket && input.newBatsmanId === inning.striker_id) fail('Incoming batsman is already batting');
  if (input.wicket && input.newBatsmanId === inning.non_striker_id) fail('Incoming batsman is already batting');
  if (input.wicket && !playerOnTeam(input.newBatsmanId, inning.batting_team_id)) {
    fail('Incoming batsman is not in the batting XI');
  }
  if (input.wicket && ['caught', 'run_out', 'stumped'].includes(input.wicketType) && !input.fielderId) {
    fail('Select a fielder for this wicket');
  }
  if (inning.free_hit && input.wicket && input.wicketType !== 'run_out') {
    fail('Only a run-out is possible on a free hit');
  }
  if (input.wicketType === 'run_out') {
    const dismissed = input.dismissedBatsmanId || inning.striker_id;
    if (![inning.striker_id, inning.non_striker_id].includes(dismissed)) {
      fail('Run-out player must be one of the current batsmen');
    }
  }
  return bowlerId;
}

function applyBallToInnings(state, ball) {
  const legal = rules.isLegal(ball);
  const beforeBalls = state.balls;
  const beforeStriker = state.striker_id;
  const beforePartner = state.non_striker_id;
  let overCompleted = false;

  state.runs += ball.total_runs || 0;
  if (legal) state.balls += 1;
  if (ball.extra_type === 'wide') state.extras_wides += ball.total_runs || 0;
  if (ball.extra_type === 'no_ball') {
    state.extras_no_ball += (ball.penalty_runs || 0) + (ball.extra_runs || 0);
  }
  if (ball.extra_type === 'bye' || ball.secondary_extra_type === 'bye') {
    state.extras_bye += ball.extra_runs || 0;
  }
  if (ball.extra_type === 'leg_bye' || ball.secondary_extra_type === 'leg_bye') {
    state.extras_leg_bye += ball.extra_runs || 0;
  }
  if (ball.is_wicket) state.wickets += 1;
  state.free_hit = ball.extra_type === 'no_ball' ? 1 : 0;

  // Replace the dismissed batter before applying strike rotation.
  if (ball.is_wicket) {
    const dismissed = ball.dismissed_batsman_id || beforeStriker;
    if (dismissed === state.striker_id) state.striker_id = ball.new_batsman_id;
    else if (dismissed === state.non_striker_id) state.non_striker_id = ball.new_batsman_id;
    else fail('Dismissed batsman was not batting');
  }

  const rotationRuns = rules.partnershipRuns(ball);
  if (rotationRuns > 0 && rotationRuns % 2 === 1) {
    const temp = state.striker_id;
    state.striker_id = state.non_striker_id;
    state.non_striker_id = temp;
  }

  if (legal) {
    if (state.balls % 6 === 0) {
      const temp = state.striker_id;
      state.striker_id = state.non_striker_id;
      state.non_striker_id = temp;
      state.current_bowler_id = null;
      overCompleted = true;
    } else {
      state.current_bowler_id = ball.bowler_id;
    }
  } else if (!state.current_bowler_id) {
    // An illegal first delivery of an over still belongs to the selected bowler.
    state.current_bowler_id = ball.bowler_id;
  }

  return { overCompleted, beforeBalls, beforeStriker, beforePartner };
}

function activePartnership(inningId) {
  return get(
    'SELECT * FROM partnerships WHERE inning_id = ? AND end_ball IS NULL ORDER BY created_at DESC LIMIT 1',
    inningId
  );
}

function syncPartnership(match, inning, ball, runsForPartnership) {
  let active = activePartnership(inning.id);
  if (!active) {
    const id = uuid();
    run(
      `INSERT INTO partnerships (id, match_id, inning_id, batter1_id, batter2_id, runs, balls, start_ball, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      id,
      match.id,
      inning.id,
      ball.batsman_id,
      ball.partner_id,
      ball.legal_ball_number,
      now()
    );
    active = get('SELECT * FROM partnerships WHERE id = ?', id);
  }

  const pairMatches =
    [active.batter1_id, active.batter2_id].includes(ball.batsman_id) &&
    [active.batter1_id, active.batter2_id].includes(ball.partner_id);

  if (!pairMatches) {
    run('UPDATE partnerships SET end_ball = ? WHERE id = ?', ball.legal_ball_number, active.id);
    const id = uuid();
    run(
      `INSERT INTO partnerships (id, match_id, inning_id, batter1_id, batter2_id, runs, balls, start_ball, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      match.id,
      inning.id,
      ball.batsman_id,
      ball.partner_id,
      runsForPartnership,
      rules.isLegal(ball) ? 1 : 0,
      ball.legal_ball_number,
      now()
    );
    return;
  }

  run(
    'UPDATE partnerships SET runs = runs + ?, balls = balls + ? WHERE id = ?',
    runsForPartnership,
    rules.isLegal(ball) ? 1 : 0,
    active.id
  );

  if (ball.is_wicket) {
    const dismissed = ball.dismissed_batsman_id || ball.batsman_id;
    const survivor = dismissed === active.batter1_id ? active.batter2_id : active.batter1_id;
    run('UPDATE partnerships SET end_ball = ? WHERE id = ?', ball.legal_ball_number, active.id);
    const id = uuid();
    run(
      `INSERT INTO partnerships (id, match_id, inning_id, batter1_id, batter2_id, runs, balls, start_ball, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      id,
      match.id,
      inning.id,
      survivor,
      ball.new_batsman_id,
      ball.legal_ball_number,
      now()
    );
  }
}

function logEvents(match, inning, ball, stateAfter, events) {
  const add = (type, label, playerId = null) => {
    const event = {
      type,
      label,
      playerId,
      overLabel: rules.overLabel(stateAfter.balls),
      legalBallNumber: stateAfter.balls
    };
    run(
      `INSERT INTO match_events (match_id, inning_id, type, label, over_label, legal_ball_number, player_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      match.id,
      inning.id,
      type,
      label,
      event.overLabel,
      event.legalBallNumber,
      playerId,
      now()
    );
    events.push(event);
  };

  if (ball.batter_runs === 4) add('four', 'FOUR', ball.batsman_id);
  if (ball.batter_runs === 6) add('six', 'SIX', ball.batsman_id);
  if (ball.is_wicket) add('wicket', `WICKET: ${ball.wicket_type.replace(/_/g, ' ')}`, ball.dismissed_batsman_id);

  const batterRuns = get(
    `SELECT COALESCE(SUM(batter_runs), 0) AS runs FROM balls
     WHERE inning_id = ? AND batsman_id = ? AND undone = 0`,
    inning.id,
    ball.batsman_id
  ).runs;
  if (batterRuns === 50 || batterRuns === 100) add('milestone', `${batterRuns} runs`, ball.batsman_id);
  if (stateAfter.runs === 50 || stateAfter.runs === 100 || stateAfter.runs === 200) {
    add('team_milestone', `Team ${stateAfter.runs}`);
  }
}

function isInningsComplete(match, inning) {
  if (inning.is_super) return inning.balls >= 6 || inning.wickets >= 2;
  return inning.balls >= match.overs * 6 || inning.wickets >= 10;
}

function handleCompletion(match, state, events) {
  const target = match.revised_target || match.target || 0;

  // The chase ends the moment the target is reached, even mid-over.
  if (target && state.runs >= target) {
    if (match.phase === 'second') {
      const wicketsLeft = 10 - state.wickets;
      const chasingTeam = get('SELECT name FROM teams WHERE id = ?', state.batting_team_id).name;
      const resultText = `${chasingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
      run('UPDATE innings SET completed = 1 WHERE id = ?', state.id);
      if (isInningsComplete(match, state)) {
        events.push({ type: 'innings_complete', label: 'Innings complete', overLabel: rules.overLabel(state.balls) });
      }
      run(
        `UPDATE matches SET status = 'complete', phase = 'complete', result_text = ?, ended_at = ? WHERE id = ?`,
        resultText,
        now(),
        match.id
      );
      events.push({ type: 'result', label: resultText });
      return { matchComplete: true, resultText };
    }
    if (match.phase === 'super' && state.innings_no === 4) {
      const resultText = `${get('SELECT name FROM teams WHERE id = ?', state.batting_team_id).name} won the Super Over`;
      run('UPDATE innings SET completed = 1 WHERE id = ?', state.id);
      if (isInningsComplete(match, state)) {
        events.push({ type: 'innings_complete', label: 'Innings complete', overLabel: rules.overLabel(state.balls) });
      }
      run(
        `UPDATE matches SET status = 'complete', phase = 'complete', result_text = ?, ended_at = ? WHERE id = ?`,
        resultText,
        now(),
        match.id
      );
      events.push({ type: 'result', label: resultText });
      return { matchComplete: true, resultText };
    }
  }

  if (!isInningsComplete(match, state)) return {};
  run('UPDATE innings SET completed = 1 WHERE id = ?', state.id);
  events.push({ type: 'innings_complete', label: 'Innings complete', overLabel: rules.overLabel(state.balls) });

  if (match.phase === 'first') {
    const existing = get('SELECT id FROM innings WHERE match_id = ? AND innings_no = 2', match.id);
    let secondId = existing && existing.id;
    if (!secondId) {
      secondId = uuid();
      run(
        `INSERT INTO innings (id, match_id, innings_no, batting_team_id, bowling_team_id, created_at)
         VALUES (?, ?, 2, ?, ?, ?)`,
        secondId,
        match.id,
        get('SELECT bowling_team_id FROM innings WHERE id = ?', state.id).bowling_team_id,
        state.batting_team_id,
        now()
      );
    }
    run(
      `UPDATE matches SET status = 'innings_break', phase = 'second', current_inning_id = ?,
       target = ?, result_text = NULL WHERE id = ?`,
      secondId,
      state.runs + 1,
      match.id
    );
    return { inningsBreak: true, target: state.runs + 1 };
  }

  if (match.phase === 'second') {
    const chasingRuns = state.runs;
    const target = match.revised_target || match.target || 0;
    const firstInnings = get('SELECT * FROM innings WHERE match_id = ? AND innings_no = 1', match.id);
    const chasingTeam = get('SELECT name FROM teams WHERE id = ?', state.batting_team_id).name;
    const defendingTeam = get('SELECT name FROM teams WHERE id = ?', state.batting_team_id === match.team_a_id ? match.team_b_id : match.team_a_id).name;
    let resultText;
    if (chasingRuns >= target) {
      const wicketsLeft = 10 - state.wickets;
      resultText = `${chasingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (chasingRuns === target - 1) {
      resultText = 'Match tied';
    } else {
      const margin = firstInnings.runs - chasingRuns;
      resultText = `${defendingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
    run(
      `UPDATE matches SET status = 'complete', phase = 'complete', result_text = ?, ended_at = ? WHERE id = ?`,
      resultText,
      now(),
      match.id
    );
    events.push({ type: 'result', label: resultText });
    return { matchComplete: true, resultText };
  }

  if (match.phase === 'super') {
    if (state.innings_no === 3) {
      let superSecond = get('SELECT id FROM innings WHERE match_id = ? AND innings_no = 4', match.id);
      if (!superSecond) {
        superSecond = { id: uuid() };
        run(
          `INSERT INTO innings (id, match_id, innings_no, batting_team_id, bowling_team_id, is_super, created_at)
           VALUES (?, ?, 4, ?, ?, 1, ?)`,
          superSecond.id,
          match.id,
          state.bowling_team_id,
          state.batting_team_id,
          now()
        );
      }
      run(
        `UPDATE matches SET status = 'innings_break', current_inning_id = ?, target = ? WHERE id = ?`,
        superSecond.id,
        state.runs + 1,
        match.id
      );
      return { inningsBreak: true, superOver: true, target: state.runs + 1 };
    }
    const firstSuper = get('SELECT * FROM innings WHERE match_id = ? AND innings_no = 3', match.id);
    let resultText;
    if (state.runs >= (match.target || 0)) {
      resultText = `${get('SELECT name FROM teams WHERE id = ?', state.batting_team_id).name} won the Super Over`;
    } else if (state.runs === (match.target || 0) - 1) {
      resultText = 'Super Over tied';
    } else {
      resultText = `${get('SELECT name FROM teams WHERE id = ?', firstSuper.batting_team_id).name} won the Super Over`;
    }
    run(
      `UPDATE matches SET status = 'complete', phase = 'complete', result_text = ?, ended_at = ? WHERE id = ?`,
      resultText,
      now(),
      match.id
    );
    events.push({ type: 'result', label: resultText });
    return { matchComplete: true, resultText };
  }

  return {};
}

function recordBall(matchId, input = {}) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match) fail('Match not found', 404);
    if (match.status !== 'live') fail('Match is not live');
    const inning = get('SELECT * FROM innings WHERE id = ?', match.current_inning_id);
    if (!inning || inning.completed) fail('Current innings is already complete');

    const bowlerId = validateBallInput(match, inning, input);
    const extraType = input.extraType || null;
    const rawRuns = rules.clampInt(input.runs, 0, 36, 0);
    const extraRunsByRuns =
      extraType === 'bye' || extraType === 'leg_bye' || (extraType === 'wide' && input.extraRuns === undefined)
        ? input.runs
        : input.extraRuns;
    const extraRuns = rules.clampInt(extraRunsByRuns, 0, 36, 0);

    let batterRuns = 0;
    let totalRuns = 0;
    let penaltyRuns = 0;
    let effectiveExtraRuns = 0;
    let secondaryExtraType = null;

    if (extraType === 'wide') {
      penaltyRuns = 1;
      effectiveExtraRuns = extraRuns;
      totalRuns = 1 + extraRuns;
    } else if (extraType === 'no_ball') {
      penaltyRuns = 1;
      batterRuns = rawRuns;
      effectiveExtraRuns = extraRuns;
      secondaryExtraType = input.secondaryExtraType || null;
      if (secondaryExtraType && !['bye', 'leg_bye'].includes(secondaryExtraType)) fail('Invalid secondary extra');
      totalRuns = 1 + batterRuns + effectiveExtraRuns;
    } else if (extraType === 'bye' || extraType === 'leg_bye') {
      effectiveExtraRuns = extraRuns;
      totalRuns = effectiveExtraRuns;
    } else {
      batterRuns = rawRuns;
      totalRuns = batterRuns;
    }

    const dismissed =
      input.wicketType === 'run_out' ? input.dismissedBatsmanId || inning.striker_id : inning.striker_id;
    const state = { ...inning };
    const previousSequence = get(
      'SELECT COALESCE(MAX(sequence), 0) AS seq FROM balls WHERE inning_id = ?',
      inning.id
    ).seq;
    const ball = {
      match_id: matchId,
      inning_id: inning.id,
      sequence: previousSequence + 1,
      over_number: Math.floor(inning.balls / 6) + 1,
      ball_in_over: (inning.balls % 6) + 1,
      legal_ball_number: rules.isLegal({ extra_type: extraType }) ? inning.balls + 1 : inning.balls,
      batsman_id: inning.striker_id,
      partner_id: inning.non_striker_id,
      bowler_id: bowlerId,
      batter_runs: batterRuns,
      total_runs: totalRuns,
      extra_type: extraType,
      extra_runs: effectiveExtraRuns,
      secondary_extra_type: secondaryExtraType,
      penalty_runs: penaltyRuns,
      is_wicket: input.wicket ? 1 : 0,
      wicket_type: input.wicket ? input.wicketType : null,
      dismissed_batsman_id: input.wicket ? dismissed : null,
      new_batsman_id: input.wicket ? input.newBatsmanId : null,
      fielder_id: input.fielderId || null,
      is_free_hit: inning.free_hit ? 1 : 0,
      is_powerplay: inning.balls < rules.powerplayOvers(match.overs) * 6 ? 1 : 0,
      timestamp: now(),
      undone: 0
    };

    const meta = applyBallToInnings(state, ball);

    const result = run(
      `INSERT INTO balls
        (match_id, inning_id, sequence, over_number, ball_in_over, legal_ball_number,
         batsman_id, bowler_id, batter_runs, total_runs, extra_type, extra_runs,
         secondary_extra_type, penalty_runs, partner_id, dismissed_batsman_id, is_wicket,
         wicket_type, fielder_id, new_batsman_id, is_free_hit, is_powerplay, timestamp, undone)
       VALUES
        (@match_id, @inning_id, @sequence, @over_number, @ball_in_over, @legal_ball_number,
         @batsman_id, @bowler_id, @batter_runs, @total_runs, @extra_type, @extra_runs,
         @secondary_extra_type, @penalty_runs, @partner_id, @dismissed_batsman_id, @is_wicket,
         @wicket_type, @fielder_id, @new_batsman_id, @is_free_hit, @is_powerplay, @timestamp, @undone)`,
      ball
    );

    run(
      `UPDATE innings SET runs = ?, wickets = ?, balls = ?, extras_wides = ?, extras_no_ball = ?,
       extras_bye = ?, extras_leg_bye = ?, striker_id = ?, non_striker_id = ?,
       current_bowler_id = ?, free_hit = ? WHERE id = ?`,
      state.runs,
      state.wickets,
      state.balls,
      state.extras_wides,
      state.extras_no_ball,
      state.extras_bye,
      state.extras_leg_bye,
      state.striker_id,
      state.non_striker_id,
      state.current_bowler_id,
      state.free_hit,
      state.id
    );

    syncPartnership(match, state, ball, rules.partnershipRuns(ball));

    const events = [];
    if (meta.overCompleted) {
      events.push({ type: 'over_complete', label: `End of over ${Math.ceil(state.balls / 6)}` });
    }
    logEvents(match, state, { ...ball, id: result.lastInsertRowid }, state, events);
    if (ball.is_free_hit) events.push({ type: 'free_hit', label: 'Free Hit' });
    const completion = handleCompletion(match, state, events);

    return {
      ballId: Number(result.lastInsertRowid),
      ball,
      events,
      ...completion,
      state: getLiveState(matchId)
    };
  });
}

function rebuildInnings(matchId, inningId) {
  const inning = get('SELECT * FROM innings WHERE id = ?', inningId);
  if (!inning) fail('Innings not found', 404);
  run(
    `UPDATE innings SET runs = 0, wickets = 0, balls = 0, extras_wides = 0, extras_no_ball = 0,
     extras_bye = 0, extras_leg_bye = 0, completed = 0,
     striker_id = ?, non_striker_id = ?, current_bowler_id = NULL, free_hit = 0 WHERE id = ?`,
    inning.opening_batsman_id,
    inning.opening_partner_id,
    inningId
  );
  run('DELETE FROM partnerships WHERE inning_id = ?', inningId);
  run('DELETE FROM match_events WHERE inning_id = ?', inningId);

  const match = get('SELECT * FROM matches WHERE id = ?', matchId);
  const balls = all('SELECT * FROM balls WHERE inning_id = ? AND undone = 0 ORDER BY sequence', inningId);
  for (const ball of balls) {
    const state = { ...get('SELECT * FROM innings WHERE id = ?', inningId) };
    applyBallToInnings(state, ball);
    run(
      `UPDATE innings SET runs = ?, wickets = ?, balls = ?, extras_wides = ?, extras_no_ball = ?,
       extras_bye = ?, extras_leg_bye = ?, striker_id = ?, non_striker_id = ?,
       current_bowler_id = ?, free_hit = ? WHERE id = ?`,
      state.runs,
      state.wickets,
      state.balls,
      state.extras_wides,
      state.extras_no_ball,
      state.extras_bye,
      state.extras_leg_bye,
      state.striker_id,
      state.non_striker_id,
      state.current_bowler_id,
      state.free_hit,
      inningId
    );
    syncPartnership(match, state, ball, rules.partnershipRuns(ball));
    logEvents(match, state, ball, state, []);
  }

  if (inning.innings_no === 1) {
    run('DELETE FROM innings WHERE match_id = ? AND innings_no = 2', matchId);
    run(
      `UPDATE matches SET status = 'live', phase = 'first', current_inning_id = ?,
       target = NULL, revised_target = NULL, result_text = NULL, ended_at = NULL WHERE id = ?`,
      inningId,
      matchId
    );
  } else {
    run(
      `UPDATE matches SET status = 'live', phase = ?, current_inning_id = ?,
       result_text = NULL, ended_at = NULL WHERE id = ?`,
      inning.innings_no >= 3 ? 'super' : 'second',
      inningId,
      matchId
    );
  }
}

function undoLastBall(matchId) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match) fail('Match not found', 404);
    if (match.status === 'complete') fail('Cannot undo after the match is complete');
    const inning = get('SELECT * FROM innings WHERE id = ?', match.current_inning_id);
    if (!inning) fail('Innings not found', 404);
    const last = get(
      'SELECT * FROM balls WHERE inning_id = ? AND undone = 0 ORDER BY sequence DESC LIMIT 1',
      inning.id
    );
    if (!last) fail('Nothing to undo');

    run('UPDATE balls SET undone = 1 WHERE id = ?', last.id);
    rebuildInnings(matchId, inning.id);
    return { undoneBallId: last.id, state: getLiveState(matchId) };
  });
}

function swapBatsmen(matchId) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match || match.status !== 'live') fail('Match is not live');
    const inning = get('SELECT * FROM innings WHERE id = ?', match.current_inning_id);
    run(
      'UPDATE innings SET striker_id = ?, non_striker_id = ? WHERE id = ?',
      inning.non_striker_id,
      inning.striker_id,
      inning.id
    );
    run(
      'INSERT INTO match_events (match_id, inning_id, type, label, created_at) VALUES (?, ?, ?, ?, ?)',
      matchId,
      inning.id,
      'swap',
      'Batsmen swapped',
      now()
    );
    return getLiveState(matchId);
  });
}

function setBowler(matchId, bowlerId) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match || match.status !== 'live') fail('Match is not live');
    const inning = get('SELECT * FROM innings WHERE id = ?', match.current_inning_id);
    if (!playerOnTeam(bowlerId, inning.bowling_team_id)) fail('Bowler is not in the bowling XI');
    if (inning.balls % 6 !== 0) fail('A bowler can only be changed at the end of an over');
    run('UPDATE innings SET current_bowler_id = ? WHERE id = ?', bowlerId, inning.id);
    return getLiveState(matchId);
  });
}

function startNextInnings(matchId, input = {}) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match || match.status !== 'innings_break') fail('Match is not at an innings break');
    const inning = get('SELECT * FROM innings WHERE id = ?', match.current_inning_id);
    if (!inning) fail('Innings not found');
    const xi = playingXi(matchId, inning.batting_team_id);
    const striker = input.strikerId || (xi[0] && xi[0].id);
    const nonStriker = input.nonStrikerId || (xi[1] && xi[1].id);
    if (!striker || !nonStriker) fail('Select two opening batsmen');
    run(
      `UPDATE innings SET striker_id = ?, non_striker_id = ?, opening_batsman_id = ?,
       opening_partner_id = ?, current_bowler_id = ? WHERE id = ?`,
      striker,
      nonStriker,
      striker,
      nonStriker,
      input.bowlerId || null,
      inning.id
    );
    run(
      `UPDATE matches SET status = 'live', phase = ?, started_at = COALESCE(started_at, ?) WHERE id = ?`,
      inning.innings_no >= 3 ? 'super' : 'second',
      now(),
      matchId
    );
    return getLiveState(matchId);
  });
}

function createSuperOver(matchId) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match || match.status !== 'complete') fail('Super Over can only follow a completed tied match');
    if (!/tied/i.test(match.result_text || '')) fail('Super Over is only available for a tie');
    const existing = get('SELECT id FROM innings WHERE match_id = ? AND innings_no = 3', matchId);
    if (existing) fail('Super Over already exists');

    const firstBatting = match.batting_first_id;
    const id3 = uuid();
    const id4 = uuid();
    run(
      `INSERT INTO innings (id, match_id, innings_no, batting_team_id, bowling_team_id, is_super, created_at)
       VALUES (?, ?, 3, ?, ?, 1, ?)`,
      id3,
      matchId,
      firstBatting,
      firstBatting === match.team_a_id ? match.team_b_id : match.team_a_id,
      now()
    );
    run(
      `INSERT INTO innings (id, match_id, innings_no, batting_team_id, bowling_team_id, is_super, created_at)
       VALUES (?, ?, 4, ?, ?, 1, ?)`,
      id4,
      matchId,
      firstBatting === match.team_a_id ? match.team_b_id : match.team_a_id,
      firstBatting,
      now()
    );
    run(
      `UPDATE matches SET status = 'innings_break', phase = 'super', current_inning_id = ?,
       result_text = NULL, ended_at = NULL WHERE id = ?`,
      id3,
      matchId
    );
    return getLiveState(matchId);
  });
}

function finishMatch(matchId, input = {}) {
  return transaction(() => {
    const match = get('SELECT * FROM matches WHERE id = ?', matchId);
    if (!match) fail('Match not found', 404);
    if (!input.resultText && !match.result_text) fail('Result text is required');
    run(
      `UPDATE matches SET status = 'complete', phase = 'complete', result_text = ?,
       motm_player_id = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ?`,
      input.resultText || match.result_text,
      input.motmPlayerId || match.motm_player_id,
      now(),
      matchId
    );
    return getLiveState(matchId);
  });
}

function deleteMatch(matchId) {
  return transaction(() => {
    const result = run('DELETE FROM matches WHERE id = ?', matchId);
    if (!result.changes) fail('Match not found', 404);
    return { deleted: matchId };
  });
}

module.exports = {
  ScoringError,
  createMatch,
  startMatch,
  recordBall,
  undoLastBall,
  swapBatsmen,
  setBowler,
  startNextInnings,
  createSuperOver,
  finishMatch,
  deleteMatch,
  playingXi
};
