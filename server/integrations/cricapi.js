'use strict';

const config = require('../config');
const { setSetting } = require('../db/database');
const logger = require('../utils/logger');

let timer = null;

async function poll() {
  if (!config.cricketApi.enabled || !config.cricketApi.key) return null;
  try {
    const url = new URL('https://api.cricapi.com/v1/cricScore');
    url.searchParams.set('apikey', config.cricketApi.key);
    if (config.cricketApi.matchId) url.searchParams.set('id', config.cricketApi.matchId);
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const match = (payload.data || [])[0];
    if (!match) return null;

    const score = (match.score || []).map((inning) => ({
      inning: inning.inning,
      runs: inning.run ?? 0,
      wickets: inning.wicket ?? 0,
      overs: String(inning.overs ?? '0'),
      extras: {
        wides: inning.wides ?? 0,
        noBalls: inning.noBalls ?? 0,
        byes: inning.byes ?? 0,
        legByes: inning.legByes ?? 0
      },
      target: inning.target ?? null,
      batsmen: (inning.batsman || []).map((b) => ({
        name: b.name,
        runs: b.runs ?? 0,
        balls: b.balls ?? 0,
        fours: b['4s'] ?? 0,
        sixes: b['6s'] ?? 0
      })),
      bowlers: (inning.bowler || []).map((b) => ({
        name: b.name,
        wickets: b.wicket ?? 0,
        runs: b.runs ?? 0,
        overs: b.overs ?? '0'
      }))
    }));

    const external = {
      provider: 'cricapi',
      matchId: match.id,
      status: match.status,
      teams: match.teams || [],
      score,
      updatedAt: new Date().toISOString()
    };
    setSetting('external_score', external);
    return external;
  } catch (error) {
    logger.warn(`Cricket API sync failed: ${error.message}`);
    return null;
  }
}

function start(io) {
  if (!config.cricketApi.enabled || !config.cricketApi.key) return;
  const run = async () => {
    const external = await poll();
    if (external && io) io.emit('external:score', external);
  };
  run();
  timer = setInterval(run, config.cricketApi.intervalMs);
  timer.unref();
  logger.log(`Cricket API connector enabled (${config.cricketApi.intervalMs}ms)`);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, poll };
