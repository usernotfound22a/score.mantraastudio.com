(function () {
  'use strict';

  const C = window.CricketCommon;
  const $ = (id) => document.getElementById(id);
  if (!C) {
    $('loginHint').textContent = 'Shared utilities could not be loaded.';
    return;
  }

  const OVERLAYS = [
    { name: 'Score bar', path: '/overlay/scorebar' },
    { name: 'Score summary', path: '/overlay/summary' },
    { name: 'Batsman', path: '/overlay/batsman' },
    { name: 'Last balls', path: '/overlay/lastballs' },
    { name: 'Boundary', path: '/overlay/boundary' },
    { name: 'Target', path: '/overlay/target' },
    { name: 'Toss', path: '/overlay/toss' },
    { name: 'Result', path: '/overlay/result' },
    { name: 'Player', path: '/overlay/player' }
  ];
  const ROLES = ['batsman', 'bowler', 'all-rounder', 'wicket-keeper'];
  const state = {
    user: null,
    teams: [],
    players: [],
    series: [],
    matches: [],
    matchStates: new Map(),
    theme: {},
    config: null,
    external: null,
    selectedMatchId: C.getMatchId(),
    socket: null,
    dark: localStorage.getItem('cricket_dark') !== '0'
  };

  function esc(value) {
    return C.escapeHtml(value);
  }

  function safeUrl(value, fallback) {
    const text = String(value == null ? '' : value).trim();
    if (/^(https?:\/\/|\/|data:image\/)/i.test(text)) return text;
    return fallback || '';
  }

  function toast(message, isError) {
    const host = $('toastHost');
    const node = document.createElement('div');
    node.className = 'toast' + (isError ? ' error' : '');
    node.textContent = String(message);
    host.appendChild(node);
    setTimeout(() => node.remove(), 3600);
  }

  function onError(error) {
    if (error && error.status === 401 && state.user) {
      C.setToken('');
      state.user = null;
      showLogin();
    }
    toast(error && error.message ? error.message : 'Request failed', true);
  }

  async function request(path, options, silent) {
    try {
      return await C.api(path, options);
    } catch (error) {
      if (!silent) onError(error);
      return null;
    }
  }

  function fillSelect(element, options, selected) {
    element.innerHTML = options
      .map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`)
      .join('');
    if (selected !== undefined && selected !== null) element.value = String(selected);
  }

  function teamOptions(includeEmpty) {
    const options = includeEmpty ? [{ value: '', label: 'None' }] : [];
    state.teams.forEach((team) => options.push({ value: team.id, label: team.name }));
    return options;
  }

  function seriesOptions(includeEmpty) {
    const options = includeEmpty ? [{ value: '', label: 'No series' }] : [];
    state.series.forEach((item) => options.push({ value: item.id, label: `${item.name}${item.season ? ' - ' + item.season : ''}` }));
    return options;
  }

  function playerOptions(includeEmpty) {
    const options = includeEmpty ? [{ value: '', label: 'None' }] : [];
    state.players.forEach((player) => {
      const team = state.teams.find((item) => item.id === player.team_id);
      options.push({ value: player.id, label: `${player.name}${team ? ' (' + team.short_name + ')' : ''}` });
    });
    return options;
  }

  function teamName(id) {
    const team = state.teams.find((item) => item.id === id);
    return team ? team.name : id || 'Unknown team';
  }

  function teamShort(id) {
    const team = state.teams.find((item) => item.id === id);
    return team ? team.short_name : id || '-';
  }

  function applyDarkMode() {
    document.body.classList.toggle('light', !state.dark);
    $('darkToggle').textContent = state.dark ? 'Light' : 'Dark';
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
      return;
    } catch (error) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      toast(copied ? 'Copied to clipboard' : 'Copy failed; select the URL manually', !copied);
    }
  }

  async function download(path, filename) {
    try {
      const response = await fetch('/api' + path, {
        headers: C.getToken() ? { Authorization: 'Bearer ' + C.getToken() } : {}
      });
      if (!response.ok) {
        const text = await response.text();
        let message = 'Download failed (' + response.status + ')';
        try {
          const data = JSON.parse(text);
          if (data && data.error) message = data.error;
        } catch (error) {
          message = text || message;
        }
        const failure = new Error(message);
        failure.status = response.status;
        throw failure;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Download started: ' + filename);
    } catch (error) {
      onError(error);
    }
  }

  function showLogin() {
    $('loginScreen').classList.remove('hidden');
    $('adminApp').classList.add('hidden');
  }

  function showApp() {
    $('loginScreen').classList.add('hidden');
    $('adminApp').classList.remove('hidden');
  }

  function openTab(name) {
    document.querySelectorAll('#tabBar [data-tab]').forEach((button) => {
      button.classList.toggle('active', button.dataset.tab === name);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== 'tab-' + name);
    });
    localStorage.setItem('cricket_admin_tab', name);
  }

  function applyDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab) openTab(tab);
    const focusId = params.get('focus');
    if (focusId) {
      const target = document.getElementById(focusId);
      if (target) window.setTimeout(() => target.focus(), 50);
    }
  }

  async function loadTeams() {
    const rows = await request('/teams');
    if (!rows) return;
    state.teams = rows;
    fillSelect($('cmTeamA'), teamOptions(false));
    fillSelect($('cmTeamB'), teamOptions(false), state.teams[1] && state.teams[1].id);
    fillSelect($('cmTossWinner'), teamOptions(true));
    fillSelect($('cmBattingFirst'), teamOptions(true));
    fillSelect($('playerTeam'), teamOptions(false));
    renderTeams();
    renderThemeLogoFields();
    updatePreview();
  }

  async function loadPlayers() {
    const rows = await request('/players');
    if (!rows) return;
    state.players = rows;
    fillSelect($('finishMotm'), playerOptions(true));
    renderPlayers();
  }

  async function loadSeries() {
    const rows = await request('/series');
    if (!rows) return;
    state.series = rows;
    const previousPoints = $('pointsSeries').value;
    const previousCreate = $('cmSeries').value;
    fillSelect($('cmSeries'), seriesOptions(true), previousCreate);
    fillSelect($('pointsSeries'), seriesOptions(true), previousPoints || (rows[0] && rows[0].id));
    renderSeriesList();
  }

  async function loadMatches() {
    const rows = await request('/matches');
    if (!rows) return;
    state.matches = rows || [];
    const details = await Promise.all(
      state.matches.map((row) => C.api('/matches/' + encodeURIComponent(row.id)).catch(() => null))
    );
    state.matchStates = new Map(state.matches.map((row, index) => [row.id, details[index]]));
    const previous = $('matchSelect').value || state.selectedMatchId;
    fillSelect(
      $('matchSelect'),
      state.matches.length
        ? state.matches.map((row) => ({ value: row.id, label: row.title || row.id }))
        : [{ value: '', label: 'No matches available' }],
      previous
    );
    renderMatches();
    renderDashboard();
  }

  async function loadConfig() {
    const config = await request('/config', undefined, true);
    if (config) state.config = config;
    renderIntegrationStatus();
  }

  async function loadTheme() {
    const theme = await C.loadTheme();
    state.theme = theme || {};
    fillThemeForm();
  }

  async function loadLeaderboards() {
    const limit = encodeURIComponent($('lbLimit').value || '10');
    const types = ['batsmen', 'bowlers', 'mvp'];
    const results = await Promise.all(
      types.map((type) => request('/leaderboard/' + type + '?limit=' + limit, undefined, true))
    );
    renderLeaderboard('lbBatsmenBody', results[0] || [], 'batsmen');
    renderLeaderboard('lbBowlersBody', results[1] || [], 'bowlers');
    renderLeaderboard('lbMvpBody', results[2] || [], 'mvp');
  }

  async function loadPoints() {
    const seriesId = $('pointsSeries').value;
    if (!seriesId) {
      $('pointsBody').innerHTML = '<tr><td colspan="8" class="muted">Create a series first.</td></tr>';
      return;
    }
    const rows = await request('/points/' + encodeURIComponent(seriesId), undefined, true);
    if (!rows) return;
    if (!rows.length) {
      $('pointsBody').innerHTML = '<tr><td colspan="8" class="muted">No points yet. Recalculate after completing matches.</td></tr>';
      return;
    }
    $('pointsBody').innerHTML = rows
      .map((row) => {
        const nrr = Number(row.net_rr || 0);
        return `<tr>
          <td><strong>${esc(row.team_name || teamName(row.team_id))}</strong></td>
          <td>${esc(row.played)}</td><td>${esc(row.won)}</td><td>${esc(row.lost)}</td>
          <td>${esc(row.tied)}</td><td>${esc(row.no_result)}</td>
          <td><strong>${esc(row.points)}</strong></td>
          <td style="color:${nrr >= 0 ? 'var(--success)' : 'var(--danger)'}">${nrr >= 0 ? '+' : ''}${esc(nrr.toFixed(3))}</td>
        </tr>`;
      })
      .join('');
  }

  async function loadExternal() {
    const data = await request('/external/score', undefined, true);
    state.external = data;
    renderExternal();
  }

  async function loadAll() {
    await loadConfig();
    await Promise.all([
      loadTeams(),
      loadPlayers(),
      loadSeries(),
      loadMatches(),
      loadLeaderboards(),
      loadPoints(),
      loadExternal()
    ]);
  }

  function renderDashboard() {
    $('statMatches').textContent = C.fmt(state.matches.length);
    $('statLive').textContent = C.fmt(
      state.matches.filter((match) => match.status === 'live' || match.status === 'innings_break').length
    );
    $('statTeams').textContent = C.fmt(state.teams.length);
    $('statPlayers').textContent = C.fmt(state.players.length);
    renderOverlayLinks();
    renderSelectedMatchFromCache();
  }

  function renderSelectedMatchFromCache() {
    const detail = state.matchStates.get(state.selectedMatchId);
    if (detail) renderSelectedMatch(detail);
    else if (!state.matches.length) $('selectedMatchInfo').innerHTML = '<p class="muted">No matches are available.</p>';
  }

  function renderSelectedMatch(detail) {
    if (!detail || !detail.match || detail.match.id !== state.selectedMatchId) return;
    const match = detail.match;
    const raw = state.matches.find((item) => item.id === match.id) || {};
    const innings = detail.allInnings || [];
    const liveBadge = match.status === 'live' || match.status === 'innings_break' ? ' badge live' : ' badge';
    $('selectedMatchInfo').innerHTML = `
      <h3 style="margin-bottom: 6px;">${esc(match.title)}</h3>
      <span class${liveBadge}>${esc(match.status)}</span>
      <span class="badge">${esc(match.teamA ? match.teamA.short_name : teamShort(raw.team_a_id))} vs ${esc(match.teamB ? match.teamB.short_name : teamShort(raw.team_b_id))}</span>
      <p class="muted tiny" style="margin-top: 8px;">${esc(match.venue || '')} &middot; ${esc(match.overs)} overs &middot; ${esc(match.phase || '')}</p>
      <p style="margin-top: 8px;">${esc(match.resultText || (detail.chase && detail.chase.statusText) || '')}</p>`;
    const score = innings
      .map((item) => `${item.battingTeam ? item.battingTeam.short_name : 'Innings ' + item.inningsNo} ${item.runs}/${item.wickets} (${item.overs})`)
      .join(' | ');
    $('selectedMatchStats').textContent = score || 'No balls recorded yet';
    $('openScorerLink').href = '/scorer?match=' + encodeURIComponent(match.id);
  }

  function overlayUrl(path, matchId) {
    const id = matchId || state.selectedMatchId;
    if (path === '/overlay/player') {
      const detail = state.matchStates.get(id) || {};
      const squads = detail.squads || {};
      const squadKeys = Object.keys(squads);
      const pool = squadKeys.length ? squads[squadKeys[0]] : state.players;
      const player = pool && pool[0] ? pool[0] : state.players[0];
      const playerId = player ? player.id : 'p_m01';
      return location.origin + '/overlay/player/' + encodeURIComponent(playerId) + '?id=' + encodeURIComponent(playerId) + '&match=' + encodeURIComponent(id);
    }
    return location.origin + path + '?match=' + encodeURIComponent(id);
  }

  function renderOverlayLinks() {
    $('overlayLinks').innerHTML = OVERLAYS.map(
      (overlay) => `<div class="overlay-link">
        <a href="${esc(overlayUrl(overlay.path, state.selectedMatchId))}" target="_blank" rel="noopener">${esc(overlay.name)}</a>
        <div class="row"><button class="btn small ghost" type="button" data-copy="${esc(overlayUrl(overlay.path, state.selectedMatchId))}">Copy</button></div>
      </div>`
    ).join('');
    $('navOverlays').innerHTML = OVERLAYS.map(
      (overlay) => `<a class="btn small ghost" style="text-align:left" href="${esc(overlayUrl(overlay.path, state.selectedMatchId))}" target="_blank" rel="noopener">${esc(overlay.name)}</a>`
    ).join('');
  }

  function scoreText(detail) {
    if (!detail) return '-';
    const innings = detail.allInnings || [];
    if (!innings.length) return '0/0 (0.0)';
    return innings
      .map((item) => `${item.battingTeam ? item.battingTeam.short_name : 'Inn ' + item.inningsNo} ${item.runs}/${item.wickets} (${item.overs})`)
      .join(' | ');
  }

  function renderMatches() {
    if (!state.matches.length) {
      $('matchesBody').innerHTML = '<tr><td colspan="5" class="muted">No matches yet. Create one above.</td></tr>';
      return;
    }
    $('matchesBody').innerHTML = state.matches
      .map((match) => {
        const isLive = match.status === 'live' || match.status === 'innings_break';
        const id = esc(match.id);
        return `<tr>
          <td><strong>${esc(match.title || match.id)}</strong><br><span class="muted tiny mono">${id}</span></td>
          <td><span class="badge${isLive ? ' live' : ''}">${esc(match.status)}</span></td>
          <td>${esc(teamName(match.team_a_id))} vs ${esc(teamName(match.team_b_id))}</td>
          <td>${esc(scoreText(state.matchStates.get(match.id)))}</td>
          <td>
            <div class="row" style="gap: 5px;">
              <button class="btn small" type="button" data-action="select" data-id="${id}">Select</button>
              <button class="btn small" type="button" data-action="start" data-id="${id}" ${match.status !== 'setup' ? 'disabled' : ''}>Start</button>
              <button class="btn small secondary" type="button" data-action="finish" data-id="${id}">${match.status === 'complete' ? 'Edit result' : 'Finish'}</button>
              <button class="btn small danger" type="button" data-action="delete" data-id="${id}">Delete</button>
              <a class="btn small" target="_blank" rel="noopener" href="/api/matches/${id}/report/pdf">PDF</a>
              <a class="btn small" target="_blank" rel="noopener" href="/api/matches/${id}/report/share.svg">SVG</a>
              <a class="btn small" target="_blank" rel="noopener" href="/api/matches/${id}/report/youtube">YouTube</a>
            </div>
          </td>
        </tr>`;
      })
      .join('');
  }

  function renderTeams() {
    if (!state.teams.length) {
      $('teamsBody').innerHTML = '<tr><td colspan="3" class="muted">No teams yet.</td></tr>';
      return;
    }
    $('teamsBody').innerHTML = state.teams
      .map((team) => `<tr>
        <td><span class="team-chip"><img class="team-logo" src="${esc(safeUrl(team.logo_url, '/assets/player.svg'))}" alt=""> ${esc(team.name)}</span></td>
        <td>${esc(team.short_name)}</td>
        <td><div class="row" style="gap: 5px;">
          <button class="btn small" type="button" data-edit-team="${esc(team.id)}">Edit</button>
        </div></td>
      </tr>`)
      .join('');
  }

  function renderPlayers() {
    if (!state.players.length) {
      $('playersBody').innerHTML = '<tr><td colspan="4" class="muted">No players yet.</td></tr>';
      return;
    }
    $('playersBody').innerHTML = state.players
      .map((player) => `<tr>
        <td><span class="team-chip"><img class="team-logo" src="${esc(safeUrl(player.photo_url, '/assets/player.svg'))}" alt=""> ${esc(player.name)}${player.is_substitute ? ' <span class="badge">SUB</span>' : ''}</span></td>
        <td>${esc(teamShort(player.team_id))}</td>
        <td>${esc(player.role || '-')}<br><span class="muted tiny">${esc(player.bowling_style || '')}</span></td>
        <td><div class="row" style="gap: 5px;">
          <button class="btn small" type="button" data-edit-player="${esc(player.id)}">Edit</button>
          <button class="btn small danger" type="button" data-delete-player="${esc(player.id)}">Delete</button>
        </div></td>
      </tr>`)
      .join('');
  }

  function renderSeriesList() {
    if (!state.series.length) {
      $('seriesList').innerHTML = '<p class="muted">No series yet.</p>';
      return;
    }
    $('seriesList').innerHTML = state.series
      .map((item) => `<div class="card" style="background: rgba(148,163,184,.08);">
        <strong>${esc(item.name)}</strong><br>
        <span class="muted tiny">${esc(item.season || '')} &middot; <span class="mono">${esc(item.id)}</span></span>
        <div class="row" style="margin-top: 8px;">
          <button class="btn small" type="button" data-series-id="${esc(item.id)}">View points</button>
        </div>
      </div>`)
      .join('');
  }

  function renderLeaderboard(id, rows, type) {
    if (!rows.length) {
      $(id).innerHTML = '<tr><td colspan="13" class="muted">No data yet.</td></tr>';
      return;
    }
    if (type === 'batsmen') {
      $(id).innerHTML = rows.map((row, index) => `<tr>
        <td>${index + 1}</td>
        <td><strong>${esc(row.name)}</strong></td>
        <td>${esc(row.teamShort || row.teamName || '-')}</td>
        <td>${esc(row.matches)}</td><td>${esc(C.fmt(row.runs))}</td><td>${esc(row.ballsFaced)}</td>
        <td>${esc(row.fours)}</td><td>${esc(row.sixes)}</td><td>${esc(row.highest)}</td>
        <td>${esc(row.battingAverage)}</td><td>${esc(row.strikeRate)}</td>
        <td>${esc(row.fifties)}</td><td>${esc(row.hundreds)}</td>
      </tr>`).join('');
    } else if (type === 'bowlers') {
      $(id).innerHTML = rows.map((row, index) => `<tr>
        <td>${index + 1}</td><td><strong>${esc(row.name)}</strong></td>
        <td>${esc(row.teamShort || row.teamName || '-')}</td>
        <td>${esc(row.matches)}</td><td><strong>${esc(row.wickets)}</strong></td>
        <td>${esc(row.runsConceded)}</td><td>${esc(row.ballsBowled)}</td>
        <td>${esc(row.bestBowling)}</td><td>${esc(row.economy)}</td><td>${esc(row.fiveWicketHauls)}</td>
      </tr>`).join('');
    } else {
      $(id).innerHTML = rows.map((row, index) => `<tr>
        <td>${index + 1}</td><td><strong>${esc(row.name)}</strong></td>
        <td>${esc(row.teamShort || row.teamName || '-')}</td>
        <td>${esc(row.matches)}</td><td>${esc(row.runs)}</td><td>${esc(row.wickets)}</td>
        <td>${esc(row.catches)}</td><td><strong>${esc(row.mvpPoints)}</strong></td>
      </tr>`).join('');
    }
  }

  function renderThemeLogoFields() {
    $('themeTeamLogos').innerHTML = state.teams
      .map((team) => {
        const url = (state.theme.teamLogos && state.theme.teamLogos[team.id]) || '';
        return `<div><label for="themeLogo_${esc(team.id)}">${esc(team.name)}</label>
          <input id="themeLogo_${esc(team.id)}" data-team-logo="${esc(team.id)}" value="${esc(url)}" placeholder="/assets/team-red.svg">
        </div>`;
      })
      .join('');
  }

  function defaultColor(value, fallback) {
    return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
  }

  function fillThemeForm() {
    const theme = state.theme || {};
    $('themePrimary').value = defaultColor(theme.primary, '#12a150');
    $('themeSecondary').value = defaultColor(theme.secondary, '#f59e0b');
    $('themeAccent').value = defaultColor(theme.accent, '#38bdf8');
    $('themeBackground').value = defaultColor(theme.background, '#06150e');
    $('themeText').value = defaultColor(theme.text, '#ffffff');
    $('themeFont').value = ['Roboto', 'Poppins', 'Noto Sans Devanagari'].includes(theme.font) ? theme.font : 'Roboto';
    $('themeSponsorLogo').value = theme.sponsorLogo || '';
    $('themeSponsorText').value = theme.sponsorText || '';
    $('themeShowSponsor').checked = theme.showSponsor !== false;
    $('themeCompact').checked = Boolean(theme.compact);
    renderThemeLogoFields();
    updatePreview();
  }

  function collectTheme() {
    const theme = Object.assign({}, state.theme);
    theme.primary = $('themePrimary').value;
    theme.secondary = $('themeSecondary').value;
    theme.accent = $('themeAccent').value;
    theme.background = $('themeBackground').value;
    theme.text = $('themeText').value;
    theme.font = $('themeFont').value;
    theme.teamLogos = Object.assign({}, (state.theme && state.theme.teamLogos) || {});
    document.querySelectorAll('[data-team-logo]').forEach((input) => {
      theme.teamLogos[input.dataset.teamLogo] = input.value;
    });
    theme.sponsorLogo = $('themeSponsorLogo').value;
    theme.sponsorText = $('themeSponsorText').value;
    theme.showSponsor = $('themeShowSponsor').checked;
    theme.compact = $('themeCompact').checked;
    return theme;
  }

  function updatePreview() {
    const theme = collectTheme();
    C.applyTheme(theme);
    const teams = state.teams.slice(0, 2);
    const first = teams[0] || {};
    const second = teams[1] || {};
    $('previewTeamA').textContent = first.short_name || first.name || 'Team A';
    $('previewTeamB').textContent = second.short_name || second.name || 'Team B';
    const logoA = safeUrl((theme.teamLogos && theme.teamLogos[first.id]) || first.logo_url, '/assets/team-red.svg');
    const logoB = safeUrl((theme.teamLogos && theme.teamLogos[second.id]) || second.logo_url, '/assets/team-blue.svg');
    $('previewLogoA').src = logoA;
    $('previewLogoB').src = logoB;
    const detail = state.matchStates.get(state.selectedMatchId);
    const innings = detail && detail.allInnings && detail.allInnings[0];
    $('previewScore').textContent = innings ? innings.runs + '/' + innings.wickets : '0/0';
    $('previewOvers').textContent = innings ? innings.overs + ' overs' : '0.0 overs';
    $('previewSponsor').textContent = theme.showSponsor ? theme.sponsorText || '' : '';
    $('previewPalette').innerHTML = ['primary', 'secondary', 'accent', 'background', 'text']
      .map((key) => `<span class="preview-swatch" style="background:${esc(theme[key])}"></span>${esc(key)} `)
      .join('');
  }

  function renderIntegrationStatus() {
    const config = state.config || {};
    $('integrationStatus').textContent = JSON.stringify(
      {
        version: config.version || '-',
        authEnabled: config.authEnabled,
        publicScorer: config.publicScorer,
        defaultLanguage: config.defaultLanguage,
        integrations: config.integrations || {}
      },
      null,
      2
    );
  }

  function renderExternal() {
    $('externalScore').textContent = JSON.stringify(state.external || {}, null, 2);
  }

  function selectMatch(id) {
    if (!id) return;
    if (state.socket && state.selectedMatchId) state.socket.emit('unsubscribe:match', state.selectedMatchId);
    state.selectedMatchId = id;
    C.setMatchId(id);
    $('matchSelect').value = id;
    if (state.socket) state.socket.emit('subscribe:match', id);
    renderOverlayLinks();
    const detail = state.matchStates.get(id);
    if (detail) renderSelectedMatch(detail);
    else fetchSelectedMatch(id);
    toast('Selected match: ' + (state.matches.find((match) => match.id === id) ? state.matches.find((match) => match.id === id).title : id));
  }

  async function fetchSelectedMatch(id) {
    const detail = await request('/matches/' + encodeURIComponent(id), undefined, true);
    if (detail) {
      state.matchStates.set(id, detail);
      if (id === state.selectedMatchId) renderSelectedMatch(detail);
    }
  }

  function openFinish(id) {
    const match = state.matches.find((item) => item.id === id);
    $('finishMatchId').value = id;
    $('finishMatchLabel').textContent = match ? match.title + ' (' + id + ')' : id;
    const cached = state.matchStates.get(id) || {};
    const existing = cached.match ? cached.match.resultText : '';
    $('finishResult').value = match && match.status === 'complete' ? existing || '' : '';
    $('finishPanel').classList.remove('hidden');
    $('finishPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function connect() {
    if (state.socket) return;
    state.socket = C.connectSocket({
      matchId: () => state.selectedMatchId,
      onState: (detail) => {
        if (detail && detail.match && detail.match.id === state.selectedMatchId) {
          state.matchStates.set(detail.match.id, detail);
          renderSelectedMatch(detail);
        }
      },
      onTheme: (theme) => {
        if (!theme || !Object.keys(theme).length) return;
        state.theme = Object.assign({}, state.theme, theme);
        fillThemeForm();
      },
      onControl: (payload) => {
        toast('Overlay ' + (payload && payload.visible ? 'shown' : 'hidden'));
      },
      onExternal: (payload) => {
        state.external = payload;
        renderExternal();
      }
    });
  }

  function bindEvents() {
    $('darkToggle').addEventListener('click', () => {
      state.dark = !state.dark;
      localStorage.setItem('cricket_dark', state.dark ? '1' : '0');
      applyDarkMode();
    });

    $('logoutBtn').addEventListener('click', async () => {
      try { await C.api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
      C.setToken('');
      state.user = null;
      if (state.socket) {
        state.socket.disconnect();
        state.socket = null;
      }
      showLogin();
      toast('Signed out');
    });

    $('loginForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const username = $('loginUsername').value.trim();
      const password = $('loginPassword').value;
      try {
        const result = await C.api('/auth/login', { method: 'POST', body: { username, password } });
        C.setToken(result.token);
        state.user = result.user;
        showApp();
        toast('Signed in as ' + (result.user && result.user.username));
        await loadAll();
        applyDeepLink();
        connect();
      } catch (error) {
        toast(error.message || 'Sign in failed', true);
      }
    });

    document.querySelectorAll('#tabBar [data-tab]').forEach((button) => {
      button.addEventListener('click', () => openTab(button.dataset.tab));
    });

    $('qaRefresh').addEventListener('click', async () => {
      await loadAll();
      toast('Dashboard refreshed');
    });
    $('refreshMatchesBtn').addEventListener('click', async () => {
      await loadMatches();
      toast('Matches refreshed');
    });
    $('qaCreate').addEventListener('click', () => {
      openTab('matches');
      $('cmTitle').focus();
    });
    $('qaBackup').addEventListener('click', runBackup);
    $('backupBtn').addEventListener('click', runBackup);

    $('matchSelect').addEventListener('change', () => selectMatch($('matchSelect').value));
    $('selectMatchBtn').addEventListener('click', () => selectMatch($('matchSelect').value));
    $('copyMatchLink').addEventListener('click', () => copyText(location.origin + '/?match=' + encodeURIComponent(state.selectedMatchId)));
    $('overlayLinks').addEventListener('click', (event) => {
      const button = event.target.closest('[data-copy]');
      if (button) copyText(button.dataset.copy);
    });

    $('createMatchForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const teamAId = $('cmTeamA').value;
      const teamBId = $('cmTeamB').value;
      if (!teamAId || !teamBId) {
        toast('Select two teams', true);
        return;
      }
      if (teamAId === teamBId) {
        toast('Teams must be different', true);
        return;
      }
      const payload = {
        title: $('cmTitle').value.trim() || teamShort(teamAId) + ' vs ' + teamShort(teamBId),
        teamAId,
        teamBId,
        overs: Number($('cmOvers').value) || 20,
        venue: $('cmVenue').value.trim() || 'Main Ground',
        seriesId: $('cmSeries').value || null,
        tossWinnerId: $('cmTossWinner').value || null,
        tossChoice: $('cmTossChoice').value,
        battingFirstId: $('cmBattingFirst').value || null
      };
      const result = await request('/matches', { method: 'POST', body: payload });
      if (!result) return;
      toast(result.queued ? 'Match saved offline - will sync' : 'Match created: ' + (result.id || ''));
      $('cmTitle').value = '';
      await loadMatches();
      if (result.id && !result.queued) selectMatch(result.id);
    });

    $('matchesBody').addEventListener('click', async (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const id = button.dataset.id;
      if (button.dataset.action === 'select') {
        selectMatch(id);
      } else if (button.dataset.action === 'start') {
        if (!window.confirm('Start this match?')) return;
        const result = await request('/matches/' + encodeURIComponent(id) + '/start', { method: 'POST', body: {} });
        if (!result) return;
        toast('Match started');
        await loadMatches();
        await loadPoints();
      } else if (button.dataset.action === 'finish') {
        openFinish(id);
      } else if (button.dataset.action === 'delete') {
        if (!window.confirm('Delete this match and all of its scoring data?')) return;
        const result = await request('/matches/' + encodeURIComponent(id), { method: 'DELETE' });
        if (!result) return;
        toast('Match deleted');
        if (state.selectedMatchId === id) {
          const next = state.matches.find((match) => match.id !== id);
          if (next) selectMatch(next.id);
        }
        await loadMatches();
        await loadPoints();
      }
    });

    $('cancelFinishBtn').addEventListener('click', () => $('finishPanel').classList.add('hidden'));
    $('saveFinishBtn').addEventListener('click', async () => {
      const id = $('finishMatchId').value;
      const resultText = $('finishResult').value.trim();
      if (!id || !resultText) {
        toast('Result text is required', true);
        return;
      }
      const result = await request('/matches/' + encodeURIComponent(id) + '/finish', {
        method: 'POST',
        body: { resultText, motmPlayerId: $('finishMotm').value || null }
      });
      if (!result) return;
      toast('Result saved');
      $('finishPanel').classList.add('hidden');
      await loadMatches();
      await loadLeaderboards();
      await loadPoints();
    });

    $('teamForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const id = $('teamEditId').value;
      const payload = {
        name: $('teamName').value.trim(),
        shortName: $('teamShortName').value.trim(),
        logoUrl: $('teamLogoUrl').value.trim(),
        color: $('teamColor').value
      };
      if (!payload.name || !payload.shortName) {
        toast('Name and short name are required', true);
        return;
      }
      const result = id
        ? await request('/teams/' + encodeURIComponent(id), { method: 'PUT', body: payload })
        : await request('/teams', { method: 'POST', body: payload });
      if (!result) return;
      toast(id ? 'Team updated' : 'Team created');
      resetTeamForm();
      await Promise.all([loadTeams(), loadMatches()]);
    });

    $('resetTeamBtn').addEventListener('click', resetTeamForm);
    $('teamsBody').addEventListener('click', (event) => {
      const button = event.target.closest('[data-edit-team]');
      if (!button) return;
      const team = state.teams.find((item) => item.id === button.dataset.editTeam);
      if (!team) return;
      $('teamEditId').value = team.id;
      $('teamName').value = team.name || '';
      $('teamShortName').value = team.short_name || '';
      $('teamLogoUrl').value = team.logo_url || '';
      $('teamColor').value = defaultColor(team.color, '#2563eb');
      document.querySelector('#tab-teams h2').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    $('playerForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const id = $('playerEditId').value;
      const payload = {
        name: $('playerName').value.trim(),
        teamId: $('playerTeam').value,
        photoUrl: $('playerPhoto').value.trim() || '/assets/player.svg',
        role: $('playerRole').value,
        battingStyle: $('playerBatting').value.trim() || null,
        bowlingStyle: $('playerBowling').value.trim() || null,
        jerseyNo: $('playerJersey').value === '' ? null : Number($('playerJersey').value),
        isSubstitute: $('playerSub').checked
      };
      if (!payload.name || !payload.teamId) {
        toast('Name and team are required', true);
        return;
      }
      const result = id
        ? await request('/players/' + encodeURIComponent(id), { method: 'PUT', body: payload })
        : await request('/players', { method: 'POST', body: payload });
      if (!result) return;
      toast(id ? 'Player updated' : 'Player created');
      resetPlayerForm();
      await loadPlayers();
    });

    $('resetPlayerBtn').addEventListener('click', resetPlayerForm);
    $('playersBody').addEventListener('click', async (event) => {
      const edit = event.target.closest('[data-edit-player]');
      if (edit) {
        const player = state.players.find((item) => item.id === edit.dataset.editPlayer);
        if (!player) return;
        $('playerEditId').value = player.id;
        $('playerName').value = player.name || '';
        $('playerTeam').value = player.team_id || '';
        $('playerPhoto').value = player.photo_url || '/assets/player.svg';
        if (!Array.from($('playerRole').options).some((option) => option.value === player.role)) {
          $('playerRole').add(new Option(player.role, player.role));
        }
        $('playerRole').value = player.role || 'batsman';
        $('playerBatting').value = player.batting_style || '';
        $('playerBowling').value = player.bowling_style || '';
        $('playerJersey').value = player.jersey_no == null ? '' : player.jersey_no;
        $('playerSub').checked = Boolean(player.is_substitute);
        return;
      }
      const remove = event.target.closest('[data-delete-player]');
      if (remove) {
        if (!window.confirm('Delete this player?')) return;
        const result = await request('/players/' + encodeURIComponent(remove.dataset.deletePlayer), { method: 'DELETE' });
        if (!result) return;
        toast('Player deleted');
        await loadPlayers();
      }
    });

    $('saveThemeBtn').addEventListener('click', async () => {
      const theme = collectTheme();
      const result = await request('/theme', { method: 'POST', body: theme });
      if (!result) return;
      state.theme = result;
      C.applyTheme(result);
      toast('Theme saved and broadcast');
      await loadMatches();
    });
    $('reloadThemeBtn').addEventListener('click', async () => {
      await loadTheme();
      toast('Saved theme loaded');
    });
    document.querySelectorAll('#tab-theme input, #tab-theme select').forEach((input) => {
      input.addEventListener('input', updatePreview);
    });

    $('refreshLeaderboardsBtn').addEventListener('click', async () => {
      await loadLeaderboards();
      toast('Leaderboards refreshed');
    });
    $('lbLimit').addEventListener('change', loadLeaderboards);

    $('seriesForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = $('seriesName').value.trim();
      if (!name) return;
      const result = await request('/series', {
        method: 'POST',
        body: { name, season: $('seriesSeason').value.trim() || null }
      });
      if (!result) return;
      toast('Series created');
      $('seriesName').value = '';
      $('seriesSeason').value = '';
      await loadSeries();
      $('pointsSeries').value = result.id || $('pointsSeries').value;
      await loadPoints();
    });
    $('seriesList').addEventListener('click', async (event) => {
      const button = event.target.closest('[data-series-id]');
      if (!button) return;
      $('pointsSeries').value = button.dataset.seriesId;
      await loadPoints();
    });
    $('pointsSeries').addEventListener('change', loadPoints);
    $('refreshPointsBtn').addEventListener('click', async () => {
      await loadPoints();
      toast('Points refreshed');
    });
    $('recalcPointsBtn').addEventListener('click', async () => {
      const seriesId = $('pointsSeries').value;
      if (!seriesId) {
        toast('Select a series first', true);
        return;
      }
      const result = await request('/points/' + encodeURIComponent(seriesId) + '/recalculate', { method: 'POST', body: {} });
      if (!result) return;
      toast('Points recalculated for ' + result.teams + ' teams');
      await loadPoints();
    });

    $('saveLangBtn').addEventListener('click', async () => {
      const result = await request('/language', { method: 'POST', body: { language: $('langSelect').value } });
      if (!result) return;
      C.setLanguage(result.language);
      toast('Broadcast language saved');
    });
    $('exportJsonBtn').addEventListener('click', () => download('/export/json', 'cricket-backup.json'));
    $('exportCsvBtn').addEventListener('click', () => download('/export/csv?table=' + encodeURIComponent($('csvTable').value), $('csvTable').value + '.csv'));
    $('refreshExternalBtn').addEventListener('click', loadExternal);
    $('syncExternalBtn').addEventListener('click', async () => {
      const result = await request('/integrations/sync', { method: 'POST', body: {} });
      if (!result) return;
      state.external = result;
      renderExternal();
      toast(result.ok === false ? 'Sync is disabled or failed' : 'External score synced', result.ok === false);
    });
    $('showOverlayBtn').addEventListener('click', () => controlOverlay(true));
    $('hideOverlayBtn').addEventListener('click', () => controlOverlay(false));
  }

  async function runBackup() {
    const result = await request('/admin/backup', { method: 'POST', body: {} });
    if (!result) return;
    $('backupResult').textContent = JSON.stringify(result);
    toast('Backup written');
  }

  async function controlOverlay(visible) {
    const overlay = $('controlOverlay').value || null;
    const result = await request('/integrations/control', {
      method: 'POST',
      body: { visible, overlay }
    });
    if (!result) return;
    toast(overlay ? overlay + ' ' + (visible ? 'shown' : 'hidden') : 'Overlays ' + (visible ? 'shown' : 'hidden'));
  }

  function resetTeamForm() {
    $('teamEditId').value = '';
    $('teamName').value = '';
    $('teamShortName').value = '';
    $('teamLogoUrl').value = '';
    $('teamColor').value = '#2563eb';
  }

  function resetPlayerForm() {
    $('playerEditId').value = '';
    $('playerName').value = '';
    $('playerTeam').value = state.teams[0] ? state.teams[0].id : '';
    $('playerPhoto').value = '/assets/player.svg';
    $('playerRole').value = 'batsman';
    $('playerBatting').value = '';
    $('playerBowling').value = '';
    $('playerJersey').value = '';
    $('playerSub').checked = false;
  }

  async function boot() {
    applyDarkMode();
    $('langSelect').value = ['en', 'hi', 'ne'].includes(C.language) ? C.language : 'en';
    bindEvents();
    const savedTab = localStorage.getItem('cricket_admin_tab') || 'dashboard';
    openTab(['dashboard', 'matches', 'teams', 'theme', 'leaderboards', 'series', 'settings'].includes(savedTab) ? savedTab : 'dashboard');
    await loadTheme();
    await loadConfig();
    try {
      const me = await C.api('/auth/me');
      state.user = me && me.user ? me.user : null;
    } catch (error) {
      state.user = null;
    }
    if (state.user || (state.config && state.config.authEnabled === false)) {
      showApp();
      await loadAll();
      applyDeepLink();
      connect();
    } else {
      showLogin();
    }
  }

  boot();
})();
