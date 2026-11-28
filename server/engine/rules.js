'use strict';

// Shared, dependency-free cricket rules used by the scoring engine and reports.

const EXTRA_TYPES = ['wide', 'no_ball', 'bye', 'leg_bye'];
const WICKET_TYPES = ['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'hit_ball_twice', 'handled_ball'];

const isLegal = (ball) => ball.extra_type !== 'wide' && ball.extra_type !== 'no_ball';

function clampInt(value, min, max, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function overLabel(balls) {
  const overs = Math.floor(balls / 6);
  const rem = balls % 6;
  return rem ? `${overs}.${rem}` : `${overs}`;
}

function formatOvers(balls) {
  return overLabel(balls);
}

function powerplayOvers(totalOvers) {
  if (totalOvers <= 5) return 2;
  if (totalOvers <= 10) return 3;
  if (totalOvers <= 20) return 6;
  return Math.min(10, Math.floor(totalOvers * 0.4));
}

// Runs that count for the partnership: runs off the bat plus byes/leg-byes,
// never wide penalties or no-ball penalties.
function partnershipRuns(ball) {
  let runs = ball.batter_runs || 0;
  if (ball.extra_type === 'bye' || ball.extra_type === 'leg_bye') runs += ball.extra_runs || 0;
  if (ball.secondary_extra_type === 'bye' || ball.secondary_extra_type === 'leg_bye') {
    runs += ball.extra_runs || 0;
  }
  return runs;
}

function bowlerRunsConceded(ball) {
  const isBye = ball.extra_type === 'bye' || ball.extra_type === 'leg_bye';
  if (isBye) return 0;
  if (ball.secondary_extra_type === 'bye' || ball.secondary_extra_type === 'leg_bye') {
    return (ball.penalty_runs || 0) + (ball.batter_runs || 0);
  }
  return ball.total_runs || 0;
}

function bowlerWicket(ball) {
  return ball.is_wicket && ball.wicket_type && ball.wicket_type !== 'run_out' ? 1 : 0;
}

function runRate(runs, balls) {
  return balls > 0 ? Number(((runs * 6) / balls).toFixed(2)) : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

module.exports = {
  EXTRA_TYPES,
  WICKET_TYPES,
  isLegal,
  clampInt,
  overLabel,
  formatOvers,
  powerplayOvers,
  partnershipRuns,
  bowlerRunsConceded,
  bowlerWicket,
  runRate,
  clamp
};
