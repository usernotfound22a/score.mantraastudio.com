(function () {
  'use strict';

  const C = window.CricketCommon;
  const $ = (id) => document.getElementById(id);
  const WICKET_TYPES = [
    'bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'hit_ball_twice', 'handled_ball'
  ];
  const NEEDS_FIELDER = new Set(['caught', 'run_out', 'stumped']);

  const state = {
    token: C.getToken(),
    matchId: C.getMatchId(),
    socket: null,
    current: null,
    teams: [],
    players: [],
    series: [],
    matches: [],
    catalogPlayers: {},
    setup: { teamAId: '', teamBId: '', overs: 10 },
    startIds: null,
    pendingExtra: null,
    pendingExtraRuns: 0,
    busy: false,
    flushing: false,
    connected: false,
    lastStatus: null,
    bowlerTeamId: null,
    localBowlerId: null,
    queue: []
  };

  let flushTimer = null;

  function esc(value) {
    return C.escapeHtml(value);
  }

  function tr(key) {
    return C.translate(key);
  }

  function encodeId(id) {
    return encodeURIComponent(String(id));
  }

  function makeClientId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function teamName(team) {
    return team ? (team.short_name || team.name || 'Team') : 'Team';
  }

  function showToast(message, isError) {
    const previous = $('toastMessage');
    if (previous) previous.remove();
    const node = document.createElement('div');
    node.id = 'toastMessage';
    node.className = `toast${isError ? ' error' : ''}`;
    node.textContent = String(message || '');
    document.body.appendChild(node);
    window.setTimeout(() => {
      if (node.parentNode) node.remove();
    }, 3200);
  }

  function showScreen(name) {
    $('loginScreen').classList.toggle('hidden', name !== 'login');
    $('signupScreen').classList.toggle('hidden', name !== 'signup');
    $('setupScreen').classList.toggle('hidden', name !== 'setup');
    $('scoreScreen').classList.toggle('hidden', name !== 'score');
    $('appHeader').classList.toggle('hidden', name === 'login' || name === 'signup');
  }

  function showSheet(id) {
    $(id).classList.remove('hidden');
  }

  function closeSheet(id) {
    $(id).classList.add('hidden');
  }

  function closeAllSheets() {
    ['extraSheet', 'wicketSheet', 'bowlerSheet', 'nextInningsSheet'].forEach(closeSheet);
  }

  async function api(path, options) {
    try {
      return await C.api(path, options);
    } catch (error) {
      if (error && error.status === 401) {
        C.setToken('');
        state.token = '';
        showScreen('login');
        showToast('Please sign in again', true);
      }
      throw error;
    }
  }

  function isNetworkError(error) {
    if (!error) return false;
    if (!error.status || error.status === 0) return true;
    if ([502, 503, 504].includes(error.status)) return true;
    if (!navigator.onLine) return true;
    return /network|fetch|offline|timeout/i.test(error.message || '');
  }

  function fillSelect(element, items, options) {
    if (!element) return;
    const opts = options || {};
    const placeholder = opts.placeholder
      ? `<option value="">${esc(opts.placeholder)}</option>`
      : '';
    element.innerHTML = placeholder + items.map((item) =>
      `<option value="${esc(item.value)}">${esc(item.label)}</option>`
    ).join('');
    if (opts.value !== undefined && opts.value !== null) element.value = String(opts.value);
  }

  function playerOptions(players) {
    return (players || []).map((player) => ({
      value: player.id,
      label: `${player.name || 'Player'}${player.role ? ` · ${player.role}` : ''}`
    }));
  }

  function getLiveXi(matchState, teamId) {
    const squad = matchState && matchState.squads ? matchState.squads[teamId] : null;
    return Array.isArray(squad) ? squad.slice(0, 11) : [];
  }

  function battingTeamId(matchState) {
    const innings = matchState.innings || {};
    if (innings.battingTeam && innings.battingTeam.id) return innings.battingTeam.id;
    return matchState.match.battingFirstId || (matchState.match.teamA && matchState.match.teamA.id) || null;
  }

  function bowlingTeamId(matchState) {
    const innings = matchState.innings || {};
    if (innings.bowlingTeam && innings.bowlingTeam.id) return innings.bowlingTeam.id;
    const aId = matchState.match.teamA && matchState.match.teamA.id;
    const bId = matchState.match.teamB && matchState.match.teamB.id;
    if (!aId || !bId) return null;
    return battingTeamId(matchState) === aId ? bId : aId;
  }

  function findTeam(matchState, teamId) {
    if (matchState.match.teamA && matchState.match.teamA.id === teamId) return matchState.match.teamA;
    if (matchState.match.teamB && matchState.match.teamB.id === teamId) return matchState.match.teamB;
    return null;
  }

  function currentBowlerId(matchState) {
    if (matchState.bowler && matchState.bowler.id) return matchState.bowler.id;
    return state.localBowlerId || null;
  }

  function findPlayer(matchState, playerId) {
    if (!playerId) return null;
    const squads = Object.values(matchState.squads || {});
    for (const squad of squads) {
      const player = (squad || []).find((row) => row.id === playerId);
      if (player) return player;
    }
    return null;
  }

  function applyLocalTheme() {
    const light = localStorage.getItem('cricket_light') === '1';
    document.body.classList.toggle('light', light);
    $('themeToggle').textContent = light ? 'Dark' : 'Light';
  }

  function bindEvents() {
    $('loginForm').addEventListener('submit', onLogin);
    $('signupForm').addEventListener('submit', onSignup);
    $('showSignupBtn').addEventListener('click', () => showScreen('signup'));
    $('showLoginBtn').addEventListener('click', () => showScreen('login'));
    $('loadMatchBtn').addEventListener('click', onLoadMatch);
    $('backToSetupBtn').addEventListener('click', () => {
      $('startPanel').classList.add('hidden');
      showScreen('setup');
      refreshCatalog().catch(() => {});
    });
    $('createForm').addEventListener('submit', onCreateMatch);
    $('startBtn').addEventListener('click', onStartMatch);

    document.querySelectorAll('.overs-preset').forEach((button) => {
      button.addEventListener('click', () => {
        state.setup.overs = Number(button.dataset.overs) || 20;
        document.querySelectorAll('.overs-preset').forEach((node) => node.classList.remove('active'));
        button.classList.add('active');
        $('customOvers').value = String(state.setup.overs);
      });
    });
    $('customOvers').addEventListener('input', () => {
      state.setup.overs = Number($('customOvers').value) || 0;
      document.querySelectorAll('.overs-preset').forEach((node) => node.classList.remove('active'));
    });
    $('createTeamA').addEventListener('change', onSetupTeamChange);
    $('createTeamB').addEventListener('change', onSetupTeamChange);
    $('tossWinner').addEventListener('change', () => syncBattingFirstDefault(true));
    $('tossChoice').addEventListener('change', () => syncBattingFirstDefault(true));
    $('squadA').addEventListener('change', () => refreshCaptainOptions('A'));
    $('squadB').addEventListener('change', () => refreshCaptainOptions('B'));

    $('keypad').addEventListener('click', onKeypadClick);
    document.addEventListener('click', (event) => {
      const actionButton = event.target.closest('button[data-action="undo"], button[data-action="swap"]');
      if (actionButton && !actionButton.disabled) {
        if (actionButton.dataset.action === 'undo') doUndo();
        else doSwap();
        return;
      }
      const closeButton = event.target.closest('[data-close-sheet]');
      if (closeButton) closeSheet(closeButton.dataset.closeSheet);
    });

    document.querySelectorAll('.extra-chip').forEach((button) => {
      button.addEventListener('click', () => {
        state.pendingExtraRuns = Number(button.dataset.extraRuns) || 0;
        document.querySelectorAll('.extra-chip').forEach((node) => node.classList.remove('active'));
        button.classList.add('active');
      });
    });
    $('applyExtraBtn').addEventListener('click', applyExtra);
    $('wicketType').addEventListener('change', updateFielderRow);
    $('applyWicketBtn').addEventListener('click', applyWicket);
    $('applyBowlerBtn').addEventListener('click', applyBowler);
    $('nextInningsBtn').addEventListener('click', () => {
      if (!state.current) return;
      renderNextInningsChoices(state.current);
      showSheet('nextInningsSheet');
    });
    $('applyNextInningsBtn').addEventListener('click', applyNextInnings);
    $('saveResultBtn').addEventListener('click', saveResult);
    $('superOverBtn').addEventListener('click', createSuperOver);
    $('refreshBtn').addEventListener('click', refreshNow);
    $('langSelect').addEventListener('change', changeLanguage);
    $('themeToggle').addEventListener('click', toggleTheme);
    $('logoutBtn').addEventListener('click', async () => {
      try { await C.api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
      C.setToken('');
      state.token = '';
      state.current = null;
      if (state.socket) {
        state.socket.disconnect();
        state.socket = null;
      }
      showScreen('login');
      showToast('Signed out');
    });

    window.addEventListener('online', () => {
      refreshConnectionBadge();
      flushQueue();
    });
    window.addEventListener('offline', refreshConnectionBadge);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) flushQueue();
    });
  }

  function onKeypadClick(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.ball === 'runs') {
      sendBall({
        runs: Number(button.dataset.runs) || 0,
        extraType: null,
        extraRuns: 0,
        secondaryExtraType: null,
        wicket: false
      });
    } else if (button.dataset.extra) {
      openExtraSheet(button.dataset.extra);
    } else if (button.dataset.action === 'wicket') {
      openWicketSheet();
    }
  }

  function init() {
    bindEvents();
    C.loadTheme();
    applyLocalTheme();
    C.setLanguage(localStorage.getItem('cricket_language') || 'en');
    $('langSelect').value = C.language;

    state.socket = C.connectSocket({
      matchId: () => state.matchId,
      onConnect: () => {
        state.connected = true;
        refreshConnectionBadge();
        flushQueue();
      },
      onState: handleSocketState,
      onEvent: (payload) => {
        const label = payload && (payload.label || payload.text || payload.type);
        if (label && /four|six|wicket/i.test(String(label))) showToast(label);
      },
      onControl: () => {},
      onTheme: () => applyLocalTheme()
    });

    if (!state.token) {
      showScreen('login');
      refreshQueueBadge();
      return;
    }

    showScreen('setup');
    boot().catch((error) => showToast(error.message || 'Could not load data', true));
  }

  async function boot() {
    await refreshCatalog();
    if (state.matchId) await loadMatch(state.matchId, true);
  }

  async function onLogin(event) {
    event.preventDefault();
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value;
    if (!username || !password) {
      showToast('Username and password are required', true);
      return;
    }
    try {
      const result = await C.api('/auth/login', {
        method: 'POST',
        body: { username, password }
      });
      C.setToken(result.token);
      state.token = result.token;
      $('loginPassword').value = '';
      if (state.socket) {
        state.socket.disconnect();
        state.socket = null;
      }
      state.socket = C.connectSocket({
        matchId: () => state.matchId,
        onConnect: () => {
          state.connected = true;
          refreshConnectionBadge();
          flushQueue();
        },
        onState: handleSocketState,
        onEvent: (payload) => {
          const label = payload && (payload.label || payload.text || payload.type);
          if (label && /four|six|wicket/i.test(String(label))) showToast(label);
        },
        onControl: () => {},
        onTheme: () => applyLocalTheme()
      });
      showScreen('setup');
      showToast(`Signed in as ${(result.user && result.user.username) || 'scorer'}`);
      await boot();
    } catch (error) {
      showToast(error.message || 'Sign in failed', true);
    }
  }

  async function onSignup(event) {
    event.preventDefault();
    const username = $('signupUsername').value.trim();
    const password = $('signupPassword').value;
    const confirm = $('signupConfirm').value;
    if (!username || !password) {
      showToast('Username and password are required', true);
      return;
    }
    if (password !== confirm) {
      showToast('Passwords do not match', true);
      return;
    }
    try {
      const result = await C.api('/auth/signup', {
        method: 'POST',
        body: { username, password }
      });
      C.setToken(result.token);
      state.token = result.token;
      $('signupPassword').value = '';
      $('signupConfirm').value = '';
      showScreen('setup');
      showToast(`Account created for ${result.user.username}`);
      await boot();
    } catch (error) {
      showToast(error.message || 'Account creation failed', true);
    }
  }

  async function refreshCatalog() {
    const previous = {
      teamA: $('createTeamA').value,
      teamB: $('createTeamB').value,
      toss: $('tossWinner').value,
      batting: $('battingFirst').value,
      series: $('createSeries').value,
      match: $('existingMatch').value
    };
    const [matches, teams, players, series] = await Promise.all([
      api('/matches'),
      api('/teams'),
      api('/players'),
      api('/series')
    ]);
    state.matches = Array.isArray(matches) ? matches : [];
    state.teams = Array.isArray(teams) ? teams : [];
    state.players = Array.isArray(players) ? players : [];
    state.series = Array.isArray(series) ? series : [];

    fillSelect($('createTeamA'), state.teams.map((team) => ({ value: team.id, label: team.name })), {
      placeholder: 'Select team',
      value: previous.teamA || (state.teams[0] && state.teams[0].id)
    });
    fillSelect($('createTeamB'), state.teams.map((team) => ({ value: team.id, label: team.name })), {
      placeholder: 'Select team',
      value: previous.teamB || (state.teams[1] && state.teams[1].id)
    });
    fillSelect($('tossWinner'), state.teams.map((team) => ({ value: team.id, label: team.name })), {
      placeholder: 'Select team',
      value: previous.toss || $('createTeamA').value
    });
    fillSelect($('battingFirst'), state.teams.map((team) => ({ value: team.id, label: team.name })), {
      placeholder: 'Select team',
      value: previous.batting || $('createTeamA').value
    });
    fillSelect($('createSeries'), state.series.map((row) => ({
      value: row.id,
      label: row.season ? `${row.name} · ${row.season}` : row.name
    })), { value: previous.series });
    fillSelect($('existingMatch'), state.matches.map((match) => ({
      value: match.id,
      label: `${match.title || 'Match'} · ${match.status}`
    })), { placeholder: 'Choose a match', value: state.matchId || previous.match });
    $('catalogNote').textContent =
      `${state.matches.length} matches · ${state.teams.length} teams · ${state.players.length} players`;
    syncBattingFirstDefault(!previous.batting);

    await Promise.all([
      loadTeamPlayers('A', $('createTeamA').value),
      loadTeamPlayers('B', $('createTeamB').value)
    ]);
  }

  function onSetupTeamChange() {
    state.setup.teamAId = $('createTeamA').value;
    state.setup.teamBId = $('createTeamB').value;
    syncBattingFirstDefault(true);
    const tasks = [loadTeamPlayers('A', state.setup.teamAId), loadTeamPlayers('B', state.setup.teamBId)];
    Promise.all(tasks).catch((error) => showToast(error.message || 'Players failed to load', true));
  }

  function syncBattingFirstDefault(force) {
    if (!force && $('battingFirst').value) return;
    const winner = $('tossWinner').value;
    if (!winner) return;
    const choice = $('tossChoice').value;
    const batting = choice === 'bowl'
      ? (winner === $('createTeamA').value ? $('createTeamB').value : $('createTeamA').value)
      : winner;
    if (batting) $('battingFirst').value = batting;
  }

  async function loadTeamPlayers(side, teamId) {
    const squadNode = $('squad' + side);
    const captainNode = $('captain' + side);
    if (!teamId) {
      squadNode.innerHTML = '<p class="muted tiny">Select a team first.</p>';
      fillSelect(captainNode, []);
      return;
    }
    let players = state.catalogPlayers[teamId];
    if (!players) {
      players = await api(`/players?teamId=${encodeId(teamId)}`);
      state.catalogPlayers[teamId] = players;
    }
    renderSquad(side, players);
    refreshCaptainOptions(side);
  }

  function renderSquad(side, players) {
    const container = $('squad' + side);
    const rows = players.map((player, index) => {
      const playing = index < 11;
      return `<label class="row" style="min-height:44px; padding:4px 0; flex:1 1 220px;">
        <input type="checkbox" data-squad-side="${side}" data-playing="${playing ? '1' : '0'}" value="${esc(player.id)}" ${playing ? 'checked' : ''} style="width:auto; min-height:0;">
        <span style="flex:1 1 auto;">
          <strong>${esc(player.name)}</strong>
          <span class="muted tiny">${esc(player.role || 'player')}${player.is_substitute ? ' · substitute' : ''}</span>
        </span>
      </label>`;
    }).join('');
    container.innerHTML = `<strong>Team ${side} squad</strong>
      <div class="row" style="align-items:flex-start;">${rows || '<span class="muted tiny">No players found.</span>'}</div>`;
  }

  function checkedSquadInputs(side) {
    const container = $('squad' + side);
    return Array.from(container.querySelectorAll('input[type="checkbox"]:checked'));
  }

  function refreshCaptainOptions(side) {
    const captainNode = $('captain' + side);
    const previous = captainNode.value;
    const teamPlayers = state.catalogPlayers[$('createTeam' + side).value] || [];
    const players = checkedSquadInputs(side).map((input) => {
      const player = teamPlayers.find((row) => row.id === input.value);
      return { value: input.value, label: player ? player.name : input.value };
    });
    fillSelect(captainNode, players, { value: previous || (players[0] && players[0].value) });
  }

  function collectSquad(side) {
    const teamId = $('createTeam' + side).value;
    const inputs = checkedSquadInputs(side);
    const playing = inputs.filter((input) => input.dataset.playing === '1').map((input) => input.value);
    const substitutes = inputs.filter((input) => input.dataset.playing === '0').map((input) => input.value);
    if (playing.length !== 11) {
      throw new Error(`Team ${side} needs exactly 11 Playing XI players`);
    }
    const captainId = $('captain' + side).value || playing[0];
    if (!playing.includes(captainId)) {
      throw new Error(`Team ${side} captain must be in the Playing XI`);
    }
    return { teamId, ids: playing.concat(substitutes), captainId };
  }

  async function onCreateMatch(event) {
    event.preventDefault();
    try {
      const teamAId = $('createTeamA').value;
      const teamBId = $('createTeamB').value;
      if (!teamAId || !teamBId || teamAId === teamBId) {
        throw new Error('Choose two different teams');
      }
      const overs = Number(state.setup.overs);
      if (!Number.isInteger(overs) || overs < 1 || overs > 100) {
        throw new Error('Overs must be between 1 and 100');
      }
      const squadA = collectSquad('A');
      const squadB = collectSquad('B');
      const teamA = state.teams.find((team) => team.id === teamAId);
      const teamB = state.teams.find((team) => team.id === teamBId);
      const match = await api('/matches', {
        method: 'POST',
        body: {
          title: $('matchTitle').value.trim() || `${teamName(teamA)} vs ${teamName(teamB)}`,
          teamAId,
          teamBId,
          overs,
          tossWinnerId: $('tossWinner').value || teamAId,
          tossChoice: $('tossChoice').value,
          battingFirstId: $('battingFirst').value || teamAId,
          venue: $('venue').value.trim() || 'Main Ground',
          seriesId: $('createSeries').value || null,
          squads: {
            [teamAId]: squadA.ids,
            [teamBId]: squadB.ids,
            captainA: squadA.captainId,
            captainB: squadB.captainId
          }
        }
      });
      if (match.queued) {
        showToast('Match saved offline - will sync');
        await refreshCatalog();
        return;
      }
      showToast('Match created');
      const nextState = await api(`/matches/${encodeId(match.id)}/state`);
      handleLoadedState(nextState, false);
      await refreshCatalog();
    } catch (error) {
      showToast(error.message || 'Could not create match', true);
    }
  }

  async function onLoadMatch() {
    const id = $('existingMatch').value;
    if (!id) {
      showToast('Choose a match first', true);
      return;
    }
    await loadMatch(id, true);
  }

  async function loadMatch(id, announce) {
    try {
      const matchState = await api(`/matches/${encodeId(id)}/state`);
      handleLoadedState(matchState, announce);
      return matchState;
    } catch (error) {
      if (error.status === 401) return null;
      const cached = loadCachedState(id);
      if (cached && (isNetworkError(error) || error.status >= 500)) {
        handleLoadedState(cached, false);
        showToast('Offline - showing saved match');
        return cached;
      }
      if (announce) showToast(error.message || 'Match not found', true);
      return null;
    }
  }

  function handleLoadedState(matchState, announce) {
    state.matchId = matchState.match.id;
    C.setMatchId(state.matchId);
    state.lastStatus = null;
    state.bowlerTeamId = null;
    state.localBowlerId = matchState.bowler && matchState.bowler.id ? matchState.bowler.id : null;
    window.history.replaceState(null, '', `?match=${encodeId(state.matchId)}`);
    state.current = matchState;
    saveCachedState(matchState);
    closeAllSheets();
    renderCurrent();
    if (matchState.match.status === 'setup') {
      renderStartPanel(matchState);
      $('startPanel').classList.remove('hidden');
      showScreen('setup');
    } else {
      $('startPanel').classList.add('hidden');
      showScreen('score');
    }
    if (announce) showToast('Match loaded');
  }

  function renderStartPanel(matchState) {
    const battingId = battingTeamId(matchState);
    const bowling = bowlingTeamId(matchState);
    state.startIds = { battingId, bowlingId: bowling };
    const batters = getLiveXi(matchState, battingId);
    const bowlers = getLiveXi(matchState, bowling);
    fillSelect($('startStriker'), playerOptions(batters), { value: batters[0] && batters[0].id });
    fillSelect($('startNonStriker'), playerOptions(batters), { value: batters[1] && batters[1].id });
    fillSelect($('startBowler'), playerOptions(bowlers), { value: bowlers[0] && bowlers[0].id });
    $('startInfo').textContent =
      `${matchState.match.title || 'Match'} · ${matchState.match.overs} overs · ${teamName(findTeam(matchState, battingId))} batting`;
  }

  async function onStartMatch() {
    if (state.busy || !state.current) return;
    const match = state.current.match;
    const strikerId = $('startStriker').value;
    const nonStrikerId = $('startNonStriker').value;
    const bowlerId = $('startBowler').value;
    if (!strikerId || !nonStrikerId || strikerId === nonStrikerId) {
      showToast('Select two different openers', true);
      return;
    }
    if (!bowlerId) {
      showToast('Select the first bowler', true);
      return;
    }
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(match.id)}/start`, {
        method: 'POST',
        body: {
          tossWinnerId: match.tossWinnerId,
          tossChoice: match.tossChoice,
          battingFirstId: match.battingFirstId,
          strikerId,
          nonStrikerId,
          bowlerId
        }
      });
      state.current = nextState;
      state.localBowlerId = bowlerId;
      $('startPanel').classList.add('hidden');
      showScreen('score');
      saveCachedState(nextState);
      renderCurrent();
      showToast('Match started');
      flushQueue();
    } catch (error) {
      showToast(error.message || 'Could not start match', true);
    } finally {
      setBusy(false);
    }
  }

  function handleSocketState(matchState) {
    if (!matchState || !matchState.match) return;
    if (String(matchState.match.id) !== String(state.matchId)) return;
    const previous = state.current;
    const previousBalls = previous && previous.innings ? Number(previous.innings.balls) || 0 : 0;
    const nextBalls = matchState.innings ? Number(matchState.innings.balls) || 0 : 0;
    if (previousBalls % 6 !== 0 && nextBalls % 6 === 0 && nextBalls > previousBalls) {
      state.localBowlerId = null;
    }
    state.current = matchState;
    saveCachedState(matchState);
    if (matchState.bowler && matchState.bowler.id) state.localBowlerId = matchState.bowler.id;
    if (matchState.match.status !== 'setup' && $('scoreScreen').classList.contains('hidden')) {
      showScreen('score');
    }
    renderCurrent();
  }

  function setBusy(value) {
    state.busy = Boolean(value);
    if (state.current) renderCurrent();
  }

  function applyBallToView(view, entry) {
    const expected = expectedBall(entry);
    const innings = view.innings || (view.innings = {});
    const illegal = expected.extraType === 'wide' || expected.extraType === 'no_ball';
    innings.runs = Number(innings.runs || 0) + expected.total;
    if (expected.wicket) innings.wickets = Number(innings.wickets || 0) + 1;
    if (!illegal) innings.balls = Number(innings.balls || 0) + 1;
    innings.overs = `${Math.floor(Number(innings.balls || 0) / 6)}.${Number(innings.balls || 0) % 6}`;
    const lastBalls = Array.isArray(innings.lastBalls) ? innings.lastBalls.slice() : [];
    lastBalls.push(expected.wicket ? 'W' : String(expected.total || 0));
    innings.lastBalls = lastBalls.slice(-6);
    const striker = view.striker || {};
    striker.runs = Number(striker.runs || 0) + expected.batterRuns;
    striker.ballsFaced = Number(striker.ballsFaced || 0) + (illegal ? 0 : 1);
    view.striker = striker;
    if (view.bowler) {
      view.bowler.runs = Number(view.bowler.runs || 0) + expected.batterRuns;
      if (expected.wicket) view.bowler.wickets = Number(view.bowler.wickets || 0) + 1;
    }
    if (expected.batterRuns % 2 === 1) {
      const previous = view.striker;
      view.striker = view.nonStriker || {};
      view.nonStriker = previous;
      innings.striker_id = view.striker.id;
      innings.non_striker_id = view.nonStriker.id;
      if (Array.isArray(innings.batters)) {
        innings.batters.forEach((batter) => {
          batter.onStrike = String(batter.id) === String(innings.striker_id);
        });
      }
    }
  }

  function withQueuedBalls(base) {
    if (!base) return base;
    let view;
    try {
      view = JSON.parse(JSON.stringify(base));
    } catch {
      return base;
    }
    const pending = loadQueue().filter((entry) => !isBallApplied(entry));
    pending.forEach((entry) => applyBallToView(view, entry));
    return view;
  }

  function renderCurrent() {
    if (!state.current) return;
    updateScoreView(withQueuedBalls(state.current));
  }

  function ballDotClass(label) {
    const text = String(label || '');
    if (text === '4') return 'ball-dot four';
    if (text === '6') return 'ball-dot six';
    if (/^w/i.test(text)) return 'ball-dot wicket';
    return 'ball-dot';
  }

  function updateScoreView(matchState) {
    if (!matchState || !matchState.match) return;
    const match = matchState.match;
    const innings = matchState.innings || {};
    const chase = matchState.chase || {};

    $('scoreMatchTitle').textContent = match.title || `${teamName(match.teamA)} vs ${teamName(match.teamB)}`;
    $('scoreSub').textContent = `${teamName(match.teamA)} vs ${teamName(match.teamB)} · ${match.overs} overs`;
    const badge = $('scoreStatusBadge');
    badge.textContent = match.status === 'live'
      ? (innings.completed ? 'INNINGS COMPLETE' : tr('live'))
      : match.status === 'innings_break' ? tr('break')
        : match.status === 'complete' ? tr('complete') : 'SETUP';
    badge.classList.toggle('live', match.status === 'live');

    $('heroRuns').textContent = `${C.fmt(innings.runs || 0)}/${innings.wickets || 0}`;
    $('heroOvers').textContent = `${innings.overs || C.formatOvers(innings.balls || 0)} ov`;
    $('heroCRR').textContent = Number(innings.runRate || 0).toFixed(2);
    if (match.target && match.phase !== 'first') {
      $('targetValue').textContent = C.fmt(match.target);
      $('targetLabel').textContent = tr('target');
    } else {
      $('targetValue').textContent = '-';
      $('targetLabel').textContent = tr('target');
    }
    let chaseText = chase.statusText || '';
    if (match.target && match.phase !== 'first') {
      chaseText += ` · ${tr('required')} ${chase.requiredRunRate || 0} · ${tr('projected')} ${C.fmt(chase.projectedScore || 0)}`;
      if (chase.winProbability !== undefined) chaseText += ` · ${chase.winProbability}%`;
    }
    $('chaseLine').textContent = chaseText;

    const striker = matchState.striker || {};
    const nonStriker = matchState.nonStriker || {};
    const bowler = matchState.bowler
      || findPlayer(matchState, currentBowlerId(matchState))
      || {};
    $('strikerName').textContent = striker.name ? `${striker.name}${striker.onStrike ? ' *' : ''}` : '-';
    $('strikerStats').textContent = striker.name
      ? `${C.fmt(striker.runs)} (${C.fmt(striker.ballsFaced)}) SR ${striker.strikeRate || 0}`
      : '0 (0)';
    $('nonStrikerName').textContent = nonStriker.name || '-';
    $('nonStrikerStats').textContent = nonStriker.name
      ? `${C.fmt(nonStriker.runs)} (${C.fmt(nonStriker.ballsFaced)}) SR ${nonStriker.strikeRate || 0}`
      : '0 (0)';
    $('bowlerName').textContent = bowler.name || '-';
    $('bowlerStats').textContent = bowler.name
      ? bowler.overs !== undefined || bowler.economy !== undefined
        ? `${bowler.overs || '0'} ov · ${bowler.economy || 0} econ · ${bowler.wickets || 0} wkt`
        : 'Ready to bowl'
      : 'Select bowler';

    $('freeHitBadge').classList.toggle('hidden', !matchState.freeHit);
    $('powerplayBadge').classList.toggle('hidden', !matchState.powerplay);
    $('inningsLabel').textContent = match.phase === 'super'
      ? 'Super Over'
      : match.phase === 'second' ? '2nd innings' : '1st innings';
    $('extrasLine').textContent = innings.extras ? `${tr('extras')} ${innings.extras.total || 0}` : '';
    const lastBalls = Array.isArray(innings.lastBalls) ? innings.lastBalls : [];
    $('lastBalls').innerHTML = lastBalls.map((label) =>
      `<span class="${ballDotClass(label)}">${esc(label)}</span>`
    ).join('');
    const nextBall = Number(innings.balls || 0) + 1;
    $('overLine').textContent = `${Math.floor(nextBall / 6)}.${nextBall % 6} this ball`;

    const isLive = match.status === 'live' && !innings.completed;
    const hasBowler = Boolean(currentBowlerId(matchState));
    const canScore = isLive && hasBowler && !state.busy && !state.flushing;
    document.querySelectorAll('.key').forEach((key) => {
      key.disabled = !canScore;
    });
    document.querySelectorAll('button[data-action="undo"], button[data-action="swap"]').forEach((button) => {
      button.disabled = state.busy || match.status !== 'live';
    });
    $('scoringHint').textContent = !isLive
      ? (match.status === 'complete' ? 'Match complete.' : 'Waiting for the next innings.')
      : !hasBowler ? 'Choose a bowler to start the over.'
        : state.queue.length ? 'Balls are queued offline and will replay automatically.'
          : 'Tap a key to record a ball.';

    const needsBowler = isLive && !hasBowler;
    if (needsBowler) {
      renderBowlerChoices(matchState);
      showSheet('bowlerSheet');
    } else {
      closeSheet('bowlerSheet');
    }

    const isBreak = match.status === 'innings_break';
    $('breakBanner').classList.toggle('hidden', !isBreak);
    $('breakText').textContent = `Target ${match.target || 0}${chaseText ? ` · ${chaseText}` : ''}`;
    if (isBreak && state.lastStatus !== 'innings_break') renderNextInningsChoices(matchState);

    const isComplete = match.status === 'complete';
    $('resultPanel').classList.toggle('hidden', !isComplete);
    if (isComplete) {
      if (state.lastStatus !== 'complete' || !$('resultOverride').value) {
        $('resultOverride').value = match.resultText || '';
      }
      if (state.lastStatus !== 'complete' || !$('motmSelect').value) {
        renderMotmOptions(matchState, match.motmPlayerId);
      }
      $('superOverBtn').classList.toggle('hidden', !/tied/i.test(match.resultText || ''));
    }
    state.lastStatus = match.status;
    refreshConnectionBadge();
    refreshQueueBadge();
  }

  function renderBowlerChoices(matchState) {
    const teamId = bowlingTeamId(matchState);
    if (state.bowlerTeamId === teamId && $('bowlerSelect').options.length) return;
    fillSelect($('bowlerSelect'), playerOptions(getLiveXi(matchState, teamId)), {
      placeholder: 'Select bowler'
    });
    state.bowlerTeamId = teamId;
  }

  function renderNextInningsChoices(matchState) {
    const battingId = battingTeamId(matchState);
    const bowlers = getLiveXi(matchState, bowlingTeamId(matchState));
    const batters = getLiveXi(matchState, battingId);
    fillSelect($('nextStriker'), playerOptions(batters), { value: batters[0] && batters[0].id });
    fillSelect($('nextNonStriker'), playerOptions(batters), { value: batters[1] && batters[1].id });
    fillSelect($('nextBowler'), playerOptions(bowlers), { value: bowlers[0] && bowlers[0].id });
  }

  function renderMotmOptions(matchState, selectedId) {
    const seen = new Set();
    const players = [];
    Object.values(matchState.squads || {}).forEach((squad) => {
      (squad || []).forEach((player) => {
        if (!seen.has(player.id)) {
          seen.add(player.id);
          players.push(player);
        }
      });
    });
    fillSelect($('motmSelect'), playerOptions(players), {
      placeholder: 'Choose player',
      value: selectedId || ''
    });
  }

  function refreshConnectionBadge() {
    const badge = $('connectionBadge');
    const connected = Boolean(state.socket && state.socket.connected);
    badge.textContent = connected ? `${tr('live')} · connected` : (navigator.onLine ? 'Online' : 'Offline');
    badge.classList.toggle('live', connected);
  }

  function openExtraSheet(kind) {
    state.pendingExtra = kind;
    state.pendingExtraRuns = 0;
    const titles = {
      wide: tr('wide'),
      no_ball: tr('noBall'),
      bye: tr('bye'),
      leg_bye: tr('legBye')
    };
    $('extraTitle').textContent = titles[kind] || 'Extra';
    $('extraHint').textContent = kind === 'wide'
      ? 'Choose runs in addition to the one-run penalty.'
      : kind === 'no_ball'
        ? 'Choose runs off the bat, or runs with a bye/leg bye.'
        : 'Choose runs for this extra.';
    $('secondaryExtraRow').classList.toggle('hidden', kind !== 'no_ball');
    $('secondaryExtra').value = '';
    document.querySelectorAll('.extra-chip').forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.extraRuns) === 0);
    });
    showSheet('extraSheet');
  }

  function applyExtra() {
    const kind = state.pendingExtra;
    if (!kind) return;
    const runs = state.pendingExtraRuns;
    const secondary = kind === 'no_ball' ? ($('secondaryExtra').value || null) : null;
    closeSheet('extraSheet');
    let payload;
    if (kind === 'no_ball') {
      payload = secondary
        ? { runs: 0, extraType: 'no_ball', extraRuns: runs, secondaryExtraType: secondary, wicket: false }
        : { runs, extraType: 'no_ball', extraRuns: 0, secondaryExtraType: null, wicket: false };
    } else {
      payload = { runs: 0, extraType: kind, extraRuns: runs, secondaryExtraType: null, wicket: false };
    }
    sendBall(payload);
  }

  function openWicketSheet() {
    const matchState = state.current;
    if (!matchState) return;
    const batters = getLiveXi(matchState, battingTeamId(matchState));
    const fielders = getLiveXi(matchState, bowlingTeamId(matchState));
    const strikerId = matchState.striker && matchState.striker.id;
    const nonStrikerId = matchState.nonStriker && matchState.nonStriker.id;

    fillSelect($('wicketType'), WICKET_TYPES.map((type) => ({
      value: type,
      label: type.replace(/_/g, ' ')
    })), { value: 'bowled' });
    fillSelect($('fielderSelect'), playerOptions(fielders), { placeholder: 'Select fielder' });
    const dismissed = [];
    if (matchState.striker) dismissed.push({ value: strikerId, label: `${matchState.striker.name} (striker)` });
    if (matchState.nonStriker) dismissed.push({ value: nonStrikerId, label: `${matchState.nonStriker.name} (non-striker)` });
    fillSelect($('dismissedSelect'), dismissed, { value: strikerId });
    const incoming = batters.filter((player) => player.id !== strikerId && player.id !== nonStrikerId);
    if (!incoming.length) {
      showToast('No incoming batter available', true);
      return;
    }
    fillSelect($('newBatsmanSelect'), playerOptions(incoming), { value: incoming[0].id });
    updateFielderRow();
    showSheet('wicketSheet');
  }

  function updateFielderRow() {
    const needsFielder = NEEDS_FIELDER.has($('wicketType').value);
    $('fielderRow').classList.toggle('hidden', !needsFielder);
  }

  function applyWicket() {
    const wicketType = $('wicketType').value;
    const fielderId = $('fielderSelect').value;
    const dismissedBatsmanId = $('dismissedSelect').value;
    const newBatsmanId = $('newBatsmanSelect').value;
    if (!WICKET_TYPES.includes(wicketType)) {
      showToast('Select a valid wicket type', true);
      return;
    }
    if (NEEDS_FIELDER.has(wicketType) && !fielderId) {
      showToast('Select a fielder for this wicket', true);
      return;
    }
    if (!newBatsmanId) {
      showToast('Select the incoming batsman', true);
      return;
    }
    closeSheet('wicketSheet');
    sendBall({
      runs: 0,
      extraType: null,
      extraRuns: 0,
      secondaryExtraType: null,
      wicket: true,
      wicketType,
      fielderId: fielderId || null,
      dismissedBatsmanId,
      newBatsmanId
    });
  }

  async function applyBowler() {
    const bowlerId = $('bowlerSelect').value;
    if (!bowlerId || !state.matchId || state.busy) {
      showToast('Select a bowler', true);
      return;
    }
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/bowler`, {
        method: 'POST',
        body: { bowlerId }
      });
      state.current = nextState;
      state.localBowlerId = bowlerId;
      closeSheet('bowlerSheet');
      saveCachedState(nextState);
      renderCurrent();
      showToast('Bowler set');
      flushQueue();
    } catch (error) {
      showToast(error.message || 'Could not set bowler', true);
    } finally {
      setBusy(false);
    }
  }

  async function applyNextInnings() {
    const strikerId = $('nextStriker').value;
    const nonStrikerId = $('nextNonStriker').value;
    const bowlerId = $('nextBowler').value;
    if (!strikerId || !nonStrikerId || strikerId === nonStrikerId) {
      showToast('Select two different openers', true);
      return;
    }
    if (!bowlerId) {
      showToast('Select the first bowler', true);
      return;
    }
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/next-innings`, {
        method: 'POST',
        body: { strikerId, nonStrikerId, bowlerId }
      });
      state.current = nextState;
      state.localBowlerId = bowlerId;
      closeSheet('nextInningsSheet');
      saveCachedState(nextState);
      renderCurrent();
      showToast('Next innings started');
      flushQueue();
    } catch (error) {
      showToast(error.message || 'Could not start innings', true);
    } finally {
      setBusy(false);
    }
  }

  async function saveResult() {
    if (!state.matchId || state.busy) return;
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/finish`, {
        method: 'POST',
        body: {
          resultText: $('resultOverride').value.trim() || (state.current && state.current.match.resultText) || '',
          motmPlayerId: $('motmSelect').value || null
        }
      });
      state.current = nextState;
      saveCachedState(nextState);
      renderCurrent();
      showToast('Result saved');
    } catch (error) {
      showToast(error.message || 'Could not save result', true);
    } finally {
      setBusy(false);
    }
  }

  async function createSuperOver() {
    if (!state.matchId || state.busy) return;
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/super-over`, {
        method: 'POST'
      });
      state.current = nextState;
      saveCachedState(nextState);
      renderCurrent();
      showToast('Super Over created');
    } catch (error) {
      showToast(error.message || 'Could not create Super Over', true);
    } finally {
      setBusy(false);
    }
  }

  async function refreshNow() {
    if (!state.matchId) {
      showToast('No match selected', true);
      return;
    }
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/state`);
      state.current = nextState;
      saveCachedState(nextState);
      renderCurrent();
      showToast('Score refreshed');
      flushQueue();
    } catch (error) {
      showToast(error.message || 'Refresh failed', true);
    }
  }

  async function changeLanguage(language) {
    C.setLanguage(language);
    $('langSelect').value = language;
    if (state.current) renderCurrent();
    if (!state.token) return;
    try {
      await api('/language', { method: 'POST', body: { language } });
    } catch (error) {
      if (error.status !== 401) showToast(error.message || 'Language update failed', true);
    }
  }

  function toggleTheme() {
    const light = document.body.classList.toggle('light');
    localStorage.setItem('cricket_light', light ? '1' : '0');
    $('themeToggle').textContent = light ? 'Dark' : 'Light';
  }

  async function doSwap() {
    if (state.busy || !state.matchId || !state.current || state.current.match.status !== 'live') return;
    setBusy(true);
    try {
      const nextState = await api(`/matches/${encodeId(state.matchId)}/swap`, { method: 'POST' });
      state.current = nextState;
      saveCachedState(nextState);
      renderCurrent();
      showToast('Batsmen swapped');
    } catch (error) {
      showToast(error.message || 'Swap failed', true);
    } finally {
      setBusy(false);
    }
  }

  function queueKey() {
    return `cricket_pending_balls_${state.matchId}`;
  }

  function appliedKey() {
    return `cricket_ball_ids_${state.matchId}`;
  }

  function matchStateKey(id) {
    return `cricket_saved_state_${id}`;
  }

  function saveCachedState(matchState) {
    if (!matchState || !matchState.match || !matchState.match.id) return;
    localStorage.setItem(matchStateKey(matchState.match.id), JSON.stringify(matchState));
  }

  function loadCachedState(id) {
    try {
      return JSON.parse(localStorage.getItem(matchStateKey(id)) || 'null');
    } catch {
      return null;
    }
  }

  function loadQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(queueKey()) || '[]');
      const queue = Array.isArray(parsed) ? parsed : [];
      state.queue = queue;
      return queue;
    } catch {
      state.queue = [];
      return [];
    }
  }

  function saveQueue(queue) {
    state.queue = Array.isArray(queue) ? queue : [];
    localStorage.setItem(queueKey(), JSON.stringify(state.queue));
    refreshQueueBadge();
    if (state.current) renderCurrent();
  }

  function getAppliedIds() {
    try {
      const parsed = JSON.parse(localStorage.getItem(appliedKey()) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function markApplied(clientId) {
    const ids = getAppliedIds();
    if (ids.includes(clientId)) return;
    ids.push(clientId);
    if (ids.length > 300) ids.splice(0, ids.length - 300);
    localStorage.setItem(appliedKey(), JSON.stringify(ids));
  }

  function refreshQueueBadge() {
    const badge = $('queueBadge');
    const count = loadQueue().length;
    badge.classList.toggle('hidden', count === 0);
    badge.textContent = count ? `Queued - offline (${count})` : 'Queued - offline';
  }

  function expectedBall(entry) {
    const payload = entry.payload || {};
    const rawRuns = Number(payload.runs) || 0;
    const extraRuns = Number(payload.extraRuns === undefined ? payload.runs : payload.extraRuns) || 0;
    let batterRuns = 0;
    let total = 0;
    if (payload.extraType === 'wide') {
      total = 1 + extraRuns;
    } else if (payload.extraType === 'no_ball') {
      batterRuns = rawRuns;
      total = 1 + rawRuns + extraRuns;
    } else if (payload.extraType === 'bye' || payload.extraType === 'leg_bye') {
      total = extraRuns;
    } else {
      batterRuns = rawRuns;
      total = rawRuns;
    }
    return {
      batterRuns,
      total,
      extraType: payload.extraType || null,
      secondary: payload.secondaryExtraType || null,
      wicket: Boolean(payload.wicket),
      wicketType: payload.wicket ? payload.wicketType : null
    };
  }

  function isBallApplied(entry) {
    if (getAppliedIds().includes(entry.clientId)) return true;
    const matchState = state.current;
    if (!matchState || !matchState.innings || !Array.isArray(matchState.innings.allBalls)) return false;
    const expected = expectedBall(entry);
    const queuedAt = Date.parse(entry.queuedAt) || 0;
    return matchState.innings.allBalls.some((ball) => {
      if (!ball.timestamp) return false;
      const timestamp = Date.parse(ball.timestamp);
      if (!Number.isFinite(timestamp) || timestamp < queuedAt - 2000) return false;
      if (String(ball.batsman_id) !== String(entry.pre.strikerId)) return false;
      if (String(ball.bowler_id) !== String(entry.pre.bowlerId)) return false;
      if (Number(ball.total_runs) !== expected.total) return false;
      if (Number(ball.batter_runs) !== expected.batterRuns) return false;
      if ((ball.extra_type || null) !== expected.extraType) return false;
      if ((ball.secondary_extra_type || null) !== expected.secondary) return false;
      if (Boolean(ball.is_wicket) !== expected.wicket) return false;
      if (expected.wicket && (ball.wicket_type || null) !== expected.wicketType) return false;
      return true;
    });
  }

  function pruneAppliedQueued() {
    const queue = loadQueue();
    const remaining = queue.filter((entry) => !isBallApplied(entry));
    if (remaining.length !== queue.length) saveQueue(remaining);
    return remaining;
  }

  async function sendBall(payload) {
    if (!state.matchId || !state.current || state.busy || state.flushing) return;
    const clientId = makeClientId();
    const queuedAt = new Date().toISOString();
    const ballPayload = Object.assign({ bowlerId: currentBowlerId(state.current) }, payload);
    const entry = {
      clientId,
      queuedAt,
      payload: ballPayload,
      pre: {
        strikerId: state.current.striker && state.current.striker.id,
        nonStrikerId: state.current.nonStriker && state.current.nonStriker.id,
        bowlerId: currentBowlerId(state.current),
        balls: state.current.innings && state.current.innings.balls,
        runs: state.current.innings && state.current.innings.runs,
        wickets: state.current.innings && state.current.innings.wickets
      }
    };
    setBusy(true);
    try {
      const result = await api(`/matches/${encodeId(state.matchId)}/ball`, {
        method: 'POST',
        headers: { 'X-Client-Request-Id': clientId },
        body: ballPayload
      });
      markApplied(clientId);
      handleBallResult(result, entry.pre);
      setBusy(false);
      flushQueue();
    } catch (error) {
      setBusy(false);
      if (isNetworkError(error)) {
        const queue = loadQueue();
        if (!queue.some((item) => item.clientId === clientId)) queue.push(entry);
        saveQueue(queue);
        showToast('Queued - offline');
      } else {
        showToast(error.message || 'Could not record ball', true);
      }
    }
  }

  function handleBallResult(result, pre) {
    if (!result) return;
    if (result.state) {
      const ball = result.ball || {};
      const illegal = ball.extra_type === 'wide' || ball.extra_type === 'no_ball';
      const beforeBalls = pre ? Number(pre.balls) || 0 : 0;
      const afterBalls = Number(result.state.innings && result.state.innings.balls) || 0;
      if (!illegal && beforeBalls % 6 !== 0 && afterBalls % 6 === 0) state.localBowlerId = null;
      if (result.state.bowler && result.state.bowler.id) state.localBowlerId = result.state.bowler.id;
      state.current = result.state;
      saveCachedState(result.state);
      renderCurrent();
    }
    (result.events || []).forEach((event) => {
      const label = event && event.label;
      if (label && /^(FOUR|SIX|WICKET)/i.test(String(label))) showToast(label);
    });
    if (result.inningsBreak) {
      showToast(`Innings break - target ${result.target || (result.state && result.state.match.target) || 0}`);
    }
    if (result.matchComplete) showToast(result.resultText || 'Match complete');
  }

  function scheduleFlush(delay) {
    if (flushTimer) window.clearTimeout(flushTimer);
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      flushQueue();
    }, delay || 5000);
  }

  async function flushQueue() {
    if (state.flushing || state.busy) return;
    if (flushTimer) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    let queue = loadQueue();
    if (!queue.length) return;
    const canReplay = navigator.onLine || Boolean(state.socket && state.socket.connected);
    if (!canReplay) {
      scheduleFlush();
      return;
    }
    state.flushing = true;
    setBusy(true);
    let changed = false;
    try {
      while (queue.length) {
        const entry = queue[0];
        if (isBallApplied(entry)) {
          queue.shift();
          changed = true;
          continue;
        }
        try {
          const result = await api(`/matches/${encodeId(state.matchId)}/ball`, {
            method: 'POST',
            headers: { 'X-Client-Request-Id': entry.clientId },
            body: entry.payload
          });
          markApplied(entry.clientId);
          handleBallResult(result, entry.pre);
          queue.shift();
          changed = true;
        } catch (error) {
          if (error.status === 401) break;
          if (isNetworkError(error)) {
            scheduleFlush();
            break;
          }
          showToast(`Queued ball skipped: ${error.message || 'invalid ball'}`, true);
          queue.shift();
          changed = true;
        }
      }
    } finally {
      if (changed) saveQueue(queue);
      state.flushing = false;
      setBusy(false);
    }
  }

  async function doUndo() {
    if (state.busy || !state.matchId || !state.current || state.current.match.status !== 'live') return;
    const queue = pruneAppliedQueued();
    if (queue.length) {
      queue.pop();
      saveQueue(queue);
      showToast('Queued ball removed');
      return;
    }
    setBusy(true);
    try {
      const result = await api(`/matches/${encodeId(state.matchId)}/undo`, { method: 'POST' });
      if (result && result.state) {
        state.current = result.state;
        saveCachedState(result.state);
        renderCurrent();
      }
      showToast('Last ball undone');
    } catch (error) {
      showToast(error.message || 'Undo failed', true);
    } finally {
      setBusy(false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
