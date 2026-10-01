// One-time local web page for entering the BOX token, so it never passes through the chat.
// The MCP server runs on the user's machine; we listen on 127.0.0.1 only, behind a random path.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createClient } from './api.js';
import { readConfig, writeConfig, resolveSettings, envToken } from './config.js';

export const BOX_PROFILE_URL = 'https://box.developersbay.se/profile';
const TIMEOUT_MS = 15 * 60 * 1000;

let active = null; // { url, server, done: Promise }

/** Start (or reuse) the connect page. Returns { url }. */
export async function startConnect({ openBrowser = true, onSaved } = {}) {
  if (active) {
    if (openBrowser) openUrl(active.url);
    return { url: active.url, reused: true };
  }
  const secret = randomBytes(24).toString('base64url');
  const path = `/connect/${secret}`;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== path) return send(res, 404, 'Not found');

    if (req.method === 'GET') return send(res, 200, page());

    if (req.method === 'POST') {
      // The random secret in the path is the real protection. On top of that, reject posts
      // coming from another site. Browsers may send "Origin: null" for form posts, so allow that,
      // and compare against the Host header (the port can differ behind port forwarding).
      const origin = req.headers.origin;
      if (origin && origin !== 'null' && origin !== `http://${req.headers.host}`) return send(res, 403, 'Forbidden');
      let body = '';
      for await (const c of req) {
        body += c;
        if (body.length > 10_000) return send(res, 413, 'Too large');
      }
      const token = new URLSearchParams(body).get('token')?.trim();
      if (!token) return send(res, 200, page({ error: 'Klistra in din token först. / Paste your token first.' }));
      try {
        const { url: apiUrl } = await resolveSettings();
        const client = createClient({ token, url: apiUrl });
        const reports = await client.listReports({ max: 1 });
        await writeConfig({ ...(await readConfig()), token });
        const name = [reports[0]?.usage?.firstName, reports[0]?.usage?.lastName].filter(Boolean).join(' ');
        send(res, 200, page({ done: true, name }));
        onSaved?.();
        stop();
      } catch (err) {
        const msg = err.code === 'AUTH'
          ? 'BOX godkände inte token. Kontrollera att du kopierade hela. / BOX rejected the token – check that you copied all of it.'
          : `Något gick fel / Something went wrong: ${err.message}`;
        send(res, 200, page({ error: msg }));
      }
      return;
    }
    send(res, 405, 'Method not allowed');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}${path}`;
  const timer = setTimeout(stop, TIMEOUT_MS);
  timer.unref();
  server.unref();

  function stop() {
    clearTimeout(timer);
    server.close();
    // Node 18's close() leaves idle keep-alive sockets open, so the page could still be reached through them.
    server.closeIdleConnections?.();
    if (active?.server === server) active = null;
  }

  active = { url, server, stop };
  if (openBrowser) openUrl(url);
  return { url, reused: false };
}

export function stopConnect() {
  active?.stop();
}

/** Is a working token configured? Never returns the token itself. */
export async function connectionStatus() {
  const { token, url } = await resolveSettings();
  if (!token) return { connected: false, reason: 'NO_TOKEN' };
  try {
    const reports = await createClient({ token, url }).listReports({ max: 1 });
    const r = reports[0];
    return { connected: true, user: [r?.usage?.firstName, r?.usage?.lastName].filter(Boolean).join(' ') || null, source: envToken() ? 'env' : 'config' };
  } catch (err) {
    if (err.code === 'AUTH') return { connected: false, reason: 'AUTH' };
    throw err;
  }
}

/**
 * Like connectionStatus, but if not connected yet, wait (up to timeoutMs) for a new token to be saved –
 * from the connect page, `developers-bay login`, or anything else that writes the config file.
 * Lets the assistant call this right after `connect` instead of asking the user to say "done".
 */
export async function waitForConnection({ timeoutMs = 0, intervalMs = 500 } = {}) {
  const first = await connectionStatus();
  // An env token can't change while we wait, so there is nothing to wait for.
  if (first.connected || timeoutMs <= 0 || envToken()) return first;

  const started = Date.now();
  const deadline = started + timeoutMs;
  let seen = (await readConfig()).token;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.min(intervalMs, deadline - Date.now())));
    // Something else may be editing the file right now; try again on the next tick.
    const { token } = await readConfig().catch(() => ({}));
    if (token && token !== seen) {
      seen = token;
      const status = await connectionStatus();
      if (status.connected) return { ...status, waitedSeconds: Math.round((Date.now() - started) / 1000) };
    }
  }
  return { ...(await connectionStatus()), timedOut: true, waitedSeconds: Math.round(timeoutMs / 1000) };
}

function openUrl(url) {
  const cmd = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* the URL is also returned to the assistant */ }
}

function send(res, status, body) {
  res.writeHead(status, {
    'content-type': body.startsWith('<!doctype') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
    // Single-use page: don't keep sockets around that would outlive it.
    connection: 'close',
  });
  res.end(body);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page({ error, done, name } = {}) {
  const content = done
    ? `<h1>✔ Klart!</h1>
       <p>${name ? `Inloggad som <b>${esc(name)}</b>. ` : ''}Din token är sparad på den här datorn.</p>
       <p><b>Stäng den här fliken och gå tillbaka till Claude.</b></p>
       <p class="en">Done – your token is saved on this computer. Close this tab and go back to Claude.</p>`
    : `<h1>Koppla Developers Bay till Claude</h1>
       <ol>
         <li>Öppna <a href="${BOX_PROFILE_URL}" target="_blank" rel="noopener">din profil i BOX</a> och scrolla längst ner till <b>Access tokens</b>.</li>
         <li>Klicka på <b>Create token</b> och kopiera den direkt. Den visas bara en gång.</li>
         <li>Klistra in den här:</li>
       </ol>
       ${error ? `<p class="err">${esc(error)}</p>` : ''}
       <form method="post">
         <input name="token" type="password" autocomplete="off" autofocus placeholder="Klistra in token" required>
         <button type="submit">Spara</button>
       </form>
       <p class="note">Token sparas bara på din dator (~/.config/developers-bay) och skickas bara till Developers Bay. Claude ser den aldrig.</p>
       <p class="en">English: open your BOX profile, scroll to <b>Access tokens</b> at the bottom, click <b>Create token</b> and paste it above. It is stored only on this computer.</p>`;
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>developers-bay – koppla BOX</title>
<style>
  :root{color-scheme:light dark;--bg:#f6f5f2;--card:#fff;--fg:#1b1f24;--muted:#5f6670;--accent:#142234;--gold:#f5c451;--err:#b3261e}
  @media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1c1f24;--fg:#e8e6e1;--muted:#a0a6ad;--accent:#f5c451;--err:#ff8a80}}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}
  main{background:var(--card);max-width:480px;width:100%;border-radius:16px;padding:28px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
  h1{font-size:22px;margin:0 0 16px}
  ol{padding-left:20px}li{margin:6px 0}
  a{color:inherit;text-decoration-color:var(--gold);text-decoration-thickness:2px}
  form{display:flex;gap:8px;margin:16px 0}
  input{flex:1;min-width:0;padding:10px 12px;border-radius:10px;border:1px solid var(--muted);background:transparent;color:inherit;font:inherit}
  button{padding:10px 18px;border:0;border-radius:10px;background:var(--accent);color:var(--card);font:inherit;font-weight:600;cursor:pointer}
  .note,.en{color:var(--muted);font-size:14px}.en{border-top:1px solid color-mix(in srgb,var(--muted) 30%,transparent);padding-top:12px;margin-top:16px}
  .err{color:var(--err);font-weight:600}
</style></head><body><main>${content}</main></body></html>`;
}
