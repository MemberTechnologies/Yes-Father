'use strict';
/* End-to-end tests against a live app.js instance (Laragon MySQL + Mailpit). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  ROOT, query, Session, extractCsrf, startServer, stopServer, purgeMailpit, waitForEmail,
} = require('./helpers');

let server;

test.before(async () => {
  await purgeMailpit();
  server = await startServer();
});

test.after(async () => {
  await stopServer(server);
});

const PUBLIC_PAGES = ['/', '/about', '/manifesto', '/scorecard', '/media', '/live', '/contact', '/login', '/register'];

test('GET /healthz reports a connected, running instance', async () => {
  const res = await fetch(`${server.base}/healthz`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.database, 'connected');
  const revision = /const APP_REVISION = process\.env\.APP_REVISION \|\| '([^']+)'/.exec(
    fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')
  )[1];
  assert.equal(body.revision, revision, 'healthz revision does not match app.js');
});

test('every public page renders', async () => {
  const session = new Session();
  for (const page of PUBLIC_PAGES) {
    const { status, html } = await session.get(page);
    assert.equal(status, 200, `${page} returned ${status}`);
    assert.ok(html.includes('</html>'), `${page} looks truncated`);
  }
});

test('the hero credit line appears on every hero', async () => {
  const session = new Session();
  for (const page of PUBLIC_PAGES.filter((p) => p !== '/login' && p !== '/register')) {
    const { html } = await session.get(page);
    assert.ok(html.includes('Powered By:'), `${page} is missing the credit line`);
    assert.ok(html.includes('Membertechnologies'), `${page} is missing the company name`);
    assert.ok(html.includes('tel:+2348088198888'), `${page} is missing the tel: link`);
  }
});

test('the chat window no longer renders yf-msg__meta', async () => {
  const { html } = await new Session().get('/');
  assert.ok(html.includes('yf-msg__time'), 'timestamp element missing');
  assert.ok(html.includes('Africa/Lagos'), 'GMT+1 formatter missing');
  assert.ok(!html.includes('yf-msg__meta'), 'yf-msg__meta is still in the markup');
});

test('admin area is protected', async () => {
  const { status, location } = await new Session().get('/admin');
  assert.equal(status, 302);
  assert.match(String(location), /\/admin\/login$/);
});

test('the AI endpoint rejects an empty message without calling a provider', async () => {
  const res = await fetch(`${server.base}/api/ai/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /message is required/i);
});

test('contact form: validation, storage and the Mailpit acknowledgement', async () => {
  const session = new Session();
  const page = await session.get('/contact');
  const token = extractCsrf(page.html);
  assert.ok(token, 'no CSRF token on /contact');

  const unique = Date.now();

  /* 1. an invalid e-mail is rejected before anything is stored */
  const invalidEmail = `not-valid-${unique}`;
  const rejected = await session.post('/contact', {
    _csrf: token,
    fullName: 'Test Runner',
    email: invalidEmail,
    subject: `Invalid probe ${unique}`,
    message: 'This submission must be rejected.',
  });
  assert.equal(rejected.status, 302);
  const storedInvalid = await query('SELECT id FROM contact_messages WHERE email = ?', [invalidEmail]);
  assert.equal(storedInvalid.length, 0, 'a message with an invalid e-mail was stored');

  /* 2. a valid submission is stored, then acknowledged through SMTP → Mailpit */
  const email = `qa-${unique}@yes-father.test`;
  const accepted = await session.post('/contact', {
    _csrf: token,
    fullName: 'Test Runner',
    email,
    phone: '08000000000',
    category: 'general',
    subject: `Automated test ${unique}`,
    message: 'Automated end-to-end test of the contact pipeline.',
  });
  assert.equal(accepted.status, 302);
  assert.equal(accepted.location, '/contact');

  const rows = await query('SELECT id FROM contact_messages WHERE email = ?', [email]);
  assert.equal(rows.length, 1, 'contact message was not stored');

  const mail = await waitForEmail(email, { timeoutMs: 20000 });
  assert.ok(mail, 'Mailpit never received the acknowledgement e-mail (check SMTP_HOST/PORT and MAIL_FROM_ADDRESS)');
  assert.match(String(mail.Subject || ''), /received your message/i);

  await query('DELETE FROM contact_messages WHERE email IN (?, ?)', [email, invalidEmail]);
});

test('scorecard: project comment thread end-to-end (post, show, hide)', async () => {
  const stamp = Date.now();
  const publication = await query(
    'INSERT INTO scorecard_publications (title, slug, description, is_published, show_on_teaser, sort_order, created_at, updated_at) VALUES (?,?,?,1,1,0,NOW(),NOW())',
    [`QA Publication ${stamp}`, `qa-publication-${stamp}`, 'Created by the automated test suite.']
  );
  const publicationId = publication.insertId;
  const project = await query(
    'INSERT INTO scorecard_pages (publication_id, page_number, title, caption, description_html, sector, project_location, project_date, media_type, is_published, show_on_teaser, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,0,NOW(),NOW())',
    [publicationId, 1, `QA Project ${stamp}`, 'A project created by the test suite.', '<p>Details</p>', 'Education', 'Makurdi', '2025-05-01', 'none']
  );
  const projectId = project.insertId;

  try {
    const session = new Session();
    const page = await session.get('/scorecard');
    assert.equal(page.status, 200);
    assert.ok(page.html.includes(`QA Project ${stamp}`), 'the project card was not rendered');
    assert.ok(page.html.includes('data-sc-card'), 'project cards are missing');
    assert.ok(page.html.includes('function fuzzy'), 'fuzzy search script is missing');

    const token = extractCsrf(page.html);
    assert.ok(token, 'no CSRF token on /scorecard');

    const body = `Automated comment ${stamp}`;
    const posted = await session.post(`/scorecard/project/${projectId}/comment`, {
      _csrf: token,
      authorName: 'QA Tester',
      authorEmail: 'qa-comment@yes-father.test',
      body,
      website: '',
    });
    assert.equal(posted.status, 302);
    assert.equal(posted.location, `/scorecard#project-${projectId}`);

    const stored = await query('SELECT id, is_hidden AS hidden FROM scorecard_project_comments WHERE project_id = ?', [projectId]);
    assert.equal(stored.length, 1, 'comment was not stored');
    assert.equal(Number(stored[0].hidden), 0);

    const visible = await session.get('/scorecard');
    assert.ok(visible.html.includes(body), 'the comment is not visible on the page');

    await query('UPDATE scorecard_project_comments SET is_hidden = 1 WHERE project_id = ?', [projectId]);
    const hidden = await session.get('/scorecard');
    assert.ok(!hidden.html.includes(body), 'a hidden comment is still rendered publicly');
  } finally {
    await query('DELETE FROM scorecard_project_comments WHERE project_id = ?', [projectId]);
    await query('DELETE FROM scorecard_pages WHERE id = ?', [projectId]);
    await query('DELETE FROM scorecard_publications WHERE id = ?', [publicationId]);
  }
});

test('admin sign-in works with the seeded super administrator', async () => {
  const session = new Session();
  const loginPage = await session.get('/admin/login');
  assert.equal(loginPage.status, 200);
  const token = extractCsrf(loginPage.html);
  assert.ok(token, 'no CSRF token on /admin/login');

  const signIn = await session.post('/admin/login', {
    _csrf: token,
    email: process.env.SUPER_ADMIN_EMAIL,
    password: process.env.SUPER_ADMIN_PASSWORD,
  });
  assert.equal(signIn.status, 302, 'admin login did not redirect');
  assert.match(String(signIn.location), /^\/admin/, `unexpected redirect: ${signIn.location}`);

  const dashboard = await session.get('/admin');
  assert.equal(dashboard.status, 200, 'the dashboard (/admin) is not reachable after sign-in');
  assert.match(dashboard.html, /Quick actions|Recent contact messages/i);
});

