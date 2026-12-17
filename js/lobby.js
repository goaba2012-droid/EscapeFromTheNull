const authStatus = document.getElementById('auth-status');
const roomStatus = document.getElementById('room-status');
const rankingList = document.getElementById('ranking-list');
const usernameEl = document.getElementById('auth-username');
const passwordEl = document.getElementById('auth-password');
const roomCodeEl = document.getElementById('room-code-input');

let token = localStorage.getItem('eftn_token') || '';
let currentUser = null;
let currentRoom = null;
let ws = null;
let myRole = null;

// Backend (API/WebSocket). No GitHub Pages precisa apontar para um servidor rodando server.py.
const _qp = new URLSearchParams(location.search);
const _apiFromQuery = _qp.get('backend') || _qp.get('api') || '';
if (_apiFromQuery) localStorage.setItem('eftn_api_base', _apiFromQuery.replace(/\/$/, ''));
const _wsFromQuery = _qp.get('ws') || '';
if (_wsFromQuery) localStorage.setItem('eftn_ws_base', _wsFromQuery.replace(/\/$/, ''));
const API_BASE = (localStorage.getItem('eftn_api_base') || (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? '' : '')).replace(/\/$/, '');
const WS_BASE = (localStorage.getItem('eftn_ws_base') || (API_BASE ? API_BASE.replace(/^http/, 'ws') : '')).replace(/\/$/, '');

function setAuthStatus(msg) { if (authStatus) authStatus.textContent = msg; }
function setRoomStatus(msg) { if (roomStatus) roomStatus.textContent = msg; }

function localUsers(){ try { return JSON.parse(localStorage.getItem('eftn_users')||'{}'); } catch { return {}; } }
function saveLocalUsers(v){ localStorage.setItem('eftn_users', JSON.stringify(v)); }
function localRanks(){ try { return JSON.parse(localStorage.getItem('eftn_ranks')||'{}'); } catch { return {}; } }
function saveLocalRanks(v){ localStorage.setItem('eftn_ranks', JSON.stringify(v)); }
function simpleHash(s){ let h=0; for(let i=0;i<s.length;i++){h=((h<<5)-h)+s.charCodeAt(i); h|=0;} return String(h); }

async function api(path, options = {}) {
  // Fallback local (GitHub Pages/Netlify): contas/ranking locais no navegador
  if (!API_BASE && (location.hostname.endsWith('github.io') || location.protocol === 'file:' || location.hostname.includes('netlify'))) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const users = localUsers();
    const ranks = localRanks();
    if (path === '/api/register' && method === 'POST') {
      const username = String(body.username||'').trim().slice(0,20);
      const password = String(body.password||'');
      const key = username.toLowerCase();
      if (username.length < 3 || password.length < 4) throw new Error('usuario min 3 chars, senha min 4');
      if (users[key]) throw new Error('usuario ja existe');
      users[key] = { username, pass: simpleHash(password), points:0,wins:0,losses:0 };
      ranks[username] = { username, points:0,wins:0,losses:0 };
      saveLocalUsers(users); saveLocalRanks(ranks);
      const tok = 'local_' + key;
      localStorage.setItem('eftn_local_session', key);
      return { token: tok, user: { username, points:0,wins:0,losses:0 } };
    }
    if (path === '/api/login' && method === 'POST') {
      const key = String(body.username||'').trim().toLowerCase();
      const password = String(body.password||'');
      const u = users[key];
      if (!u || u.pass !== simpleHash(password)) throw new Error('usuario ou senha invalidos');
      localStorage.setItem('eftn_local_session', key);
      return { token: 'local_' + key, user: { username: u.username, points:u.points||0, wins:u.wins||0, losses:u.losses||0 } };
    }
    if (path === '/api/me') {
      const key = localStorage.getItem('eftn_local_session') || '';
      const u = users[key];
      if (!u) throw new Error('nao autenticado');
      return { user: { username: u.username, points:u.points||0, wins:u.wins||0, losses:u.losses||0 } };
    }
    if (path === '/api/ranking') {
      const arr = Object.values(ranks).sort((a,b)=>(b.points-a.points)||(b.wins-a.wins)||(a.losses-b.losses));
      return { ranking: arr };
    }
    if (path === '/api/room/create' || path === '/api/room/join' || path.startsWith('/api/room')) {
      throw new Error('Salas PvP online precisam do server.py hospedado. Contas/ranking locais funcionam neste link.');
    }
    if (path === '/api/match/result') return { ok:true };
    throw new Error('API indisponivel neste modo.');
  }
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch((API_BASE || '') + path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro na API');
  return data;
}

async function refreshMe() {
  if (!token) { currentUser = null; setAuthStatus('Nao logado'); return; }
  try {
    const data = await api('/api/me');
    currentUser = data.user;
    setAuthStatus(`Logado como ${currentUser.username} (Pontos: ${currentUser.points} | V: ${currentUser.wins} D: ${currentUser.losses})`);
  } catch {
    token = ''; localStorage.removeItem('eftn_token'); currentUser = null; setAuthStatus('Nao logado');
  }
}

async function loadRanking() {
  try {
    const data = await api('/api/ranking');
    const arr = data.ranking || [];
    if (!arr.length) { rankingList.textContent = 'Sem jogadores ainda.'; return; }
    rankingList.innerHTML = arr.slice(0,10).map((r,i) =>
      `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid rgba(148,163,184,.12);">
        <span>#${i+1} ${r.username}</span>
        <span>${r.points} pts (V:${r.wins} D:${r.losses})</span>
      </div>`
    ).join('');
  } catch (e) {
    rankingList.textContent = 'Ranking/contas online indisponiveis neste modo (use python server.py para PvP/contas). Modo solo funciona normal.';
  }
}

function connectWs() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const wsUrl = WS_BASE || (() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const port = location.port ? `:${location.port}` : '';
    return `${proto}://${location.hostname}${port}`;
  })();
  if (!WS_BASE && location.hostname.endsWith('github.io')) {
    setRoomStatus('PvP online precisa de backend WebSocket (server.py hospedado).');
    return;
  }
  ws = new WebSocket(wsUrl);
  ws.onopen = () => {
    if (currentRoom && token) {
      ws.send(JSON.stringify({ type:'join_room', token, code: currentRoom.code }));
    }
  };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'joined') {
      currentRoom = msg.room;
      myRole = msg.role;
      setRoomStatus(`Sala ${currentRoom.code} | Host: ${currentRoom.host} | Guest: ${currentRoom.guest || '-'} | Voce: ${myRole}`);
    }
    if (msg.type === 'peer_joined') {
      currentRoom = msg.room;
      setRoomStatus(`Sala ${currentRoom.code} | Host: ${currentRoom.host} | Guest: ${currentRoom.guest || '-'} | Voce: ${myRole || '?'}`);
    }
    if (msg.type === 'peer_left') {
      setRoomStatus((roomStatus.textContent || '') + ` | ${msg.username} saiu`);
    }
    if (msg.type === 'start_match') {
      currentRoom = msg.room;
      // role mapping: host survivor, guest monster
      if (currentUser && currentRoom.host === currentUser.username) myRole = currentRoom.hostRole || 'survivor';
      if (currentUser && currentRoom.guest === currentUser.username) myRole = currentRoom.guestRole || 'monster';
      setRoomStatus(`Partida iniciando na sala ${currentRoom.code} como ${myRole}`);
      // dispara evento para main.js iniciar PvP
      window.dispatchEvent(new CustomEvent('eftn-start-pvp', { detail: { role: myRole, room: currentRoom, token } }));
    }
    if (msg.type === 'state' || msg.type === 'input' || msg.type === 'event') {
      window.dispatchEvent(new CustomEvent('eftn-net-message', { detail: msg }));
    }
    if (msg.type === 'error') {
      setRoomStatus(`Erro: ${msg.error}`);
    }
  };
  ws.onclose = () => { /* pode reconectar manualmente */ };
}

window.EFTN_NET = {
  getToken: () => token,
  getUser: () => currentUser,
  getRoom: () => currentRoom,
  getRole: () => myRole,
  send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  },
  async reportResult(winner, loser) {
    if (!currentRoom) return;
    try {
      await api('/api/match/result', { method:'POST', body: JSON.stringify({ code: currentRoom.code, winner, loser }) });
      await loadRanking();
    } catch {}
  }
};

async function register() {
  try {
    const username = usernameEl.value.trim();
    const password = passwordEl.value;
    const data = await api('/api/register', { method:'POST', body: JSON.stringify({ username, password }) });
    token = data.token; localStorage.setItem('eftn_token', token); currentUser = data.user;
    setAuthStatus(`Logado como ${currentUser.username}`);
    await loadRanking();
  } catch (e) { setAuthStatus(`Erro: ${e.message}`); }
}
async function login() {
  try {
    const username = usernameEl.value.trim();
    const password = passwordEl.value;
    const data = await api('/api/login', { method:'POST', body: JSON.stringify({ username, password }) });
    token = data.token; localStorage.setItem('eftn_token', token); currentUser = data.user;
    setAuthStatus(`Logado como ${currentUser.username} (Pontos: ${currentUser.points} | V: ${currentUser.wins} D: ${currentUser.losses})`);
    await loadRanking();
  } catch (e) { setAuthStatus(`Erro: ${e.message}`); }
}
function logout() {
  token=''; currentUser=null; localStorage.removeItem('eftn_token'); setAuthStatus('Nao logado');
}

async function createRoom() {
  try {
    if (!token) return setRoomStatus('Faca login primeiro.');
    const data = await api('/api/room/create', { method:'POST', body: JSON.stringify({}) });
    currentRoom = data.room;
    myRole = 'survivor';
    roomCodeEl.value = currentRoom.code;
    setRoomStatus(`Sala criada: ${currentRoom.code} (voce e host/sobrevivente). Aguardando outro jogador...`);
    connectWs();
  } catch (e) { setRoomStatus(`Erro: ${e.message}`); }
}
async function joinRoom() {
  try {
    if (!token) return setRoomStatus('Faca login primeiro.');
    const code = roomCodeEl.value.trim().toUpperCase();
    if (!code) return setRoomStatus('Digite o codigo da sala.');
    const data = await api('/api/room/join', { method:'POST', body: JSON.stringify({ code }) });
    currentRoom = data.room;
    myRole = (currentUser && currentRoom.host === currentUser.username) ? 'survivor' : 'monster';
    setRoomStatus(`Entrou na sala ${currentRoom.code}. Voce: ${myRole}`);
    connectWs();
  } catch (e) { setRoomStatus(`Erro: ${e.message}`); }
}

function startPvp() {
  if (!currentRoom) return setRoomStatus('Crie ou entre em uma sala primeiro.');
  if (!ws || ws.readyState !== WebSocket.OPEN) connectWs();
  // host pede inicio
  if (currentUser && currentRoom.host === currentUser.username) {
    ws?.readyState === WebSocket.OPEN ? ws.send(JSON.stringify({ type:'start_match', code: currentRoom.code })) : setRoomStatus('Conectando websocket...');
  } else {
    setRoomStatus('Aguardando o host iniciar a partida...');
  }
}

document.getElementById('btn-register')?.addEventListener('click', register);
document.getElementById('btn-login')?.addEventListener('click', login);
document.getElementById('btn-logout')?.addEventListener('click', logout);
document.getElementById('btn-create-room')?.addEventListener('click', createRoom);
document.getElementById('btn-join-room')?.addEventListener('click', joinRoom);
document.getElementById('btn-start-pvp')?.addEventListener('click', startPvp);

refreshMe();
loadRanking();
