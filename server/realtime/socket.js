'use strict';

const { Server } = require('socket.io');
const { getLiveState } = require('../engine/live');
const { getSetting } = require('../db/database');
const logger = require('../utils/logger');

function initSocket(httpServer) {
  const io = new Server(httpServer, {
    path: '/api/server/socket.io',
    cors: { origin: '*', methods: ['GET', 'POST'] },
    transports: ['websocket'],
    pingInterval: 10000,
    pingTimeout: 5000
  });

  io.on('connection', (socket) => {
    socket.join('overlays');
    logger.log(`Socket connected: ${socket.id}`);

    socket.on('subscribe:match', (matchId) => {
      if (matchId) socket.join(`match:${matchId}`);
      socket.emit('subscribed', { matchId });
    });

    socket.on('unsubscribe:match', (matchId) => {
      if (matchId) socket.leave(`match:${matchId}`);
    });

    socket.on('request:state', (matchId) => {
      const state = getLiveState(matchId);
      if (state) socket.emit('score:update', state);
    });

    socket.on('request:theme', () => {
      socket.emit('theme:update', getSetting('theme', {}));
    });

    socket.on('disconnect', () => logger.log(`Socket disconnected: ${socket.id}`));
  });

  return io;
}

module.exports = { initSocket };
