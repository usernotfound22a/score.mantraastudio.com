'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { get } = require('../db/database');

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = crypto.createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function login(username, password) {
  const user = get('SELECT * FROM users WHERE username = ?', username);
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) return null;
  return {
    token: sign({ id: user.id, username: user.username, role: user.role, exp: Date.now() + 7 * 24 * 3600 * 1000 }),
    user: { id: user.id, username: user.username, role: user.role }
  };
}

function readToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  if (req.cookies && req.cookies.cricket_token) return req.cookies.cricket_token;
  if (req.query && req.query.token) return String(req.query.token);
  return null;
}

function requireAuth(roles) {
  return (req, res, next) => {
    if (!config.authEnabled) {
      req.user = { id: 'local', username: 'local', role: 'admin' };
      return next();
    }
    const payload = verify(readToken(req));
    if (!payload) return res.status(401).json({ error: 'Authentication required' });
    if (roles && !roles.includes(payload.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    req.user = payload;
    return next();
  };
}

function optionalUser(req) {
  if (!config.authEnabled) return { id: 'local', username: 'local', role: 'admin' };
  return verify(readToken(req));
}

module.exports = { login, verify, sign, requireAuth, optionalUser, readToken };
