'use strict';

if (process.env.VERCEL || !process.env.DB_PATH) process.env.DB_PATH = '/tmp/cricket.db';

const { createServer } = require('../server');
const { server } = createServer();

module.exports = server;
module.exports.default = server;
