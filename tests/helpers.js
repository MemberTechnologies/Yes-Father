'use strict';
/* Shared helpers for the test suite.
   Everything runs against the REAL Laragon stack:
     • MySQL  127.0.0.1:3306 (credentials from .env)
     • Mailpit SMTP 127.0.0.1:1025 / HTTP API http://127.0.0.1:8025
   No mocks, no fakes: the suite boots app.js exactly as `npm start` does. */

const path = require('path');
const { spawn } = require('child_process');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');

dotenv.config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const ROOT = path.join(__dirname, '..');
const PORT = parseInt(process.env.TEST_PORT, 10) || 3100;
const BASE = `http://127.0.0.1:${PORT}`;
const MAILPIT = (process.env.MAILPIT_URL || 'http://127.0.0.1:8025').replace(/\/+$/, '');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------------------------------------------------------- database */
function dbConfig(overrides = {}) {
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    ...overrides,
  };
}

async function query(sql, params = []) {
  const connection = await mysql.createConnection(dbConfig());
  try {
    const [rows] = await connection.execute(sql, params);
    return rows;
  } finally {
    await connection.end();
  }
}

/* --------------------------------------------------------------- HTTP client */
function extractCsrf(html) {
  const input = /name="_csrf"\s+value="([^"]+)"/.exec(html);
  if (input) return input[1];
  const meta = /name="csrf-token"\s+content="([^"]+)"/.exec(html);
  return meta ? meta[1] : null;
}

class Session {
  constructor() {
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  absorb(res) {
    const headers = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    headers.forEach((line) => {
      const pair = line.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    });
  }

  async get(pathname) {
    const res = await fetch(BASE + pathname, {
      headers: this.cookieHeader() ? { cookie: this.cookieHeader() } : {},
      redirect: 'manual',
    });
    this.absorb(res);
    const html = await res.text();
    return { res, html, status: res.status, location: res.headers.get('location') };
  }

  async post(pathname, fields) {
    const body = new URLSearchParams(fields).toString();
    const res = await fetch(BASE + pathname, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(this.cookieHeader() ? { cookie: this.cookieHeader() } : {}),
      },
      body,
      redirect: 'manual',
    });
    this.absorb(res);
    const text = await res.text();
    return { res, html: text, status: res.status, location: res.headers.get('location') };
  }
}

/* ------------------------------------------------------------------ server */
async function startServer(extraEnv = {}) {
  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    APP_URL: BASE,
    /* A local run must not need Cloudflare: empty keys make verifyTurnstile()
       a no-op, so login/contact/register are reachable without the widget. */
    TURNSTILE_SITE_KEY: '',
    TURNSTILE_SECRET_KEY: '',
    /* Mail goes to the Laragon Mailpit catcher, never to the production SMTP
       server configured in .env. The mailer is exercised end-to-end this way. */
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_SECURE: 'false',
    SMTP_USER: '',
    SMTP_PASSWORD: '',
    MAIL_FROM_ADDRESS: 'no-reply@yes-father.test',
    ...extraEnv,
  };
  const child = spawn(process.execPath, ['app.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const logs = { out: '', err: '' };
  child.stdout.on('data', (chunk) => { logs.out += chunk.toString(); });
  child.stderr.on('data', (chunk) => { logs.err += chunk.toString(); });

  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`app.js exited with code ${child.exitCode}\n${logs.out.slice(-3000)}\n${logs.err.slice(-3000)}`);
    }
    try {
      const res = await fetch(`${BASE}/healthz`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return { child, logs, base: BASE };
    } catch (_) { /* not listening yet */ }
    await sleep(750);
  }
  child.kill('SIGKILL');
  throw new Error(`app.js did not answer /healthz within 90s\n${logs.out.slice(-3000)}\n${logs.err.slice(-3000)}`);
}

async function stopServer(server) {
  if (!server || !server.child || server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && server.child.exitCode === null) await sleep(150);
  if (server.child.exitCode === null) server.child.kill('SIGKILL');
}

/* ------------------------------------------------------------------ mailpit */
async function mailpitJson(pathname, options = {}) {
  const res = await fetch(MAILPIT + pathname, { ...options, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Mailpit ${pathname} -> HTTP ${res.status}`);
  return res.json();
}

async function purgeMailpit() {
  const res = await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  return res.ok;
}

async function waitForEmail(address, { timeoutMs = 15000, pollMs = 750, subjectIncludes = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const data = await mailpitJson('/api/v1/messages');
      const match = (data.messages || []).find((message) => {
        const toMatch = (message.To || []).some((to) => String(to.Address || '').toLowerCase() === address.toLowerCase());
        if (!toMatch) return false;
        if (subjectIncludes && !String(message.Subject || '').toLowerCase().includes(String(subjectIncludes).toLowerCase())) return false;
        return true;
      });
      if (match) return match;
    } catch (_) { /* Mailpit may be mid-restart */ }
    await sleep(pollMs);
  }
  return null;
}

module.exports = {
  ROOT, PORT, BASE, MAILPIT, sleep, dbConfig, query, Session, extractCsrf,
  startServer, stopServer, mailpitJson, purgeMailpit, waitForEmail,
};
