'use strict';

const stamp = () => new Date().toISOString();
const log = (...args) => console.log(`[${stamp()}]`, ...args);
const warn = (...args) => console.warn(`[${stamp()}] WARN`, ...args);
const error = (...args) => console.error(`[${stamp()}] ERROR`, ...args);

module.exports = { log, warn, error };
