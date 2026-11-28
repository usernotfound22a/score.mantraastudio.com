'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const config = require('./config');
const apiRoutes = require('./routes/api');
const { initSocket } = require('./realtime/socket');
const integrations = require('./integrations');
const { ensureSeed, ensureDemoMatches } = require('./db/seed');
const logger = require('./utils/logger');

const OVERLAY_PAGES = [
  'scorebar', 'batsman', 'lastballs', 'boundary', 'summary', 'target', 'toss', 'result', 'player'
];

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use((req, _res, next) => {
    req.cookies = {};
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index === -1) continue;
      const key = part.slice(0, index).trim();
      const value = part.slice(index + 1).trim();
      if (key) req.cookies[key] = decodeURIComponent(value);
    }
    next();
  });

  app.get('/overlay/player/:id', (_req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'overlay', 'player.html'));
  });

  app.get('/overlay/:name', (req, res, next) => {
    if (!OVERLAY_PAGES.includes(req.params.name)) return next();
    return res.sendFile(path.join(__dirname, '..', 'public', 'overlay', `${req.params.name}.html`));
  });

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));
  app.use('/api', apiRoutes);

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Endpoint not found' });
    return res.status(404).send('Page not found');
  });

  app.use((error, _req, res, _next) => {
    const status = Number(error.status) || 500;
    if (status >= 500) logger.error(error.stack || error.message);
    return res.status(status).json({ error: error.message || 'Internal server error' });
  });

  return app;
}

function createServer() {
  ensureSeed();
  ensureDemoMatches();

  const app = createApp();
  const server = http.createServer(app);
  const io = initSocket(server);
  integrations.init(io).catch((error) => logger.error(error.stack || error.message));

  return { app, server, io };
}

async function main() {
  const { server, io } = createServer();

  server.listen(config.port, config.host, () => {
    logger.log(`Cricket Live Overlay System running at ${config.appUrl}`);
    logger.log(`Scorer: ${config.appUrl}/scorer | Admin: ${config.appUrl}/admin`);
    logger.log(`Overlays: ${config.appUrl}/overlay/scorebar, /overlay/batsman, /overlay/lastballs, /overlay/boundary`);
  });

  const shutdown = async () => {
    logger.log('Shutting down...');
    await integrations.shutdown();
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((error) => {
    logger.error(error.stack || error.message);
    process.exit(1);
  });
}

module.exports = { createApp, createServer };
