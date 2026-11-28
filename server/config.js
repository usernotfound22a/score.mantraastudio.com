'use strict';

const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const bool = (value, fallback = false) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
};

const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  appUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`,
  dbPath: process.env.DB_PATH || './data/cricket.db',
  authEnabled: bool(process.env.AUTH_ENABLED, true),
  publicScorer: bool(process.env.PUBLIC_SCORER, false),
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  scorerPassword: process.env.SCORER_PASSWORD || 'scorer123',
  defaultLanguage: ['en', 'hi', 'ne'].includes(process.env.DEFAULT_LANGUAGE)
    ? process.env.DEFAULT_LANGUAGE
    : 'en',
  cricketApi: {
    enabled: bool(process.env.AUTO_SYNC_CRICKET_API, false),
    key: process.env.CRICAPI_KEY || '',
    matchId: process.env.CRICAPI_MATCH_ID || '',
    intervalMs: Math.max(5000, Number(process.env.SYNC_INTERVAL_MS || 30000))
  },
  obs: {
    enabled: bool(process.env.AUTO_SWITCH_SCENES, false),
    url: process.env.OBS_WS_URL || 'ws://localhost:4455',
    password: process.env.OBS_WS_PASSWORD || '',
    scenes: {
      setup: process.env.OBS_SCENE_PRE || 'Pre-match',
      live: process.env.OBS_SCENE_LIVE || 'Live',
      innings_break: process.env.OBS_SCENE_BREAK || 'Innings Break',
      complete: process.env.OBS_SCENE_RESULT || 'Result'
    }
  },
  youtube: {
    enabled: bool(process.env.AUTO_UPDATE_YOUTUBE, false),
    clientId: process.env.YOUTUBE_CLIENT_ID || '',
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET || '',
    refreshToken: process.env.YOUTUBE_REFRESH_TOKEN || '',
    videoId: process.env.YOUTUBE_VIDEO_ID || ''
  }
};

module.exports = config;
