'use strict';
/* Configuration + infrastructure checks. These run without starting the app, so
   a broken .env or a stopped Laragon service fails fast with a clear message. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { ROOT, MAILPIT, query, mailpitJson } = require('./helpers');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('package.json declares the scripts and dependencies the app needs', () => {
  assert.equal(pkg.scripts.start, 'node app.js');
  assert.ok(pkg.scripts.test, 'npm test script is missing');
  ['express', 'ejs', 'sequelize', 'mysql2', 'nodemailer', 'multer', 'sharp', 'helmet', 'csurf', 'express-rate-limit']
    .forEach((dep) => assert.ok(pkg.dependencies[dep], `missing dependency: ${dep}`));
  assert.ok(fs.existsSync(path.join(ROOT, pkg.main)), 'main file does not exist');
});

test('.env defines every required variable', () => {
  const required = [
    'PORT', 'NODE_ENV', 'APP_NAME', 'APP_URL', 'SESSION_SECRET',
    'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER',
    'SMTP_HOST', 'SMTP_PORT', 'MAIL_FROM_ADDRESS',
    'SUPER_ADMIN_EMAIL', 'SUPER_ADMIN_PASSWORD', 'UPLOAD_MAX_SIZE_MB',
  ];
  const missing = required.filter((key) => process.env[key] === undefined);
  assert.deepEqual(missing, [], `missing in .env: ${missing.join(', ')}`);
});

test('SMTP uses the names the code reads and a coherent secure/port pair', () => {
  assert.equal(process.env.SMTP_PASS, undefined, 'legacy SMTP_PASS is still present — remove it and use SMTP_PASSWORD');
  assert.notEqual(process.env.SMTP_PASSWORD, undefined, 'SMTP_PASSWORD is not defined');
  const port = Number(process.env.SMTP_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, `SMTP_PORT is not a valid port: ${process.env.SMTP_PORT}`);
  const secure = String(process.env.SMTP_SECURE).toLowerCase() === 'true';
  if (secure) assert.ok([465, 8465].includes(port), `SMTP_SECURE=true expects the implicit-TLS port 465 (got ${port})`);
  else assert.notEqual(port, 465, 'port 465 requires SMTP_SECURE=true');
  assert.match(String(process.env.SMTP_HOST), /\S/, 'SMTP_HOST is empty');
});

test('mail from-address and session secret are usable', () => {
  assert.match(String(process.env.MAIL_FROM_ADDRESS), /^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'MAIL_FROM_ADDRESS is not a valid e-mail');
  const secret = String(process.env.SESSION_SECRET || '');
  assert.ok(secret.length >= 32, 'SESSION_SECRET must be at least 32 characters');
  assert.ok(!/replace_with/i.test(secret), 'SESSION_SECRET is still the placeholder value');
  assert.ok(!/replace_with/i.test(String(process.env.SUPER_ADMIN_PASSWORD || '')), 'SUPER_ADMIN_PASSWORD is still the placeholder value');
});

test('APP_URL and NODE_ENV are valid for this machine', () => {
  assert.doesNotThrow(() => new URL(process.env.APP_URL), 'APP_URL is not a URL');
  assert.ok(['development', 'production', 'test'].includes(process.env.NODE_ENV), `unexpected NODE_ENV: ${process.env.NODE_ENV}`);
  if (['127.0.0.1', 'localhost'].includes(new URL(process.env.APP_URL).hostname)) {
    assert.notEqual(process.env.NODE_ENV, 'production', 'a localhost APP_URL with NODE_ENV=production breaks secure session cookies');
  }
  assert.ok(Number(process.env.UPLOAD_MAX_SIZE_MB) >= 1, 'UPLOAD_MAX_SIZE_MB must be a positive number');
  assert.ok(Number(process.env.COMMENT_RATE_LIMIT_MAX || 20) >= 1, 'COMMENT_RATE_LIMIT_MAX must be a positive number');
});

test('Laragon MySQL is reachable with the configured credentials', async () => {
  const rows = await query('SELECT 1 AS ok, DATABASE() AS db, VERSION() AS version');
  assert.equal(rows[0].ok, 1);
  assert.equal(rows[0].db, process.env.DB_NAME);
  assert.match(String(rows[0].version), /^\d+\.\d+/);
});

test('the schema is complete (migrations and the new scorecard comments table)', async () => {
  const tables = await query(
    'SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ?',
    [process.env.DB_NAME]
  );
  const names = tables.map((row) => row.name);
  ['users', 'administrators', 'site_settings', 'scorecard_publications', 'scorecard_pages',
    'scorecard_project_comments', 'contact_messages', 'email_templates', 'ai_configuration', 'leadership_officials',
    'constituencies', 'constituency_agents', 'election_results', 'election_incidents',
    'elections', 'election_result_submissions', 'political_parties']
    .forEach((table) => assert.ok(names.includes(table), `missing table: ${table}`));

  /* r26: per-election results and the registered-voters column on polling units. */
  const r26Columns = await query(
    'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME IN (?, ?)',
    [process.env.DB_NAME, 'election_id', 'registered_voters']
  );
  assert.ok(r26Columns.some((row) => row.t === 'election_results' && row.c === 'election_id'), 'election_results.election_id is missing');
  assert.ok(r26Columns.some((row) => row.t === 'constituencies' && row.c === 'registered_voters'), 'constituencies.registered_voters is missing');

  const columns = await query(
    'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = ?',
    [process.env.DB_NAME, 'show_on_teaser']
  );
  assert.equal(columns.length, 2, 'show_on_teaser must exist on publications and projects');
});

test('the leadership module ships view/create/edit/delete/publish permissions', async () => {
  const rows = await query('SELECT action FROM permissions WHERE module = ?', ['leadership']);
  const actions = rows.map((row) => row.action);
  ['create', 'delete', 'edit', 'publish', 'view']
    .forEach((action) => assert.ok(actions.includes(action), `missing permission: leadership.${action}`));

  const granted = await query(
    'SELECT p.action AS action FROM permissions p '
    + 'JOIN role_permissions rp ON rp.permission_id = p.id '
    + 'JOIN roles r ON r.id = rp.role_id '
    + 'WHERE p.module = ? AND r.slug = ?',
    ['leadership', 'super-admin']
  );
  assert.equal(granted.length, 5, 'the super administrator does not hold every leadership permission');

  const editors = await query(
    'SELECT p.action AS action FROM permissions p '
    + 'JOIN role_permissions rp ON rp.permission_id = p.id '
    + 'JOIN roles r ON r.id = rp.role_id '
    + 'WHERE p.module = ? AND r.slug = ?',
    ['leadership', 'content-editor']
  );
  assert.ok(editors.length >= 3, 'the content editor role cannot manage the leadership directory');
});

test('the election module ships its permissions and the Election Officer role', async () => {
  const rows = await query("SELECT action FROM permissions WHERE module = 'election'");
  const actions = rows.map((row) => row.action);
  ['view', 'constituencies', 'agents', 'upload', 'verify', 'publish', 'incidents', 'settings', 'parties']
    .forEach((action) => assert.ok(actions.includes(action), `missing permission: election.${action}`));

  const role = await query('SELECT id FROM roles WHERE slug = ?', ['election-officer']);
  assert.equal(role.length, 1, 'the Election Officer role is missing');
  const links = await query(
    'SELECT COUNT(*) AS total FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.module = ?',
    [role[0].id, 'election']
  );
  assert.ok(Number(links[0].total) >= 5, 'the Election Officer role holds no election permissions');

  const root = await query("SELECT COUNT(*) AS total FROM constituencies WHERE level = 'state'");
  assert.ok(Number(root[0].total) >= 1, 'the root state was not seeded');

  /* r26: the Electoral Agent role (upload only) and the seeded default election. */
  const agentRole = await query('SELECT id FROM roles WHERE slug = ?', ['electoral-agent']);
  assert.equal(agentRole.length, 1, 'the Electoral Agent role is missing');
  const agentPerms = await query(
    'SELECT p.key AS k FROM permissions p JOIN role_permissions rp ON rp.permission_id = p.id WHERE rp.role_id = ?',
    [agentRole[0].id]
  );
  const agentKeys = agentPerms.map((row) => row.k);
  assert.ok(agentKeys.includes('election.upload') && agentKeys.includes('election.view'), 'the agent cannot upload results');
  assert.ok(!agentKeys.includes('election.publish'), 'an agent must never be able to publish results');
  const seededElection = await query("SELECT id FROM elections WHERE name = 'General Election'");
  assert.equal(seededElection.length, 1, 'the default election was not seeded');
});

test('the super administrator was seeded from .env', async () => {
  const rows = await query('SELECT email, is_super_admin AS isSuper FROM administrators WHERE email = ?', [
    String(process.env.SUPER_ADMIN_EMAIL).toLowerCase(),
  ]);
  assert.equal(rows.length, 1, 'super administrator row not found — check SUPER_ADMIN_* in .env');
  assert.equal(Number(rows[0].isSuper), 1);
});

test('the deployment helper recovers from the cPanel pull conflict', () => {
  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'safe-pull.sh'), 'utf8');
  assert.match(script, /git fetch --prune origin/, 'no fetch');
  assert.match(script, /\.server\.bak/, 'conflicting files are not backed up');
  assert.match(script, /git pull --ff-only/, 'not a fast-forward pull');
  assert.match(script, /ls-files --others/, 'untracked collisions are not handled');
  assert.match(script, /npm install --omit=dev/, 'no dependency reminder');
  assert.match(script, /tmp\/restart\.txt/, 'no restart hook');
});

test('the deployment helper prevents and repairs the conflict automatically', () => {
  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'safe-pull.sh'), 'utf8');
  /* prevention: cPanel's own pull must stash instead of aborting */
  assert.match(script, /git config --local merge\.autoStash true/, 'merge.autoStash is not configured');
  assert.match(script, /git config --local rebase\.autoStash true/, 'rebase.autoStash is not configured');
  assert.match(script, /--configure/, 'no --configure mode');
  /* preflight + repair */
  assert.match(script, /--check/, 'no --check preflight mode');
  assert.match(script, /--repair/, 'no --repair mode');
  assert.match(script, /repair_tree/, 'no tree repair routine');
  assert.match(script, /<<<<<<< /, 'conflict markers are not detected');
  assert.match(script, /backup_tracked\(\)/, 'tracked files are not backed up before resetting');
  assert.match(script, /git checkout -- "\$f"/, 'tracked files are not restored from HEAD');
  assert.match(script, /verify_tree/, 'the result is not verified');
  assert.match(script, /git reset --hard "origin\/\$BRANCH"/, 'no last-resort reset');

  const cron = fs.readFileSync(path.join(ROOT, 'scripts', 'install-autopull.sh'), 'utf8');
  assert.match(cron, /crontab/, 'no crontab integration');
  assert.match(cron, /--remove/, 'no removal mode');
  assert.match(cron, /--print/, 'no dry-run mode');
});

test('line endings are normalised so deployments never see phantom edits', () => {
  const attributes = fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8');
  assert.match(attributes, /\* text=auto eol=lf/, 'LF is not enforced on checkout');
});

test('the local mail monitor (Mailpit) used by the e2e suite is reachable', async () => {
  const transport = nodemailer.createTransport({
    host: '127.0.0.1',
    port: 1025,
    secure: false,
    connectionTimeout: 5000,
  });
  await transport.verify();
  transport.close();
});

test('Mailpit HTTP API (8025) is reachable', async () => {
  const info = await mailpitJson('/api/v1/info');
  assert.ok(info.Version || info.version, 'Mailpit info payload looks wrong');
  const list = await mailpitJson('/api/v1/messages');
  assert.ok(Array.isArray(list.messages), 'Mailpit message list missing');
  assert.ok(MAILPIT.startsWith('http'), 'bad MAILPIT url');
});
