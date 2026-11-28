'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');

process.env.DB_PATH = path.join(os.tmpdir(), `cricket-test-${process.pid}-${Date.now()}.db`);
process.env.AUTH_ENABLED = 'false';

const { ensureSeed } = require('../server/db/seed');
const scoring = require('../server/engine/scoring');
const { getLiveState } = require('../server/engine/live');
const { generateReport, renderReportPdfBuffer } = require('../server/engine/report');
const { computeCareer } = require('../server/engine/career');
const auth = require('../server/utils/auth');

ensureSeed();

let matchId;

function ball(payload) {
  return scoring.recordBall(matchId, payload);
}

test('match setup and start sets openers', () => {
  const match = scoring.createMatch({
    id: `test_match_${Date.now()}`,
    title: 'Engine test match',
    teamAId: 'team_mumbai',
    teamBId: 'team_kathmandu',
    overs: 2,
    battingFirstId: 'team_mumbai'
  });
  matchId = match.id;
  const state = scoring.startMatch(matchId, {
    tossWinnerId: 'team_mumbai',
    tossChoice: 'bat',
    strikerId: 'p_m01',
    nonStrikerId: 'p_m02'
  });
  assert.equal(state.match.status, 'live');
  assert.equal(state.striker.id, 'p_m01');
  assert.equal(state.nonStriker.id, 'p_m02');
  assert.equal(state.bowler, null);
});

test('runs rotate strike and illegal deliveries do not count as legal balls', () => {
  const first = ball({ bowlerId: 'p_k01', runs: 1 });
  assert.equal(first.state.innings.runs, 1);
  assert.equal(first.state.innings.balls, 1);
  assert.equal(first.state.striker.id, 'p_m02');
  assert.equal(first.state.bowler.id, 'p_k01');

  const four = ball({ runs: 4 });
  assert.equal(four.state.innings.runs, 5);
  assert.equal(four.state.striker.id, 'p_m02');

  const wide = ball({ extraType: 'wide', extraRuns: 1 });
  assert.equal(wide.state.innings.runs, 7);
  assert.equal(wide.state.innings.balls, 2);
  assert.equal(wide.state.striker.id, 'p_m02');

  const noBall = ball({ runs: 2, extraType: 'no_ball' });
  assert.equal(noBall.state.innings.runs, 10);
  assert.equal(noBall.state.innings.balls, 2);
  assert.equal(noBall.state.freeHit, true);
  assert.equal(noBall.state.striker.id, 'p_m02');
});

test('free hit only allows run out and undo restores prior state', () => {
  assert.throws(
    () => ball({ runs: 0, wicket: true, wicketType: 'bowled', newBatsmanId: 'p_m03' }),
    /free hit/i
  );
  const before = getLiveState(matchId);
  const runOut = ball({
    runs: 0,
    wicket: true,
    wicketType: 'run_out',
    dismissedBatsmanId: 'p_m02',
    newBatsmanId: 'p_m03',
    fielderId: 'p_k02'
  });
  assert.equal(runOut.state.innings.wickets, 1);
  assert.equal(runOut.state.freeHit, false);
  assert.equal(
    runOut.state.innings.fallOfWickets[0].player,
    require('../server/engine/live').playerName('p_m02')
  );

  const undone = scoring.undoLastBall(matchId);
  assert.equal(undone.state.innings.wickets, before.innings.wickets);
  assert.equal(undone.state.innings.runs, before.innings.runs);
  assert.equal(undone.state.striker.id, before.striker.id);
  assert.equal(undone.state.nonStriker.id, before.nonStriker.id);
});

test('over completion swaps ends and requires a new bowler', () => {
  ball({ runs: 0 });
  ball({ runs: 2 });
  ball({ runs: 0 });
  const overBall = ball({ runs: 1 });
  assert.equal(overBall.state.innings.balls, 6);
  assert.equal(overBall.state.bowler, null);
  assert.equal(overBall.events.some((event) => event.type === 'over_complete'), true);
  assert.throws(() => ball({ runs: 1 }), /select a bowler/i);
  const next = ball({ bowlerId: 'p_k02', runs: 6 });
  assert.equal(next.state.innings.runs, 19);
  assert.equal(next.state.bowler.id, 'p_k02');
});

test('report, PDF, career stats and auth tokens are generated', async () => {
  const report = generateReport(matchId);
  assert.ok(report.resultText);
  assert.ok(report.youtube.description.includes('Key moments'));
  assert.ok(report.youtube.timestamps.length > 0);
  assert.ok(report.overGraph.length > 0);
  const pdf = await renderReportPdfBuffer(report);
  assert.ok(pdf.length > 1000);
  const career = computeCareer();
  assert.ok(career.find((p) => p.id === 'p_m01').runs > 0);
  const token = auth.sign({ id: 'x', role: 'admin', exp: Date.now() + 1000 });
  assert.equal(auth.verify(token).role, 'admin');
  assert.equal(auth.verify(`${token}bad`), null);
});

test('run out on free hit can dismiss the non-striker', () => {
  const match = scoring.createMatch({
    id: `test_non_striker_${Date.now()}`,
    teamAId: 'team_mumbai',
    teamBId: 'team_kathmandu',
    overs: 1
  });
  scoring.startMatch(match.id, { strikerId: 'p_m04', nonStrikerId: 'p_m05' });
  scoring.recordBall(match.id, { bowlerId: 'p_k03', extraType: 'no_ball', runs: 0 });
  const result = scoring.recordBall(match.id, {
    runs: 0,
    wicket: true,
    wicketType: 'run_out',
    dismissedBatsmanId: 'p_m05',
    newBatsmanId: 'p_m06',
    fielderId: 'p_k04'
  });
  assert.equal(result.state.innings.wickets, 1);
  assert.equal(result.state.striker.id, 'p_m04');
  assert.equal(result.state.nonStriker.id, 'p_m06');
});

test('new accounts can be created with scorer or admin roles', () => {
  const username = `signup_${Date.now()}`;
  const created = auth.createUser(username, 'secret123', 'scorer');
  assert.equal(created.user.username, username);
  assert.equal(created.user.role, 'scorer');
  assert.ok(created.token);
  assert.match(auth.createUser(username, 'secret123', 'scorer').error, /already exists/);
  assert.match(auth.createUser('newuser', '123', 'scorer').error, /at least 6/);
  assert.match(auth.createUser('bad user', 'secret123', 'scorer').error, /3-32 characters/);
  const admin = auth.createUser(`admin_${Date.now()}`, 'secret123', 'admin');
  assert.equal(admin.user.role, 'admin');
});
