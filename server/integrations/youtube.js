'use strict';

const config = require('../config');
const logger = require('../utils/logger');

let tokenCache = { value: null, expiresAt: 0 };

async function accessToken() {
  if (tokenCache.value && tokenCache.expiresAt > Date.now() + 30000) return tokenCache.value;
  const body = new URLSearchParams({
    client_id: config.youtube.clientId,
    client_secret: config.youtube.clientSecret,
    refresh_token: config.youtube.refreshToken,
    grant_type: 'refresh_token'
  });
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`OAuth token request failed: HTTP ${response.status}`);
  const data = await response.json();
  tokenCache = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000
  };
  return tokenCache.value;
}

async function updateLiveTitle(title) {
  if (!config.youtube.enabled || !config.youtube.clientId || !config.youtube.videoId) return false;
  try {
    const token = await accessToken();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const getResponse = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(config.youtube.videoId)}`,
      { headers, signal: AbortSignal.timeout(10000) }
    );
    if (!getResponse.ok) throw new Error(`YouTube fetch failed: HTTP ${getResponse.status}`);
    const current = await getResponse.json();
    const snippet = current.items && current.items[0] && current.items[0].snippet;
    if (!snippet) throw new Error('YouTube video not found');
    snippet.title = title.slice(0, 100);
    const response = await fetch(
      'https://www.googleapis.com/youtube/v3/videos?part=snippet',
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({ id: config.youtube.videoId, snippet }),
        signal: AbortSignal.timeout(10000)
      }
    );
    if (!response.ok) throw new Error(`YouTube update failed: HTTP ${response.status}`);
    logger.log(`YouTube title updated: ${snippet.title}`);
    return true;
  } catch (error) {
    logger.warn(`YouTube title update failed: ${error.message}`);
    return false;
  }
}

module.exports = { updateLiveTitle, accessToken };
