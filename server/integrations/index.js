'use strict';

const { getSetting, setSetting } = require('../db/database');
const obs = require('./obs');
const youtube = require('./youtube');
const cricapi = require('./cricapi');
const logger = require('../utils/logger');

let io = null;

async function init(socketIo) {
  io = socketIo;
  await obs.connect();
  cricapi.start(io);
}

let lastTitle = '';
let lastScene = '';
let lastTitleAt = 0;

async function notifyState(state, meta = {}) {
  if (!state || !io) return;
  io.to(`match:${state.match.id}`).emit('score:update', state);
  io.to('overlays').emit('score:update', state);

  const status = state.match.status;
  if (status !== lastScene) {
    lastScene = status;
    await obs.switchScene(status);
    setSetting('scene_state', status);
    io.emit('scene:change', { status, at: new Date().toISOString() });
  }

  const shouldUpdateTitle =
    meta.ballEvent &&
    Date.now() - lastTitleAt > 20000 &&
    state.match.status === 'live';
  if (shouldUpdateTitle) {
    const short = `${state.match.teamA.short_name} ${state.innings.runs}/${state.innings.wickets} (${state.innings.overs})`;
    const title = `${short} - ${state.match.teamB.short_name} | Live Cricket Score`;
    if (title !== lastTitle) {
      lastTitle = title;
      lastTitleAt = Date.now();
      await youtube.updateLiveTitle(title);
    }
  }
}

function notifyEvents(matchId, events) {
  if (!io || !events || !events.length) return;
  const animated = events.filter((e) =>
    ['four', 'six', 'wicket', 'milestone', 'team_milestone', 'free_hit', 'result'].includes(e.type)
  );
  if (!animated.length) return;
  io.to(`match:${matchId}`).emit('overlay:event', { events: animated, at: new Date().toISOString() });
  io.to('overlays').emit('overlay:event', { events: animated, at: new Date().toISOString() });
}

function notifyExternal(external) {
  if (io && external) io.emit('external:score', external);
}

function notifyTheme(theme) {
  if (io) io.emit('theme:update', theme);
}

function notifyControl(visible, overlay) {
  if (io) io.emit('overlay:control', { visible, overlay, at: new Date().toISOString() });
}

function getExternalScore() {
  return getSetting('external_score', null);
}

async function shutdown() {
  cricapi.stop();
  await obs.disconnect();
  logger.log('Integrations stopped');
}

module.exports = {
  init,
  notifyState,
  notifyEvents,
  notifyTheme,
  notifyExternal,
  notifyControl,
  getExternalScore,
  shutdown
};
