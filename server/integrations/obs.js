'use strict';

const config = require('../config');
const logger = require('../utils/logger');

let obs = null;
let connected = false;

async function connect() {
  if (!config.obs.enabled) return false;
  try {
    const { default: OBSWebSocket } = require('obs-websocket-js');
    obs = new OBSWebSocket();
    await obs.connect(config.obs.url, config.obs.password || undefined, {
      rejectionPolicy: 'resolve'
    });
    connected = true;
    logger.log('Connected to OBS WebSocket');
    return true;
  } catch (error) {
    connected = false;
    obs = null;
    logger.warn(`OBS WebSocket unavailable: ${error.message}`);
    return false;
  }
}

async function switchScene(status) {
  if (!config.obs.enabled || !connected || !obs) return false;
  const scene = config.obs.scenes[status] || config.obs.scenes.live;
  try {
    await obs.call('SetCurrentProgramScene', { sceneName: scene });
    logger.log(`OBS scene switched to ${scene}`);
    return true;
  } catch (error) {
    logger.warn(`OBS scene switch failed: ${error.message}`);
    return false;
  }
}

async function disconnect() {
  if (obs && connected) {
    try {
      await obs.disconnect();
    } catch {
      /* nothing to do */
    }
  }
  obs = null;
  connected = false;
}

module.exports = { connect, switchScene, disconnect, isConnected: () => connected };
