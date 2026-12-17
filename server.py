import asyncio
import base64
import functools
import hashlib
import http.server
import json
import os
import secrets
import socket
import struct
import threading
import socketserver
import time
import webbrowser
from urllib.parse import urlparse, parse_qs

PORT = 8080
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(DIRECTORY, 'data')
USERS_FILE = os.path.join(DATA_DIR, 'users.json')
RANK_FILE = os.path.join(DATA_DIR, 'rankings.json')

os.makedirs(DATA_DIR, exist_ok=True)

def _load_json(path, default):
    if not os.path.exists(path):
        return default
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default

def _save_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

def hash_pw(password, salt=None):
    salt = salt or secrets.token_hex(16)
    h = hashlib.sha256((salt + ':' + password).encode('utf-8')).hexdigest()
    return f'{salt}${h}'

def check_pw(password, stored):
    try:
        salt, _ = stored.split('$', 1)
    except Exception:
        return False
    return hash_pw(password, salt) == stored

# In-memory sessions/rooms
TOKENS = {}  # token -> username
ROOMS = {}   # code -> room
ROOM_LOCK = threading.Lock()

def make_code():
    import random, string
    return ''.join(random.choice(string.ascii_uppercase + string.digits) for _ in range(5))

def get_user(token):
    username = TOKENS.get(token)
    if not username:
        return None
    users = _load_json(USERS_FILE, {})
    u = users.get(username)
    if not u:
        return None
    return {'username': username, 'wins': u.get('wins',0), 'losses': u.get('losses',0), 'points': u.get('points',0)}

def ensure_rank_entry(username):
    ranks = _load_json(RANK_FILE, {})
    if username not in ranks:
        ranks[username] = {'username': username, 'wins':0,'losses':0,'points':0}
        _save_json(RANK_FILE, ranks)
    return ranks

def add_match_result(winner, loser):
    ranks = _load_json(RANK_FILE, {})
    for name in [winner, loser]:
        if name and name not in ranks:
            ranks[name] = {'username': name, 'wins':0,'losses':0,'points':0}
    if winner and winner in ranks:
        ranks[winner]['wins'] += 1
        ranks[winner]['points'] += 3
    if loser and loser in ranks:
        ranks[loser]['losses'] += 1
        ranks[loser]['points'] = max(0, ranks[loser].get('points',0))
    _save_json(RANK_FILE, ranks)

class GameHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def _send_json(self, status, data):
        body = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get('Content-Length', '0') or '0')
        raw = self.rfile.read(length) if length > 0 else b'{}'
        try:
            return json.loads(raw.decode('utf-8') or '{}')
        except Exception:
            return {}

    def _auth_user(self):
        auth = self.headers.get('Authorization','')
        if auth.lower().startswith('bearer '):
            token = auth.split(' ',1)[1].strip()
            return get_user(token), token
        return None, None

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api/me':
            user, _ = self._auth_user()
            if not user: return self._send_json(401, {'error':'nao autenticado'})
            return self._send_json(200, {'user': user})
        if parsed.path == '/api/ranking':
            ranks = _load_json(RANK_FILE, {})
            arr = list(ranks.values())
            arr.sort(key=lambda x: (-x.get('points',0), -x.get('wins',0), x.get('losses',0)))
            return self._send_json(200, {'ranking': arr[:50]})
        if parsed.path == '/api/room':
            user, _ = self._auth_user()
            if not user: return self._send_json(401, {'error':'nao autenticado'})
            code = parse_qs(parsed.query).get('code',[''])[0].strip().upper()
            with ROOM_LOCK:
                room = ROOMS.get(code)
                if not room: return self._send_json(404, {'error':'sala nao encontrada'})
                return self._send_json(200, {'room': room_public(room)})
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        data = self._read_json()
        if parsed.path == '/api/register':
            username = str(data.get('username','')).strip()[:20]
            password = str(data.get('password',''))
            if len(username) < 3 or len(password) < 4:
                return self._send_json(400, {'error':'usuario min 3 chars, senha min 4'})
            users = _load_json(USERS_FILE, {})
            key = username.lower()
            if key in users:
                return self._send_json(400, {'error':'usuario ja existe'})
            users[key] = {'username': username, 'password': hash_pw(password), 'wins':0,'losses':0,'points':0}
            _save_json(USERS_FILE, users)
            ensure_rank_entry(username)
            token = secrets.token_hex(24)
            TOKENS[token] = key
            return self._send_json(200, {'token': token, 'user': get_user(token)})

        if parsed.path == '/api/login':
            username = str(data.get('username','')).strip().lower()
            password = str(data.get('password',''))
            users = _load_json(USERS_FILE, {})
            u = users.get(username)
            if not u or not check_pw(password, u.get('password','')):
                return self._send_json(400, {'error':'usuario ou senha invalidos'})
            token = secrets.token_hex(24)
            TOKENS[token] = username
            return self._send_json(200, {'token': token, 'user': get_user(token)})

        if parsed.path == '/api/room/create':
            user, _ = self._auth_user()
            if not user: return self._send_json(401, {'error':'nao autenticado'})
            with ROOM_LOCK:
                code = make_code()
                while code in ROOMS:
                    code = make_code()
                room = {
                    'code': code,
                    'host': user['username'],
                    'guest': None,
                    'hostRole': 'survivor',
                    'guestRole': 'monster',
                    'status': 'waiting', # waiting/playing/finished
                    'createdAt': time.time(),
                    'players': {},
                }
                ROOMS[code] = room
                return self._send_json(200, {'room': room_public(room)})

        if parsed.path == '/api/room/join':
            user, _ = self._auth_user()
            if not user: return self._send_json(401, {'error':'nao autenticado'})
            code = str(data.get('code','')).strip().upper()
            with ROOM_LOCK:
                room = ROOMS.get(code)
                if not room: return self._send_json(404, {'error':'sala nao encontrada'})
                if room['host'] == user['username']:
                    return self._send_json(200, {'room': room_public(room)})
                if room['guest'] and room['guest'] != user['username']:
                    return self._send_json(400, {'error':'sala cheia'})
                room['guest'] = user['username']
                room['status'] = 'ready'
                return self._send_json(200, {'room': room_public(room)})

        if parsed.path == '/api/match/result':
            user, _ = self._auth_user()
            if not user: return self._send_json(401, {'error':'nao autenticado'})
            code = str(data.get('code','')).strip().upper()
            winner = str(data.get('winner','')).strip()
            loser = str(data.get('loser','')).strip()
            with ROOM_LOCK:
                room = ROOMS.get(code)
                if not room: return self._send_json(404, {'error':'sala nao encontrada'})
                # basic trust for MVP local
                add_match_result(winner, loser)
                room['status'] = 'finished'
            return self._send_json(200, {'ok': True})

        return self._send_json(404, {'error':'not found'})


def room_public(room):
    return {
        'code': room['code'],
        'host': room['host'],
        'guest': room['guest'],
        'hostRole': room['hostRole'],
        'guestRole': room['guestRole'],
        'status': room['status'],
    }

# ---------------- Minimal WebSocket server (RFC6455) ----------------
WS_CLIENTS = {} # ws_id -> {sock, room, username}
WS_BY_ROOM = {} # room_code -> set(ws_id)
WS_LOCK = threading.Lock()

def ws_send(sock, payload):
    data = json.dumps(payload).encode('utf-8')
    header = bytearray([0x81])
    length = len(data)
    if length < 126:
        header.append(length)
    elif length < (1 << 16):
        header.append(126)
        header.extend(struct.pack('!H', length))
    else:
        header.append(127)
        header.extend(struct.pack('!Q', length))
    sock.sendall(header + data)

def ws_broadcast_room(code, payload, exclude=None):
    with WS_LOCK:
        ids = list(WS_BY_ROOM.get(code, set()))
        targets = [WS_CLIENTS[i]['sock'] for i in ids if i in WS_CLIENTS and i != exclude]
    for s in targets:
        try:
            ws_send(s, payload)
        except Exception:
            pass

def ws_handshake(conn, data):
    text = data.decode('utf-8', errors='ignore')
    headers = {}
    for line in text.split('\r\n')[1:]:
        if ':' in line:
            k,v = line.split(':',1)
            headers[k.strip().lower()] = v.strip()
    key = headers.get('sec-websocket-key')
    if not key:
        return False
    accept = base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
    resp = (
        'HTTP/1.1 101 Switching Protocols\r\n'
        'Upgrade: websocket\r\n'
        'Connection: Upgrade\r\n'
        f'Sec-WebSocket-Accept: {accept}\r\n\r\n'
    )
    conn.sendall(resp.encode('utf-8'))
    return True

def ws_read_frame(conn):
    head = conn.recv(2)
    if not head or len(head) < 2:
        return None
    b1, b2 = head[0], head[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        ext = conn.recv(2)
        length = struct.unpack('!H', ext)[0]
    elif length == 127:
        ext = conn.recv(8)
        length = struct.unpack('!Q', ext)[0]
    mask = conn.recv(4) if masked else b''
    payload = b''
    while len(payload) < length:
        chunk = conn.recv(length - len(payload))
        if not chunk:
            break
        payload += chunk
    if masked:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    if opcode == 8:
        return ('close', None)
    if opcode == 9:
        return ('ping', payload)
    if opcode == 1:
        try:
            return ('text', json.loads(payload.decode('utf-8')))
        except Exception:
            return ('text', None)
    return ('other', None)

def ws_client_thread(conn, addr):
    ws_id = secrets.token_hex(8)
    room_code = None
    username = None
    try:
        conn.settimeout(30)
        data = conn.recv(4096)
        if not data or b'Upgrade: websocket' not in data and b'upgrade: websocket' not in data.lower():
            conn.close(); return
        if not ws_handshake(conn, data):
            conn.close(); return
        conn.settimeout(60)
        with WS_LOCK:
            WS_CLIENTS[ws_id] = {'sock': conn, 'room': None, 'username': None}

        while True:
            msg = ws_read_frame(conn)
            if msg is None:
                break
            kind, payload = msg
            if kind == 'close':
                break
            if kind == 'ping':
                # pong
                try:
                    frame = bytearray([0x8A, 0])
                    conn.sendall(frame)
                except Exception:
                    pass
                continue
            if kind != 'text' or not isinstance(payload, dict):
                continue
            t = payload.get('type')
            if t == 'join_room':
                token = payload.get('token')
                code = str(payload.get('code','')).upper().strip()
                user = get_user(token)
                room = ROOMS.get(code)
                if not user or not room:
                    ws_send(conn, {'type':'error','error':'sala/usuario invalido'})
                    continue
                username = user['username']
                room_code = code
                with WS_LOCK:
                    WS_CLIENTS[ws_id]['room'] = code
                    WS_CLIENTS[ws_id]['username'] = username
                    WS_BY_ROOM.setdefault(code, set()).add(ws_id)
                role = 'survivor' if room['host'] == username else ('monster' if room['guest'] == username else 'spectator')
                ws_send(conn, {'type':'joined','room': room_public(room), 'role': role, 'username': username})
                ws_broadcast_room(code, {'type':'peer_joined','username': username, 'room': room_public(room)}, exclude=ws_id)
            elif t == 'state' and room_code:
                # relay game state to other player
                ws_broadcast_room(room_code, {'type':'state','from': username, 'state': payload.get('state')}, exclude=ws_id)
            elif t == 'input' and room_code:
                ws_broadcast_room(room_code, {'type':'input','from': username, 'input': payload.get('input')}, exclude=ws_id)
            elif t == 'event' and room_code:
                ws_broadcast_room(room_code, {'type':'event','from': username, 'event': payload.get('event')}, exclude=ws_id)
            elif t == 'start_match' and room_code:
                room = ROOMS.get(room_code)
                if room and username == room['host'] and room.get('guest'):
                    room['status'] = 'playing'
                    ws_broadcast_room(room_code, {'type':'start_match','room': room_public(room)})
                    ws_send(conn, {'type':'start_match','room': room_public(room)})
    except Exception:
        pass
    finally:
        try:
            with WS_LOCK:
                info = WS_CLIENTS.pop(ws_id, None)
                if info and info.get('room'):
                    code = info['room']
                    WS_BY_ROOM.setdefault(code, set()).discard(ws_id)
                    if not WS_BY_ROOM.get(code):
                        WS_BY_ROOM.pop(code, None)
            if room_code and username:
                ws_broadcast_room(room_code, {'type':'peer_left','username': username})
        except Exception:
            pass
        try:
            conn.close()
        except Exception:
            pass


def ws_server(port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('127.0.0.1', port))
    s.listen(50)
    print(f'WebSocket server on ws://127.0.0.1:{port}')
    while True:
        conn, addr = s.accept()
        threading.Thread(target=ws_client_thread, args=(conn, addr), daemon=True).start()


def find_server(start_port: int):
    for port in range(start_port, start_port + 20):
        try:
            handler = functools.partial(GameHandler, directory=DIRECTORY)
            socketserver.TCPServer.allow_reuse_address = True
            return socketserver.TCPServer(('127.0.0.1', port), handler), port
        except OSError:
            continue
    raise RuntimeError('Nenhuma porta disponivel encontrada.')


if __name__ == '__main__':
    httpd, port = find_server(PORT)
    ws_port = port + 1
    threading.Thread(target=ws_server, args=(ws_port,), daemon=True).start()
    url = f'http://127.0.0.1:{port}/index.html'
    print(f'Escape From The Null rodando em: {url}')
    print('Pressione Ctrl+C para encerrar.')
    threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\nServidor encerrado.')
        httpd.server_close()
