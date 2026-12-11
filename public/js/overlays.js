/* Shared helpers for the OBS overlay browser sources. No build step, no dependencies. */
(function () {
  'use strict';

  var C = window.CricketCommon || {};

  function safeText(value) {
    var text = value === null || value === undefined ? '' : String(value);
    if (C.escapeHtml) return C.escapeHtml(text);
    return text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* Only allow root-relative or ordinary http(s) image URLs in HTML attributes. */
  function safeUrl(value) {
    var url = String(value === null || value === undefined ? '' : value).trim();
    if (!url) return '';
    if (/^\/(?!\/)/.test(url)) return url;
    if (/^https?:\/\/[^\s"'<>]+$/i.test(url)) return url;
    return '';
  }

  function safeColor(value, fallback) {
    var color = String(value === null || value === undefined ? '' : value).trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color;
    if (/^rgba?\([\d\s.,%]+\)$/i.test(color)) return color;
    return fallback || '#12a150';
  }

  function ensureStyles() {
    if (document.getElementById('ov-shared-styles')) return;
    var style = document.createElement('style');
    style.id = 'ov-shared-styles';
    style.textContent = [
      '.ov-logo{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:52px;height:52px;border-radius:12px;overflow:hidden;background:rgba(255,255,255,.06);border:2px solid var(--team-color,#12a150)}',
      '.ov-logo img{width:100%;height:100%;object-fit:contain}',
      '.ov-logo-fallback{font-weight:900;font-size:20px;letter-spacing:.02em;color:#fff;background:var(--team-color,#12a150)}',
      '.ov-ball.extra{background:rgba(245,158,11,.85);border-color:rgba(253,230,138,.7);font-size:12px;color:#1f1300}',
      '.ov-spinner-wrap{display:flex;align-items:center;justify-content:center;gap:14px;min-height:80px;font-size:20px;font-weight:700;letter-spacing:.02em}',
      '.ov-spinner{width:26px;height:26px;border-radius:50%;border:3px solid rgba(255,255,255,.22);border-top-color:var(--accent,#22d3ee);animation:ov-spin .8s linear infinite}',
      '@keyframes ov-spin{to{transform:rotate(360deg)}}',
      '.ov-error{display:flex;align-items:center;justify-content:center;min-height:80px;padding:18px;border-radius:14px;background:rgba(127,29,29,.6);color:#fff;font-size:19px;font-weight:700;text-align:center}'
    ].join('\n');
    document.head.appendChild(style);
  }
  ensureStyles();

  function teamLogo(team, options) {
    var t = team || {};
    var opts = options || {};
    var theme = opts.theme || {};
    var logos = theme.teamLogos || {};
    var url = safeUrl(logos[t.id] || t.logo_url || t.logoUrl || '');
    var color = safeColor(t.color || t.team_color, '#12a150');
    var source = t.short_name || t.shortName || t.name || 'TM';
    var label = safeText(source);
    var initials = safeText(String(source).replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'TM');
    var size = opts.size ? 'width:' + Number(opts.size) + 'px;height:' + Number(opts.size) + 'px;' : '';
    var style = '--team-color:' + color + ';' + size;
    if (url) {
      return '<span class="ov-logo" style="' + style + '"><img src="' + safeText(url) + '" alt="' + label + ' logo"></span>';
    }
    return '<span class="ov-logo ov-logo-fallback" style="' + style + '">' + initials + '</span>';
  }

  function ballDotHtml(label, extraClass) {
    var raw = label === null || label === undefined ? '•' : String(label);
    var cls = 'ball-dot ov-ball';
    if (/^4$/.test(raw)) cls += ' four';
    else if (/^6$/.test(raw)) cls += ' six';
    else if (/^w(?:icket)?$/i.test(raw)) cls += ' wicket';
    else if (/^(wd|w\d+|nb|nb\d+|b\d+|lb\d+)$/i.test(raw)) cls += ' extra';
    if (extraClass) cls += ' ' + extraClass;
    return '<span class="' + cls + '">' + safeText(raw) + '</span>';
  }

  /* Renders the current over from overSummary, with sensible fallbacks. */
  function renderBallDots(state, options) {
    var opts = options || {};
    var count = Math.max(1, Math.min(24, Number(opts.count) || 6));
    var innings = (state && state.innings) || {};
    var summary = Array.isArray(innings.overSummary) ? innings.overSummary : [];
    var current = summary.length ? summary[summary.length - 1] : null;
    var balls = [];
    if (current && Array.isArray(current.balls)) balls = current.balls.slice(-count);
    if (!balls.length && Array.isArray(innings.lastBalls)) balls = innings.lastBalls.slice(-count);
    if (!balls.length && Array.isArray(innings.allBalls)) {
      balls = innings.allBalls.slice(-count).map(function (ball) { return ball.label || '•'; });
    }
    return balls.map(function (label, index) {
      var animate = opts.animate && index === balls.length - 1 ? 'animate-pop' : '';
      return ballDotHtml(label, animate);
    }).join('');
  }

  var EVENT_LABELS = {
    four: 'FOUR', six: 'SIX', wicket: 'WICKET', milestone: 'MILESTONE',
    team_milestone: 'MILESTONE', free_hit: 'FREE HIT', result: 'RESULT',
    toss: 'TOSS', info: 'UPDATE'
  };

  function eventTypeLabel(type) {
    var key = String(type || '').toLowerCase();
    if (EVENT_LABELS[key]) return EVENT_LABELS[key];
    return safeText(key.replace(/_/g, ' ')).toUpperCase() || 'UPDATE';
  }

  function setLoading(node, loading, message) {
    if (!node) return;
    if (!loading) {
      node.innerHTML = '';
      return;
    }
    node.innerHTML = '<div class="ov-spinner-wrap"><span class="ov-spinner"></span>' +
      safeText(message || 'Loading') + '</div>';
  }

  function showError(node, message) {
    if (!node) return;
    node.innerHTML = '<div class="ov-error">' + safeText(message || 'Data unavailable') + '</div>';
  }

  function updateText(id, value) {
    var node = typeof id === 'string' ? document.getElementById(id) : id;
    if (!node) return;
    var next = value === null || value === undefined ? '' : String(value);
    if (node.textContent !== next) node.textContent = next;
  }

  function matchIdFromQuery() {
    var params = new URLSearchParams(location.search);
    return params.get('match') || (C.getMatchId ? C.getMatchId() : '') || '';
  }

  function queryInt(name, fallback, min, max) {
    var raw = new URLSearchParams(location.search).get(name);
    if (raw === null || raw === '') return fallback;
    var value = Number(raw);
    if (!isFinite(value)) return fallback;
    return Math.max(min, Math.min(max, Math.round(value)));
  }

  function fetchJson(path) {
    if (!C.api) return Promise.resolve(null);
    return C.api(path).catch(function () { return null; });
  }

  function fetchState(matchId) {
    if (!matchId) return Promise.resolve(null);
    return fetchJson('/matches/' + encodeURIComponent(matchId) + '/state');
  }

  function fetchScorecard(matchId) {
    if (!matchId) return Promise.resolve(null);
    return fetchJson('/matches/' + encodeURIComponent(matchId) + '/scorecard');
  }

  function fetchReport(matchId) {
    if (!matchId) return Promise.resolve(null);
    return fetchJson('/matches/' + encodeURIComponent(matchId) + '/report');
  }

  function fetchProfile(playerId) {
    if (!playerId) return Promise.resolve(null);
    return fetchJson('/players/' + encodeURIComponent(playerId) + '/profile');
  }

  var nameCache = {};
  function fetchPlayerName(playerId) {
    if (!playerId) return Promise.resolve('');
    if (nameCache[playerId]) return Promise.resolve(nameCache[playerId]);
    return fetchProfile(playerId).then(function (profile) {
      var name = profile && profile.player ? profile.player.name : '';
      if (name) nameCache[playerId] = name;
      return name || '';
    });
  }

  function playerNameFromState(playerId, state) {
    if (!playerId || !state) return '';
    var squads = state.squads || {};
    var pools = Object.keys(squads).map(function (key) { return squads[key] || []; });
    var innings = state.innings || {};
    pools.push(innings.batters || []);
    if (state.striker) pools.push([state.striker]);
    if (state.nonStriker) pools.push([state.nonStriker]);
    var allInnings = state.allInnings || [];
    for (var i = 0; i < allInnings.length; i += 1) pools.push(allInnings[i].batters || []);
    for (var p = 0; p < pools.length; p += 1) {
      for (var j = 0; j < pools[p].length; j += 1) {
        if (String(pools[p][j].id) === String(playerId)) return pools[p][j].name || '';
      }
    }
    return '';
  }

  function battingTeam(state) {
    if (!state) return null;
    var match = state.match || {};
    var innings = state.innings || {};
    if (innings.battingTeam) return innings.battingTeam;
    var first = String(match.battingFirstId) === String(match.teamA && match.teamA.id);
    if (match.phase === 'second' || match.phase === 'super') return first ? match.teamB : match.teamA;
    return match.teamA || null;
  }

  function statusLabel(state) {
    var match = (state && state.match) || {};
    if (match.status === 'live') return match.phase === 'super' ? 'SUPER OVER' : 'LIVE';
    if (match.status === 'innings_break') return 'INNINGS BREAK';
    if (match.status === 'complete') return 'RESULT';
    return 'UPCOMING';
  }

  function controlApplies(payload, name) {
    var target = payload && payload.overlay;
    return !target || String(target) === name;
  }

  function setupControl(name, root, onChange) {
    return function (payload) {
      if (!controlApplies(payload, name)) return;
      var visible = !!(payload && payload.visible);
      root.classList.toggle('overlay-hidden', !visible);
      if (onChange) onChange(visible);
    };
  }

  /* Applies theme assets that are not handled by CricketCommon.applyTheme. */
  function applyThemeExtras(theme, handler) {
    var data = theme || {};
    if (data.sponsorText) document.documentElement.style.setProperty('--sponsor-text', '"' + String(data.sponsorText).replace(/["\\]/g, '') + '"');
    document.documentElement.classList.toggle('sponsor-off', data.showSponsor === false);
    if (handler) handler(data);
  }

  function initialTheme(handler) {
    var C2 = window.CricketCommon || {};
    if (!C2.loadTheme) {
      applyThemeExtras({}, handler);
      return;
    }
    C2.loadTheme().then(function (theme) { applyThemeExtras(theme, handler); });
  }

  var API = {
    safeText: safeText,
    safeUrl: safeUrl,
    safeColor: safeColor,
    teamLogo: teamLogo,
    ballDotHtml: ballDotHtml,
    renderBallDots: renderBallDots,
    eventTypeLabel: eventTypeLabel,
    setLoading: setLoading,
    showError: showError,
    updateText: updateText,
    matchIdFromQuery: matchIdFromQuery,
    queryInt: queryInt,
    fetchJson: fetchJson,
    fetchState: fetchState,
    fetchScorecard: fetchScorecard,
    fetchReport: fetchReport,
    fetchProfile: fetchProfile,
    fetchPlayerName: fetchPlayerName,
    playerNameFromState: playerNameFromState,
    battingTeam: battingTeam,
    statusLabel: statusLabel,
    setupControl: setupControl,
    applyThemeExtras: applyThemeExtras,
    initialTheme: initialTheme
  };

  window.CricketOverlays = API;
})();
