/* Shared browser helpers for every page. No build step required. */
(function () {
  'use strict';

  const I18N = {
    en: {
      score: 'Score', wickets: 'Wickets', overs: 'Overs', runRate: 'CRR', target: 'Target',
      required: 'Required', projected: 'Projected', winProbability: 'Win probability',
      batsman: 'Batter', bowler: 'Bowler', runs: 'Runs', balls: 'Balls', fours: '4s', sixes: '6s',
      strikeRate: 'SR', economy: 'Econ', maidens: 'Maidens', thisOver: 'This over',
      lastSix: 'Last 6 balls', partnership: 'Partnership', extras: 'Extras',
      toss: 'Toss', playingXI: 'Playing XI', result: 'Result', manOfMatch: 'Man of the Match',
      start: 'Start', save: 'Save', undo: 'Undo', swap: 'Swap', wide: 'Wide', noBall: 'No ball',
      bye: 'Bye', legBye: 'Leg bye', wicket: 'Wicket', nextInnings: 'Start next innings',
      loading: 'Connecting...', live: 'LIVE', break: 'INNINGS BREAK', complete: 'RESULT'
    },
    hi: {
      score: 'स्कोर', wickets: 'विकेट', overs: 'ओवर', runRate: 'CRR', target: 'लक्ष्य',
      required: 'आवश्यक', projected: 'अनुमानित', winProbability: 'जीत की संभावना',
      batsman: 'बल्लेबाज', bowler: 'गेंदबाज', runs: 'रन', balls: 'गेंद', fours: 'चौके', sixes: 'छक्के',
      strikeRate: 'SR', economy: 'इकोनॉमी', maidens: 'मेडन', thisOver: 'यह ओवर',
      lastSix: 'पिछली 6 गेंद', partnership: 'साझेदारी', extras: 'अतिरिक्त',
      toss: 'टॉस', playingXI: 'प्लेइंग इलेवन', result: 'परिणाम', manOfMatch: 'मैच का खिलाड़ी',
      start: 'शुरू', save: 'सहेजें', undo: 'पूर्ववत', swap: 'बदलें', wide: 'वाइड', noBall: 'नो बॉल',
      bye: 'बाई', legBye: 'लेग बाई', wicket: 'विकेट', nextInnings: 'अगली पारी शुरू करें',
      loading: 'कनेक्ट हो रहा है...', live: 'लाइव', break: 'पारी का विश्राम', complete: 'परिणाम'
    },
    ne: {
      score: 'स्कोर', wickets: 'विकेट', overs: 'ओभर', runRate: 'CRR', target: 'लक्ष्य',
      required: 'आवश्यक', projected: 'अनुमानित', winProbability: 'जित्ने संभावना',
      batsman: 'ब्याट्सम्यान', bowler: 'बोलर', runs: 'रन', balls: 'बल', fours: 'चौका', sixes: 'छक्का',
      strikeRate: 'SR', economy: 'इकोनोमी', maidens: 'मेडन', thisOver: 'यो ओभर',
      lastSix: 'पछिल्लो 6 बल', partnership: 'साझेदारी', extras: 'एक्स्ट्रा',
      toss: 'टस', playingXI: 'प्लेइंग XI', result: 'नतिजा', manOfMatch: 'म्यान अफ द म्याच',
      start: 'सुरु', save: 'सेभ', undo: 'अन्डू', swap: 'स्वाप', wide: 'वाइड', noBall: 'नो बल',
      bye: 'बाइ', legBye: 'लेग बाइ', wicket: 'विकेट', nextInnings: 'अर्को इनिङ सुरु गर्नुहोस्',
      loading: 'जोड्दै...', live: 'लाइभ', break: 'इनिङ ब्रेक', complete: 'नतिजा'
    }
  };

  let language = localStorage.getItem('cricket_language') || 'en';

  function translate(key) {
    return (I18N[language] || I18N.en)[key] || I18N.en[key] || key;
  }

  function setLanguage(lang) {
    language = I18N[lang] ? lang : 'en';
    localStorage.setItem('cricket_language', language);
    document.documentElement.lang = language;
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      node.textContent = translate(node.dataset.i18n);
    });
    window.dispatchEvent(new CustomEvent('cricket:language', { detail: { language } }));
  }

  function getToken() {
    return localStorage.getItem('cricket_token') || '';
  }

  function setToken(token) {
    if (token) localStorage.setItem('cricket_token', token);
    else localStorage.removeItem('cricket_token');
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api${path}`, {
      ...options,
      headers,
      body: options.body && typeof options.body !== 'string' && !(options.body instanceof FormData)
        ? JSON.stringify(options.body)
        : options.body
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      const message = data && data.error ? data.error : `Request failed (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function connectSocket(handlers = {}) {
    if (typeof window.io !== 'function') {
      console.error('Socket.IO client not loaded');
      return null;
    }
    const socket = window.io({ path: '/api/server/socket.io', transports: ['websocket'], reconnection: true });
    socket.on('connect', () => {
      socket.emit('join:overlays');
      socket.emit('request:theme');
      if (handlers.matchId) socket.emit('subscribe:match', handlers.matchId());
      if (handlers.onConnect) handlers.onConnect(socket);
    });
    socket.on('score:update', (state) => handlers.onState && handlers.onState(state));
    socket.on('overlay:event', (payload) => handlers.onEvent && handlers.onEvent(payload));
    socket.on('theme:update', (theme) => {
      applyTheme(theme);
      if (handlers.onTheme) handlers.onTheme(theme);
    });
    socket.on('overlay:control', (payload) => handlers.onControl && handlers.onControl(payload));
    socket.on('external:score', (payload) => handlers.onExternal && handlers.onExternal(payload));
    socket.on('scene:change', (payload) => handlers.onScene && handlers.onScene(payload));
    return socket;
  }

  function applyTheme(theme) {
    if (!theme) return;
    const root = document.documentElement;
    const map = {
      primary: '--primary',
      secondary: '--secondary',
      accent: '--accent',
      background: '--bg',
      text: '--fg'
    };
    Object.entries(map).forEach(([key, cssVar]) => {
      if (theme[key]) root.style.setProperty(cssVar, theme[key]);
    });
    if (theme.font) {
      root.style.setProperty('--font', `'${theme.font}', sans-serif`);
    }
    if (theme.compact) root.classList.add('compact');
    else root.classList.remove('compact');
    if (theme.language) setLanguage(theme.language);
    if (theme.sponsorLogo) {
      root.style.setProperty('--sponsor-logo', `url(${theme.sponsorLogo})`);
    }
  }

  async function loadTheme() {
    try {
      const theme = await api('/theme');
      applyTheme(theme);
      return theme;
    } catch {
      return {};
    }
  }

  function getMatchId() {
    const params = new URLSearchParams(location.search);
    return localStorage.getItem('cricket_match_id') || params.get('match') || 'demo_completed';
  }

  function setMatchId(id) {
    if (id) localStorage.setItem('cricket_match_id', id);
  }

  function formatOvers(balls) {
    const b = Number(balls) || 0;
    return `${Math.floor(b / 6)}.${b % 6}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(num) {
    return Number(num || 0).toLocaleString('en-US');
  }

  window.CricketCommon = {
    api,
    getToken,
    setToken,
    connectSocket,
    applyTheme,
    loadTheme,
    getMatchId,
    setMatchId,
    formatOvers,
    escapeHtml,
    translate,
    setLanguage,
    get language() {
      return language;
    },
    fmt
  };

  document.addEventListener('DOMContentLoaded', () => setLanguage(language));
})();
