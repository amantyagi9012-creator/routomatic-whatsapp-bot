const http = require('http');
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const PORT = parseInt(process.env.PORT || '4200', 10);
const HOST = process.env.HOST || '0.0.0.0';
const AUTH_DIR = process.env.AUTH_DIR
  ? path.resolve(process.env.AUTH_DIR)
  : path.join(__dirname, 'auth');

if (!fs.existsSync(AUTH_DIR)) {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
}

let sock = null;
let connectionStatus = 'starting';
let latestQrDataUrl = '';
let connectedUser = null;

async function startWhatsApp() {
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['Routomatic ISKPRO', 'Chrome', '1.0.0']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        connectionStatus = 'qr_ready';
        latestQrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
      }
      if (connection === 'open') {
        connectionStatus = 'connected';
        latestQrDataUrl = '';
        connectedUser = sock.user ? sock.user.id.split(':')[0] : 'Connected';
        console.log('WhatsApp connected as:', connectedUser);
      }
      if (connection === 'close') {
        const statusCode =
          lastDisconnect &&
          lastDisconnect.error &&
          lastDisconnect.error.output &&
          lastDisconnect.error.output.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        connectionStatus = shouldReconnect ? 'reconnecting' : 'logged_out';
        connectedUser = null;
        if (shouldReconnect) {
          setTimeout(startWhatsApp, 3000);
        } else {
          // Clear auth so a fresh QR can be scanned
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          fs.mkdirSync(AUTH_DIR, { recursive: true });
          setTimeout(startWhatsApp, 2000);
        }
      }
    });
  } catch (err) {
    console.error('WhatsApp init error:', err);
    connectionStatus = 'error';
    setTimeout(startWhatsApp, 5000);
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function formatJid(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const full = digits.length === 10 ? `91${digits}` : digits;
  return `${full}@s.whatsapp.net`;
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];

  if (req.method === 'GET' && (urlPath === '/healthz' || urlPath === '/api/health')) {
    return sendJson(res, 200, {
      ok: true,
      service: 'routomatic-whatsapp-bot',
      status: connectionStatus,
      connectedUser
    });
  }

  if (req.method === 'GET' && urlPath === '/status') {
    return sendJson(res, 200, {
      ok: true,
      status: connectionStatus,
      connectedUser,
      qrDataUrl: latestQrDataUrl
    });
  }

  if (req.method === 'POST' && urlPath === '/send') {
    try {
      const body = await readBody(req);
      const phone = body.phone;
      const message = String(body.message || 'Please complete your trip').trim();
      if (!phone) return sendJson(res, 400, { ok: false, error: 'phone is required' });
      if (connectionStatus !== 'connected' || !sock) {
        return sendJson(res, 503, { ok: false, error: 'WhatsApp not connected yet. Scan QR code at / first.' });
      }
      const jid = formatJid(phone);
      await sock.sendMessage(jid, { text: message });
      return sendJson(res, 200, { ok: true, to: jid, message });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/reset') {
    try {
      if (sock) await sock.logout().catch(() => {});
    } catch {}
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    connectionStatus = 'restarting';
    latestQrDataUrl = '';
    connectedUser = null;
    setTimeout(startWhatsApp, 1000);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && urlPath === '/') {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Routomatic ISKPRO — WhatsApp Bot Setup</title>
  <style>
    body { margin:0; font-family:Inter,Arial,sans-serif; background:linear-gradient(135deg,#020817,#061844,#0a2d75); color:#f0f9ff; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:20px; }
    .card { width:100%; max-width:440px; background:rgba(7,22,58,0.82); backdrop-filter:blur(20px); border:1px solid rgba(56,189,248,0.35); border-radius:22px; padding:28px; text-align:center; box-shadow:0 24px 60px rgba(0,0,0,0.6); }
    h1 { font-size:1.3rem; margin:0 0 6px 0; }
    p { font-size:0.85rem; color:#bae6fd; margin:0 0 18px 0; }
    .pill { display:inline-block; padding:5px 12px; border-radius:999px; font-size:0.78rem; font-weight:700; margin-bottom:16px; background:rgba(14,165,233,0.2); border:1px solid rgba(56,189,248,0.45); color:#bae6fd; }
    .pill.ok { background:rgba(34,197,94,0.2); border-color:rgba(34,197,94,0.5); color:#86efac; }
    img { background:#fff; padding:10px; border-radius:16px; max-width:260px; width:100%; }
    input, button { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:999px; border:1px solid rgba(56,189,248,0.3); font-family:inherit; font-size:0.85rem; margin-top:8px; }
    input { background:rgba(2,8,28,0.65); color:#fff; border-radius:10px; }
    button { background:#0ea5e9; color:#fff; font-weight:700; border:none; cursor:pointer; }
    button.danger { background:transparent; border:1px solid rgba(239,68,68,0.5); color:#fca5a5; margin-top:14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Routomatic WhatsApp Bot</h1>
    <p>Scan QR once with Admin WhatsApp (9058685462) to enable automated trip reminders.</p>
    <div id="statusPill" class="pill">Loading...</div>
    <div id="qrBox"></div>
    <div id="testBox" style="display:none;margin-top:16px;text-align:left;">
      <input id="testPhone" value="9058685462" placeholder="10-digit phone" />
      <input id="testMsg" value="Please complete your trip" placeholder="Message" />
      <button onclick="sendTest()">Send Test WhatsApp</button>
      <div id="testRes" style="font-size:0.78rem;margin-top:8px;color:#86efac;"></div>
    </div>
    <button class="danger" onclick="resetSession()">Reset / New QR Code</button>
  </div>
  <script>
    async function poll() {
      try {
        const r = await fetch('/status');
        const d = await r.json();
        const pill = document.getElementById('statusPill');
        const qrBox = document.getElementById('qrBox');
        const testBox = document.getElementById('testBox');
        if (d.status === 'connected') {
          pill.className = 'pill ok';
          pill.textContent = 'Connected: +' + d.connectedUser;
          qrBox.innerHTML = '';
          testBox.style.display = 'block';
        } else {
          pill.className = 'pill';
          pill.textContent = 'Status: ' + d.status;
          testBox.style.display = 'none';
          if (d.qrDataUrl) {
            qrBox.innerHTML = '<img src="' + d.qrDataUrl + '" alt="WhatsApp QR Code" />';
          } else {
            qrBox.innerHTML = '<p>Generating QR code...</p>';
          }
        }
      } catch {}
    }
    async function sendTest() {
      const r = await fetch('/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: document.getElementById('testPhone').value,
          message: document.getElementById('testMsg').value
        })
      });
      const d = await r.json();
      document.getElementById('testRes').textContent = d.ok ? 'Sent successfully!' : ('Error: ' + d.error);
    }
    async function resetSession() {
      await fetch('/reset', { method: 'POST' });
      poll();
    }
    poll();
    setInterval(poll, 3000);
  </script>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`Routomatic WhatsApp Bot running at http://${HOST}:${PORT}`);
  startWhatsApp();
});
