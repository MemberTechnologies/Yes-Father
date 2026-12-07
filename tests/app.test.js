'use strict';
/* End-to-end tests against a live app.js instance (Laragon MySQL + Mailpit). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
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

const PUBLIC_PAGES = ['/', '/about', '/manifesto', '/scorecard', '/media', '/live', '/leadership', '/contact', '/login', '/register'];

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
    assert.ok(html.includes('Member Technologies'), `${page} is missing the company name`);
    assert.ok(html.includes('https://membertechnologies.com.ng'), `${page} does not link the company`);
    assert.ok(html.includes('tel:+2348088198888'), `${page} is missing the tel: link`);
  }
});

test('the chat window no longer renders yf-msg__meta', async () => {
  const { html } = await new Session().get('/');
  assert.ok(html.includes('yf-msg__time'), 'timestamp element missing');
  assert.ok(html.includes('Africa/Lagos'), 'GMT+1 formatter missing');
  assert.ok(!html.includes('yf-msg__meta'), 'yf-msg__meta is still in the markup');
});

test('home hero places the credit directly below the hero content', async () => {
  const { html } = await new Session().get('/');
  const contentAt = html.indexOf('class="hero__content"');
  const creditAt = html.indexOf('hero-credit hero-credit--inline');
  const mediaAt = html.indexOf('class="hero__media"');
  assert.ok(contentAt > -1 && creditAt > -1 && mediaAt > -1, 'hero markup incomplete');
  assert.ok(contentAt < creditAt, 'the credit must come after .hero__content');
  assert.ok(creditAt < mediaAt, 'the credit must sit between the content and the media column');

  /* page heroes keep the pinned (non-inline) variant */
  const about = await new Session().get('/about');
  assert.ok(about.html.includes('class="hero-credit"'), 'page hero lost its credit');
  assert.ok(!about.html.includes('class="hero-credit hero-credit--inline"'), 'page hero wrongly uses the inline variant');
});

test('hero credit styling: bold, bordered panel, larger on desktop than mobile', async () => {
  const { html } = await new Session().get('/');
  const start = html.indexOf('.hero-credit{');
  const creditCss = html.slice(start, start + 2200);
  assert.match(creditCss, /border:2px solid var\(--red-500/, 'no red border');
  assert.match(creditCss, /background:rgba\(4,26,18,\.42\)/, 'no transparent panel');
  assert.match(creditCss, /font-weight:900/, 'the credit is not bold enough');
  assert.match(creditCss, /font-size:1\.3rem/, 'the phone number is not large on desktop');
  assert.match(html, /@media\(max-width:640px\)[\s\S]{0,400}?\.hero-credit\{[\s\S]{0,200}?font-size:\.76rem/, 'no smaller mobile size');
  assert.ok(html.includes('https://membertechnologies.com.ng'), 'company is not linked');
});

test('hero slide captions and the scorecard teaser are boxed and full size', async () => {
  const { html } = await new Session().get('/');
  assert.match(html, /\.hero-slide__caption\{[\s\S]{0,300}?background:rgba\(4,22,16,\.8\)/, 'caption has no background box');
  assert.match(html, /\.teaser-fold\{[\s\S]{0,220}?max-width:640px/, 'teaser is still capped small');
  assert.match(html, /\.teaser-fold__stack\{[\s\S]{0,160}?min-height:300px/, 'teaser stage has no minimum height');
  /* with nothing ticked the full-size empty panel is used, not the tiny book */
  assert.ok(html.includes('class="teaser-empty"'), 'the teaser fallback panel is missing');
  assert.ok(!html.includes('book-preview__page'), 'the tiny book preview is still built');
});

test('home hero: two meta items on one line, no Benue item, tight mobile spacing', async () => {
  const { html } = await new Session().get('/');
  const metaStart = html.indexOf('class="hero__meta"');
  const creditAt = html.indexOf('hero-credit hero-credit--inline');
  const metaBlock = html.slice(metaStart, creditAt);
  assert.ok(metaStart > -1 && creditAt > metaStart, 'hero meta/credit markup missing');
  assert.equal((metaBlock.match(/hero__meta-item/g) || []).length, 2, 'expected exactly two meta items');
  assert.ok(metaBlock.includes('2023–2027') && metaBlock.includes('2027–2031'), 'the two date labels are missing');
  assert.ok(!html.includes('Federal Republic of Nigeria'), 'the Benue State meta item is still rendered');

  /* dates can never wrap, and mobile spacing between lede → actions → meta is tight */
  assert.match(html, /\.hero__meta-item strong\{[^}]*white-space:nowrap/, 'date labels can still wrap');
  assert.match(html, /\.hero__meta\{[^}]*flex-wrap:nowrap/, 'meta row may wrap');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,500}?\.hero__lede\{margin:0 0 \.18rem/, 'mobile lede margin not tightened');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,800}?\.hero__actions\{margin:0 0 \.22rem/, 'mobile actions margin not tightened');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,900}?\.hero__meta\{margin:0;padding:\.2rem 0 0/, 'mobile meta spacing not tightened');

  /* the home credit is centred on every screen size */
  assert.match(html, /\.hero__content > \.hero-credit--inline\{[^}]*align-items:center[^}]*text-align:center/, 'credit is not centred');
});

test('home hero lede is broken into the requested lines with a distinct accent block', async () => {
  const { html } = await new Session().get('/');
  const start = html.indexOf('class="hero__lede"');
  assert.ok(start > -1, 'hero lede missing');
  const lede = html.slice(start, html.indexOf('</p>', start));
  ['Official campaign home', 'for the re-election of', 'His Excellency,', 'Reverend Father Dr',
    'Hyacinth Iormem Alia', 'Executive Governor of Benue State.']
    .forEach((line) => assert.ok(lede.includes(line), `missing lede line: ${line}`));
  assert.equal((lede.match(/<br>/g) || []).length, 5, 'expected exactly five line breaks');
  assert.match(lede, /<span class="hero__lede-accent">His Excellency,<br>Reverend Father Dr<\/span>/, 'the two accent lines are not grouped');
  assert.match(html, /\.hero__lede-accent\{[^}]*font-weight:900[^}]*color:var\(--blue-400/, 'the accent block has no unique style');
  /* the candidate's name lives in its own high-contrast container */
  assert.match(lede, /<span class="hero__lede-name">Hyacinth Iormem Alia<\/span>/, 'the name is not in its own container');
  assert.match(html, /\.hero__lede-name\{[^}]*background:linear-gradient\(135deg,var\(--red-500,#ba0606\),#ED1111\)/, 'the name container has no red panel');
  assert.match(html, /\.hero__lede-name\{[^}]*font-weight:900/, 'the name container is not the heaviest weight');
});

test('the hero copy is larger and bolder than the original', async () => {
  const { html } = await new Session().get('/');
  assert.match(html, /\.hero__brand\{[^}]*font-size:clamp\(2\.2rem,6\.2vw,3\.6rem\)/, 'the brand line was not enlarged');
  assert.match(html, /\.hero__title-sub\{[^}]*font-size:clamp\(1rem,2vw,1\.22rem\);font-weight:800/, 'the tagline was not enlarged/bolded');
  assert.match(html, /\.hero__lede\{[^}]*font-size:1\.2rem;font-weight:600/, 'the lede was not enlarged/bolded');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,400}?\.hero__lede\{[^}]*font-weight:600/, 'the mobile lede lost its weight');
});

test('the wordmark reads "Yes, Father" everywhere and the header subtitle is red and heavy', async () => {
  const session = new Session();
  for (const page of ['/', '/about', '/manifesto', '/login', '/register']) {
    const { html } = await session.get(page);
    /* Only the visible document matters here — the SEO <meta keywords> and the
       JSON-LD deliberately include the comma-less search phrase "Yes Father". */
    const bodyStart = html.indexOf('<body');
    const visible = bodyStart > -1 ? html.slice(bodyStart) : html;
    assert.ok(!visible.includes('Yes Father'), `${page} still shows the old wordmark`);
    assert.ok(visible.includes('Yes, Father'), `${page} is missing the new wordmark`);
  }
  const { html } = await session.get('/');
  assert.match(html, /\.site-nav__title-sub\{[^}]*color:#ED1111/, 'the header subtitle is not red');
  assert.match(html, /\.site-nav__title-sub\{[^}]*font-weight:900/, 'the header subtitle is not heavy');
  assert.ok(html.includes('Gov. H.I. Alia 2027–2031'), 'the header subtitle text is missing');
});

test('the hero media frame is taller and ratio-aware, and the picture always fills it', async () => {
  const { html } = await new Session().get('/');
  assert.match(html, /\.hero-slider\{--hero-ratio:3\/4/, 'the base frame ratio was not raised');
  assert.match(html, /\.hero-slider__stage\{position:relative;width:100%;background:#04231a;aspect-ratio:var\(--hero-ratio,3\/4\);\}/, 'stage does not use the ratio variable');
  assert.match(html, /\.hero-slider\{width:100%;max-width:440px;\}/, 'the desktop width cap was not increased');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,900}?\.hero-slider\{--hero-ratio:4\/3/, 'no taller mobile ratio');
  assert.match(html, /--hero-ratio,4\/3\);max-height:34svh/, 'the mobile frame height was not increased');
  assert.match(html, /var MIN_RATIO = 2 \/ 3/, 'no clamp for very tall media');
  assert.match(html, /stage\.style\.setProperty\('--hero-ratio'/, 'the stage ratio is never updated');
  /* The frame is never narrowed to the picture's own pixel width any more —
     that is what left an empty strip beside the image on some devices. */
  assert.ok(!/slider\.style\.maxWidth/.test(html), 'the container is still narrowed to the image width');
  assert.ok(!/layoutCap/.test(html), 'the layout-cap measurement still narrows the frame');
  assert.match(html, /\.hero-slide__media\{display:block;width:100%;height:100%;object-fit:cover;\}/, 'the media no longer covers the frame');
});

test('mobile hero action buttons are larger and bolder', async () => {
  const { html } = await new Session().get('/');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,900}?\.hero__actions \.btn\{font-size:\.74rem;padding:\.44rem \.3rem;font-weight:800/, 'mobile action sizing not applied');
});

test('the home pillars are the seeded manifesto sectors, with images and detail links', async () => {
  const rows = await query('SELECT slug FROM manifesto_sectors WHERE is_published = 1 ORDER BY sort_order ASC, id ASC');
  const slugs = rows.map((row) => row.slug);
  ['agriculture-food-security', 'education', 'healthcare', 'infrastructure', 'security', 'youth-jobs']
    .forEach((slug) => assert.ok(slugs.includes(slug), `seeded sector missing: ${slug}`));

  const { html } = await new Session().get('/');
  slugs.slice(0, 6).forEach((slug) => {
    assert.ok(html.includes(`href="/manifesto/${slug}"`), `home has no card linking to /manifesto/${slug}`);
  });
  assert.ok(html.includes('class="pillar__media'), 'pillar cards render without a media block');
  assert.ok(html.includes('pillar__media--fallback') || html.includes('pillar__media"><img'), 'no image/fallback visual');
});

test('the manifesto page has the sector tab aside and cards', async () => {
  const { status, html } = await new Session().get('/manifesto');
  assert.equal(status, 200);
  assert.ok(html.includes('class="manifesto-nav"'), 'sector tab aside is missing');
  assert.ok(html.includes('manifesto-nav__list'), 'sector tab list is missing');
  assert.match(html, /href="\/manifesto\/education"/, 'asides do not link to the sector pages');
  assert.ok(html.includes('class="sector-card"'), 'sector cards are missing');
  assert.ok(html.includes('id="sector-education"'), 'the legacy #sector-<slug> anchors disappeared');
});

test('a sector detail page shows the full content, tabs, pager and 404s correctly', async () => {
  const { status, html } = await new Session().get('/manifesto/education');
  assert.equal(status, 200);
  assert.match(html, /<h1[^>]*>Education<\/h1>/);
  assert.ok(html.includes('Commitments'), 'the full sector content is missing');
  assert.ok(html.includes('manifesto-nav__list'), 'the aside is missing on the detail page');
  assert.ok(html.includes('aria-current="page"'), 'the active sector tab is not marked');
  assert.ok(html.includes('sector-pager'), 'prev/next pager missing');

  const missing = await fetch(`${server.base}/manifesto/does-not-exist`);
  assert.equal(missing.status, 404, 'an unknown sector slug must answer 404');
});

test('a ticked project renders as a full-size teaser slide', async () => {
  const stamp = Date.now();
  const publication = await query(
    'INSERT INTO scorecard_publications (title, slug, description, is_published, show_on_teaser, sort_order, created_at, updated_at) VALUES (?,?,?,1,0,0,NOW(),NOW())',
    [`QA Teaser Publication ${stamp}`, `qa-teaser-publication-${stamp}`, 'Teaser fixture.']
  );
  const publicationId = publication.insertId;
  const project = await query(
    'INSERT INTO scorecard_pages (publication_id, page_number, title, caption, description_html, sector, project_location, project_date, media_type, media_path, thumbnail_path, is_published, show_on_teaser, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,1,NOW(),NOW())',
    [publicationId, 1, `QA Teaser Project ${stamp}`, 'Fixture caption for the teaser.', '<p>Details</p>', 'Health', 'Otukpo', '2025-08-01', 'image', '/uploads/scorecard/qa-teaser.jpg', '/uploads/scorecard/qa-teaser.jpg']
  );
  const projectId = project.insertId;

  try {
    const { html } = await new Session().get('/');
    assert.ok(html.includes('data-teaser-fold'), 'the flipping teaser was not rendered');
    assert.ok(html.includes(`QA Teaser Project ${stamp}`), 'the ticked project is missing from the teaser');
    assert.ok(!html.includes('class="teaser-empty"'), 'the empty panel was shown even though a project is ticked');
    assert.match(html, /teaser-fold__slide[\s\S]{0,400}?<img src="\/uploads\/scorecard\/qa-teaser\.jpg"/, 'the slide image is missing');
    assert.match(html, /teaser-fold__slide figcaption[\s\S]{0,300}?strong/, 'the slide caption is missing');
  } finally {
    await query('DELETE FROM scorecard_pages WHERE id = ?', [projectId]);
    await query('DELETE FROM scorecard_publications WHERE id = ?', [publicationId]);
  }
});

test('admin area is protected', async () => {
  const { status, location } = await new Session().get('/admin');
  assert.equal(status, 302);
  assert.match(String(location), /\/admin\/login$/);
});

test('the assistant streams its answer and always fails fast when a provider cannot reply', async () => {
  /* 1. The widget asks for and consumes a server-sent event stream. */
  const home = await new Session().get('/');
  assert.equal(home.status, 200);
  assert.ok(home.html.includes('text/event-stream'), 'the chat widget does not request a streaming answer');
  assert.ok(home.html.includes('getReader('), 'the chat widget cannot read the stream');
  assert.ok(home.html.includes('yf-caret'), 'the streaming caret is missing');

  /* 2. Validation happens before any provider call and returns quickly. */
  const startedEmpty = Date.now();
  const empty = await fetch(`${server.base}/api/ai/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({}),
  });
  assert.equal(empty.status, 400);
  assert.ok(Date.now() - startedEmpty < 2000, 'validation took too long');
  assert.match((await empty.json()).error, /message is required/i);

  /* 3. A disabled assistant answers immediately instead of hanging. */
  const before = await query('SELECT is_enabled FROM ai_configuration ORDER BY id ASC LIMIT 1');
  assert.equal(before.length, 1, 'the AI configuration row is missing');
  const original = Number(before[0].is_enabled);
  try {
    await query('UPDATE ai_configuration SET is_enabled = 0');
    const started = Date.now();
    const disabled = await fetch(`${server.base}/api/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ message: 'Are you there?' }),
    });
    const elapsed = Date.now() - started;
    assert.equal(disabled.status, 503);
    assert.ok(elapsed < 3000, `a disabled assistant took ${elapsed} ms to answer`);
    assert.match((await disabled.json()).error, /unavailable/i);
  } finally {
    await query('UPDATE ai_configuration SET is_enabled = ?', [original]);
  }

  /* 4. The latency design stays in place: a hard reply budget, streamed model
        responses and a parallel race between the providers. */
  const source = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.match(source, /AI_REPLY_BUDGET_MS/, 'the assistant has no reply budget');
  assert.match(source, /:streamGenerateContent\?alt=sse/, 'Gemini answers are not streamed');
  assert.match(source, /stream: Boolean\(onDelta\)/, 'Groq answers are not streamed');
  assert.match(source, /abortOtherLanes/, 'the providers are not raced in parallel');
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

  const manifestoAdmin = await session.get('/admin/manifesto');
  assert.equal(manifestoAdmin.status, 200, 'the manifesto manager is not reachable');
  assert.match(manifestoAdmin.html, /Manifesto sectors/);
  assert.ok(manifestoAdmin.html.includes('sector-item'), 'the sector editor rows are missing');
});

test('all transactional e-mail templates are seeded', async () => {
  const rows = await query('SELECT `key` FROM email_templates');
  const keys = rows.map((row) => row.key);
  ['verify_email', 'reset_password', 'contact_acknowledgement', 'contact_reply', 'admin_new_contact',
    'welcome_supporter', 'login_notice', 'failed_login_alert', 'event_published', 'password_changed']
    .forEach((key) => assert.ok(keys.includes(key), `missing e-mail template: ${key}`));
});

test('signup, sign-in, failed sign-in and a published event all send mail', async () => {
  await purgeMailpit();

  const stamp = Date.now();
  const email = `qa-user-${stamp}@yes-father.test`;
  const password = 'QaPassword!2026';

  /* 1. signup → verification + welcome e-mails */
  const visitor = new Session();
  const registerPage = await visitor.get('/register');
  const registerToken = extractCsrf(registerPage.html);
  assert.ok(registerToken, 'no CSRF token on /register');

  const registered = await visitor.post('/register', {
    _csrf: registerToken,
    firstName: 'QA',
    middleName: 'Test',
    surname: 'Supporter',
    email,
    phone: '08000000000',
    gender: 'male',
    password,
    confirmPassword: password,
  });
  assert.equal(registered.status, 302, `registration failed: ${registered.location}`);
  assert.equal(registered.location, '/login');

  const registeredRow = await query('SELECT full_name AS fullName, gender FROM users WHERE email = ?', [email]);
  assert.equal(registeredRow[0].fullName, 'QA Test Supporter', 'the split name fields were not combined');
  assert.equal(registeredRow[0].gender, 'male');

  const welcome = await waitForEmail(email, { subjectIncludes: 'Welcome' });
  assert.ok(welcome, 'signup welcome e-mail was not delivered');
  assert.equal(welcome.Subject, 'Welcome to the "Yes, Father" Movement, QA Test Supporter', 'unexpected welcome subject');
  assert.ok(await waitForEmail(email, { subjectIncludes: 'Verify' }), 'verification e-mail was not delivered');

  /* 2. wrong password → security alert */
  const loginPage = await visitor.get('/login');
  const loginToken = extractCsrf(loginPage.html);
  assert.ok(loginToken, 'no CSRF token on /login');

  const failed = await visitor.post('/login', { _csrf: loginToken, email, password: 'WrongPassword!1' });
  assert.equal(failed.status, 302);
  assert.ok(await waitForEmail(email, { subjectIncludes: 'Security alert' }), 'failed sign-in alert was not delivered');

  /* 3. correct password → sign-in notice */
  const signedIn = await visitor.post('/login', { _csrf: loginToken, email, password });
  assert.equal(signedIn.status, 302);
  assert.equal(signedIn.location, '/');
  assert.ok(await waitForEmail(email, { subjectIncludes: 'New sign-in' }), 'sign-in notice was not delivered');

  /* 4. admin publishes an event → announcement to every active supporter */
  const admin = new Session();
  const adminLoginPage = await admin.get('/admin/login');
  const adminSignIn = await admin.post('/admin/login', {
    _csrf: extractCsrf(adminLoginPage.html),
    email: process.env.SUPER_ADMIN_EMAIL,
    password: process.env.SUPER_ADMIN_PASSWORD,
  });
  assert.equal(adminSignIn.status, 302, 'admin sign-in failed before the event test');

  const eventsPage = await admin.get('/admin/events');
  const eventsToken = extractCsrf(eventsPage.html);
  assert.ok(eventsToken, 'no CSRF token on /admin/events');

  const eventTitle = `QA Event ${stamp}`;
  const created = await admin.post('/admin/events', {
    _csrf: eventsToken,
    title: eventTitle,
    description: 'Automated announcement test.',
    location: 'Makurdi',
    startsAt: '2027-03-05T10:00',
    isPublished: 'true',
  });
  assert.equal(created.status, 302, 'event creation did not redirect');

  const announcement = await waitForEmail(email, { subjectIncludes: 'New campaign event', timeoutMs: 30000 });
  assert.ok(announcement, 'the published-event announcement was not delivered to the supporter');
  assert.ok(String(announcement.Subject || '').includes(eventTitle), 'announcement does not name the event');

  /* 5. clean up everything the test created */
  await query('DELETE FROM contact_messages WHERE email = ?', [email]);
  await query('DELETE FROM campaign_events WHERE title = ?', [eventTitle]);
  await query('DELETE FROM users WHERE email = ?', [email]);
});

test('the header drops the Sign In button and turns "Join the Movement" into a dropdown', async () => {
  const session = new Session();
  for (const page of ['/', '/about', '/manifesto', '/leadership', '/contact', '/login']) {
    const { html } = await session.get(page);
    assert.ok(!/>Sign In</.test(html), `${page} still renders a Sign In button`);
    assert.ok(html.includes('id="navJoin"'), `${page} has no Join dropdown`);
    assert.match(html, /<summary class="btn btn--primary btn--sm nav-join__summary">/, `${page} dropdown summary is not the primary button`);
    assert.ok(html.includes('href="/login"'), `${page} dropdown is missing the sign-in option`);
    assert.ok(html.includes('href="/register"'), `${page} dropdown is missing the register option`);
    assert.ok(html.includes('href="/leadership"'), `${page} navigation is missing the Leadership link`);
  }
  const { html } = await session.get('/');
  assert.match(html, /\.nav-join__menu\{[^}]*position:absolute[^}]*right:0/, 'the dropdown panel is not anchored under the button');
  assert.match(html, /navJoin\.open=false/, 'the dropdown never closes on outside click');
  assert.match(html, /@media\(max-width:960px\)\{[\s\S]{0,2000}?\.nav-join__menu\{position:static/, 'the dropdown does not collapse inside the mobile menu');
});

test('the leadership page defaults to state officials and filters by level, area and search', async () => {
  const stamp = Date.now();
  const stateId = (await query(
    'INSERT INTO leadership_officials (full_name, designation, scope, zone, phone, email, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,NOW(),NOW())',
    [`QA State Official ${stamp}`, 'State Coordinator', 'state', 'Zone A', '08030000001', 'state@yes-father.test', 10]
  )).insertId;
  const wardId = (await query(
    'INSERT INTO leadership_officials (full_name, designation, scope, zone, lga, ward, polling_unit, phone, email, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,NOW(),NOW())',
    [`QA Ward Official ${stamp}`, 'Ward Agent', 'ward', 'Zone A', 'Gboko', 'Ward 4', 'PU 012', '08030000002', 'ward@yes-father.test', 20]
  )).insertId;

  try {
    const session = new Session();
    const defaultView = await session.get('/leadership');
    assert.equal(defaultView.status, 200);
    assert.ok(defaultView.html.includes(`QA State Official ${stamp}`), 'state officials are not shown by default');
    assert.ok(!defaultView.html.includes(`QA Ward Official ${stamp}`), 'ward officials must not appear in the default view');
    assert.ok(defaultView.html.includes('lead-card__designation'), 'cards have no designation badge');
    assert.ok(defaultView.html.includes('href="tel:08030000001"'), 'the contact number is not dialable');
    assert.ok(defaultView.html.includes('href="mailto:state@yes-father.test"'), 'the e-mail address is not a mailto link');
    assert.ok(defaultView.html.includes('lead-tab is-active'), 'no level tab is marked active');
    ['All zones', 'All LGAs', 'All wards', 'All polling units']
      .forEach((label) => assert.ok(defaultView.html.includes(label), `the ${label} filter is missing`));

    const wardView = await session.get('/leadership?scope=ward&lga=Gboko&ward=Ward%204');
    assert.ok(wardView.html.includes(`QA Ward Official ${stamp}`), 'the ward/LGA filters did not return the ward official');
    assert.ok(!wardView.html.includes(`QA State Official ${stamp}`), 'the state official leaked into the ward view');

    const search = await session.get(`/leadership?scope=ward&q=${encodeURIComponent('ward agent')}`);
    assert.ok(search.html.includes(`QA Ward Official ${stamp}`), 'free-text search did not match the designation');

    const empty = await session.get('/leadership?scope=state&q=zzz-no-such-official');
    assert.ok(empty.html.includes('No officials match this view'), 'the empty state is missing');
  } finally {
    await query('DELETE FROM leadership_officials WHERE id IN (?,?)', [stateId, wardId]);
  }
});

test('leadership officials follow the hierarchy position set in the admin', async () => {
  const stamp = Date.now();
  const lower = (await query(
    'INSERT INTO leadership_officials (full_name, designation, scope, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,1,NOW(),NOW())',
    [`QA Junior Official ${stamp}`, 'Deputy Director', 'state', 90]
  )).insertId;
  const higher = (await query(
    'INSERT INTO leadership_officials (full_name, designation, scope, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,1,NOW(),NOW())',
    [`QA Senior Official ${stamp}`, 'Director General', 'state', 1]
  )).insertId;
  const hidden = (await query(
    'INSERT INTO leadership_officials (full_name, designation, scope, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,0,NOW(),NOW())',
    [`QA Hidden Official ${stamp}`, 'Adviser', 'state', 0]
  )).insertId;

  try {
    const { html } = await new Session().get('/leadership');
    const senior = html.indexOf(`QA Senior Official ${stamp}`);
    const junior = html.indexOf(`QA Junior Official ${stamp}`);
    assert.ok(senior > -1 && junior > -1, 'the hierarchy fixtures are missing from the page');
    assert.ok(senior < junior, 'the lower hierarchy position was not rendered first');
    assert.ok(!html.includes(`QA Hidden Official ${stamp}`), 'unpublished officials are shown publicly');
  } finally {
    await query('DELETE FROM leadership_officials WHERE id IN (?,?,?)', [lower, higher, hidden]);
  }
});

test('scorecard, media and leadership filters collapse into one button on mobile', async () => {
  /* the scorecard toolbar only renders when at least one project exists */
  const stamp = Date.now();
  const publication = await query(
    'INSERT INTO scorecard_publications (title, slug, description, is_published, show_on_teaser, sort_order, created_at, updated_at) VALUES (?,?,?,1,0,0,NOW(),NOW())',
    [`QA Filter Publication ${stamp}`, `qa-filter-publication-${stamp}`, 'Filter fixture.']
  );
  const project = await query(
    'INSERT INTO scorecard_pages (publication_id, page_number, title, caption, description_html, sector, project_location, project_date, media_type, media_path, thumbnail_path, is_published, show_on_teaser, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,0,NOW(),NOW())',
    [publication.insertId, 1, `QA Filter Project ${stamp}`, 'Filter fixture caption.', '<p>Details</p>', 'Health', 'Otukpo', '2025-08-01', 'image', '/uploads/scorecard/qa-filter.jpg', '/uploads/scorecard/qa-filter.jpg']
  );

  try {
    const session = new Session();
    const pages = { '/scorecard': 'scFilters', '/media': 'mediaFilters', '/leadership': 'leadFilters' };
    for (const [page, panelId] of Object.entries(pages)) {
      const { status, html } = await session.get(page);
      assert.equal(status, 200, `${page} returned ${status}`);
      assert.ok(html.includes('data-filter-shell'), `${page} has no filter shell`);
      assert.ok(html.includes(`aria-controls="${panelId}"`), `${page} toggle does not control ${panelId}`);
      assert.ok(html.includes(`id="${panelId}" data-filter-sheet`), `${page} filter sheet is missing`);
      assert.ok(html.includes('data-filter-badge'), `${page} has no active-filter badge`);
      assert.ok(html.includes('data-filter-close'), `${page} has no way to close the sheet`);
      /* desktop must stay exactly as it was: the wrappers are layout-transparent */
      assert.match(html, /\.filter-shell,\.filter-sheet\{display:contents;\}/, `${page} desktop filter layout was changed`);
      assert.match(html, /@media\(max-width:760px\)\{[\s\S]{0,1200}?\.filter-sheet\.is-open\{display:flex/, `${page} has no mobile filter sheet`);
    }

    const media = await session.get('/media');
    assert.ok(media.html.includes('filter-inline-submit'), 'the media inline submit is not marked for mobile hiding');
    const leadership = await session.get('/leadership');
    assert.ok(leadership.html.includes('filter-inline-actions'), 'the leadership action row is not marked for mobile hiding');
    assert.ok(leadership.html.includes('Filter officials'), 'the leadership sheet title is missing');
    /* the level tabs live inside the leadership sheet (above the bar on desktop) */
    assert.match(leadership.html, /id="leadFilters" data-filter-sheet>[\s\S]{0,600}?class="lead-tabs"/, 'the level tabs are not inside the filter sheet');
    assert.ok(leadership.html.indexOf('class="lead-tabs"') > leadership.html.indexOf('id="leadFilters"'), 'the level tabs still sit outside the sheet');
    assert.match(leadership.html, /\.page-hero h1\{color:#fff/, 'the leadership heading is not white');
  } finally {
    await query('DELETE FROM scorecard_pages WHERE id = ?', [project.insertId]);
    await query('DELETE FROM scorecard_publications WHERE id = ?', [publication.insertId]);
  }
});

test('the collapsed biography TOC sits at the top-left of the about content', async () => {
  const stamp = Date.now();
  const row = await query(
    'INSERT INTO about_content (section_key, title, content_html, content_plain, sort_order, is_published, created_at, updated_at) VALUES (?,?,?,?,0,1,NOW(),NOW())',
    [`qa-toc-${stamp}`, `QA TOC Section ${stamp}`, '<p>Fixture.</p>', 'Fixture.']
  );
  try {
    const { status, html } = await new Session().get('/about');
    assert.equal(status, 200);
    /* collapsed = sticky pill under the header, in flow at the top-left of the content */
    assert.match(html, /\.about-layout\.is-toc-collapsed\{display:block/, 'the collapsed layout is not a block container');
    assert.match(html, /\.about-toc\.is-collapsed\{\s*position:sticky;top:92px/, 'the collapsed TOC is not sticky below the header');
    assert.ok(!/\.about-toc\.is-collapsed\{[^}]*position:fixed/.test(html), 'the collapsed TOC is still pinned to the viewport');
    assert.match(html, /@media\(max-width:900px\)\{[\s\S]{0,1600}?\.about-toc\.is-collapsed\{position:sticky;top:76px/, 'the mobile collapsed TOC is not sticky');
    /* biography paragraphs are justified */
    assert.match(html, /\.about-block__body p\{[^}]*text-align:justify/, 'biography paragraphs are not justified');
    const tocPos = html.indexOf('id="aboutToc"');
    const contentPos = html.indexOf('class="about-content"');
    assert.ok(tocPos > -1 && contentPos > -1, 'the biography layout did not render');
    assert.ok(tocPos < contentPos, 'the TOC no longer precedes the biography');
    assert.ok(html.includes(`QA TOC Section ${stamp}`), 'the fixture section is missing from the page');
  } finally {
    await query('DELETE FROM about_content WHERE id = ?', [row.insertId]);
  }
});

test('search suggestions: the JSON API only returns results from the requested page', async () => {
  const scoped = await fetch(`${server.base}/api/search/suggest?scope=manifesto&q=${encodeURIComponent('education')}`);
  assert.equal(scoped.status, 200, 'the suggestion endpoint is not reachable');
  const body = await scoped.json();
  assert.ok(Array.isArray(body.results), 'results must be an array');
  assert.ok(body.results.length > 0, 'no suggestion returned for the seeded Education sector');
  assert.ok(body.results.some((item) => item.url === '/manifesto/education'), 'the Education sector is missing from the suggestions');
  body.results.forEach((item) => {
    ['type', 'title', 'url'].forEach((key) => assert.ok(item[key], `a suggestion is missing ${key}`));
    assert.equal(item.type, 'Manifesto', 'a manifesto search returned another content type');
  });

  /* the same word on the media page must not surface manifesto sectors … */
  const mediaScope = await (await fetch(`${server.base}/api/search/suggest?scope=media&q=${encodeURIComponent('education')}`)).json();
  assert.deepEqual(mediaScope.results, [], 'media suggestions leaked manifesto content');
  /* … and a search with no page scope returns nothing at all */
  const noScope = await (await fetch(`${server.base}/api/search/suggest?q=${encodeURIComponent('education')}`)).json();
  assert.deepEqual(noScope.results, [], 'suggestions without a page scope must be empty');

  const short = await fetch(`${server.base}/api/search/suggest?scope=manifesto&q=a`);
  assert.equal(short.status, 200);
  assert.deepEqual((await short.json()).results, [], 'one-letter queries must not search');

  const none = await fetch(`${server.base}/api/search/suggest?scope=manifesto&q=zzzznotarealword`);
  assert.deepEqual((await none.json()).results, [], 'unmatched queries must return an empty list');
});

test('every public search box is wired to its own page-scoped dropdown', async () => {
  const session = new Session();
  for (const page of ['/media', '/leadership', '/scorecard']) {
    const { status, html } = await session.get(page);
    assert.equal(status, 200, `${page} returned ${status}`);
    assert.ok(html.includes("querySelectorAll('input[type=\"search\"]')"), `${page} does not bind the suggestion dropdown`);
    assert.ok(html.includes("'/api/search/suggest?scope='"), `${page} does not send the page scope to the suggestion API`);
    assert.ok(html.includes('.suggest__item'), `${page} has no suggestion styles`);
    assert.ok(html.includes('aria-autocomplete'), `${page} does not expose the combobox role`);
  }
  const media = await session.get('/media');
  assert.ok(media.html.includes('data-suggest-scope="media"'), 'the media search box has no page scope');
  const leadership = await session.get('/leadership');
  assert.ok(leadership.html.includes('data-suggest-scope="leadership"'), 'the leadership search box has no page scope');
  const scorecard = await session.get('/scorecard');
  assert.match(scorecard.html, /\.proj-modal__desc\{[^}]*text-align:justify/, 'project descriptions are not justified');
});

test('the e-mail templates use the branded header, footer, centred buttons and absolute links', async () => {
  const rows = await query('SELECT `key` AS templateKey, subject, html_body AS htmlBody FROM email_templates');
  assert.ok(rows.length >= 10, 'the transactional templates are missing');
  rows.forEach((row) => {
    assert.ok(String(row.htmlBody).includes('<!--yf-email-v2-->'), `${row.templateKey} is not on the branded layout`);
    assert.ok(String(row.htmlBody).includes('{{appUrl}}/favicon.png'), `${row.templateKey} has no header logo`);
    assert.ok(String(row.htmlBody).includes('Yes, Father Campaign Organisation'), `${row.templateKey} has no footer`);
    assert.ok(String(row.htmlBody).includes('{{campaignEmail}}'), `${row.templateKey} has no campaign mailbox`);
    assert.ok(!/href="\/(?!\/)/.test(String(row.htmlBody)), `${row.templateKey} contains a relative link`);
    assert.ok(!String(row.htmlBody).includes('no-reply@'), `${row.templateKey} still shows the sending address`);
    assert.match(String(row.htmlBody), /align="center"[^>]*bgcolor="/, `${row.templateKey} has no centred action button`);
  });

  const welcome = rows.find((row) => row.templateKey === 'welcome_supporter');
  assert.equal(welcome.subject, 'Welcome to the "Yes, Father" Movement, {{fullName}}', 'unexpected welcome subject');
  const verify = rows.find((row) => row.templateKey === 'verify_email');
  assert.ok(String(verify.htmlBody).includes('{{verifyUrl}}'), 'the verification button lost its deep link');
  const eventMail = rows.find((row) => row.templateKey === 'event_published');
  assert.ok(String(eventMail.htmlBody).includes('{{eventUrl}}'), 'the event mail lost its deep link');
});

test('the register form collects first, middle and surname with only two gender options', async () => {
  const { status, html } = await new Session().get('/register');
  assert.equal(status, 200);
  ['firstName', 'middleName', 'surname'].forEach((name) => {
    assert.ok(html.includes(`name="${name}"`), `the ${name} field is missing`);
  });
  assert.ok(!html.includes('name="fullName"'), 'the single full-name field is still rendered');
  const genderBlock = html.slice(html.indexOf('name="gender"'), html.indexOf('</select>', html.indexOf('name="gender"')));
  assert.ok(genderBlock.includes('value="male"') && genderBlock.includes('value="female"'), 'Male/Female are missing');
  assert.ok(!genderBlock.includes('value="other"'), 'the "other" gender option is still offered');
});

test('every destructive admin form asks for confirmation before deleting', () => {
  const dir = path.join(ROOT, 'views', 'admin');
  const offenders = [];
  fs.readdirSync(dir).filter((file) => file.endsWith('.ejs')).forEach((file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    (html.match(/<form[^>]*action="[^"]*\/delete[^"]*"[^>]*>/g) || []).forEach((tag) => {
      if (!/confirm\(/.test(tag)) offenders.push(`${file}: ${tag.replace(/\s+/g, ' ').slice(0, 100)}`);
    });
  });
  assert.deepEqual(offenders, [], `delete forms without a confirmation prompt:\n${offenders.join('\n')}`);

  const footer = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'admin-footer.ejs'), 'utf8');
  assert.ok(footer.includes('action$="/delete"'), 'the shared delete-confirmation safety net is missing');
});

test('only permitted admins can add, edit, publish and delete leadership officials', async () => {
  /* anonymous visitors cannot even reach the manager */
  const anonGet = await new Session().get('/admin/leadership');
  assert.equal(anonGet.status, 302, 'the leadership manager is reachable without signing in');
  assert.match(String(anonGet.location), /\/admin\/login$/);
  const anonPost = await new Session().post('/admin/leadership', { fullName: 'Anonymous', designation: 'Intruder' });
  assert.ok([302, 403].includes(anonPost.status), `an anonymous create answered ${anonPost.status}`);
  assert.equal((await query('SELECT id FROM leadership_officials WHERE full_name = ?', ['Anonymous'])).length, 0, 'an anonymous create reached the database');

  const session = new Session();
  const loginPage = await session.get('/admin/login');
  const signIn = await session.post('/admin/login', {
    _csrf: extractCsrf(loginPage.html),
    email: process.env.SUPER_ADMIN_EMAIL,
    password: process.env.SUPER_ADMIN_PASSWORD,
  });
  assert.equal(signIn.status, 302, 'the administrator could not sign in');

  const manager = await session.get('/admin/leadership');
  assert.equal(manager.status, 200, 'the leadership manager does not render');
  assert.ok(manager.html.includes('Add a leadership official'), 'the create form is missing');
  assert.ok(manager.html.includes('Hierarchy position'), 'the hierarchy field is missing');
  assert.ok(manager.html.includes('/leadership'), 'the manager does not link to the public page');

  const stamp = Date.now();
  const created = await session.post('/admin/leadership', {
    _csrf: extractCsrf(manager.html),
    fullName: `QA Managed Official ${stamp}`,
    designation: 'LGA Coordinator',
    scope: 'lga',
    zone: 'Zone B',
    lga: 'Otukpo',
    ward: 'Ward 2',
    pollingUnit: 'PU 7',
    phone: '08039998888',
    email: 'managed@yes-father.test',
    sortOrder: '12',
    isPublished: 'true',
  });
  assert.equal(created.status, 302, 'creating an official did not redirect');

  const stored = await query('SELECT * FROM leadership_officials WHERE full_name = ?', [`QA Managed Official ${stamp}`]);
  assert.equal(stored.length, 1, 'the official was not stored');
  const id = stored[0].id;
  assert.equal(stored[0].scope, 'lga');
  assert.equal(stored[0].is_published, 1);

  try {
    const publicPage = await new Session().get('/leadership?scope=lga&lga=Otukpo');
    assert.ok(publicPage.html.includes(`QA Managed Official ${stamp}`), 'the new official is not on the public page');
    assert.ok(publicPage.html.includes('href="mailto:managed@yes-father.test"'), 'the official e-mail is missing publicly');

    const refreshed = await session.get('/admin/leadership');
    const edited = await session.post(`/admin/leadership/${id}`, {
      _csrf: extractCsrf(refreshed.html),
      fullName: `QA Managed Official ${stamp} II`,
      designation: 'Zonal Coordinator',
      scope: 'zonal',
      zone: 'Zone B',
      lga: 'Otukpo',
      ward: '',
      pollingUnit: '',
      phone: '08039998888',
      email: 'managed@yes-father.test',
      sortOrder: '3',
      isPublished: 'true',
    });
    assert.equal(edited.status, 302, 'editing an official did not redirect');
    const afterEdit = await query('SELECT full_name, scope, designation, sort_order FROM leadership_officials WHERE id = ?', [id]);
    assert.equal(afterEdit[0].full_name, `QA Managed Official ${stamp} II`, 'the name edit was not saved');
    assert.equal(afterEdit[0].scope, 'zonal', 'the level edit was not saved');
    assert.equal(afterEdit[0].sort_order, 3, 'the hierarchy position was not saved');

    const toggle = await session.post(`/admin/leadership/${id}/toggle-publish`, { _csrf: extractCsrf(refreshed.html) });
    assert.equal(toggle.status, 302, 'the publish toggle did not redirect');
    const hidden = await query('SELECT is_published FROM leadership_officials WHERE id = ?', [id]);
    assert.equal(hidden[0].is_published, 0, 'the publish toggle did not hide the official');
    const publicAfterHide = await new Session().get('/leadership?scope=zonal');
    assert.ok(!publicAfterHide.html.includes(`QA Managed Official ${stamp} II`), 'a hidden official is still public');

    const removed = await session.post(`/admin/leadership/${id}/delete`, { _csrf: extractCsrf(refreshed.html) });
    assert.equal(removed.status, 302, 'deleting an official did not redirect');
    const gone = await query('SELECT id FROM leadership_officials WHERE id = ?', [id]);
    assert.equal(gone.length, 0, 'the official was not deleted');
  } finally {
    await query('DELETE FROM leadership_officials WHERE id = ?', [id]);
  }
});

test('election: constituency tree, agent upload, publishing and the public results tabs', async () => {
  const stamp = Date.now();
  const tag = `QA${stamp}`;
  const ids = {};
  const admin = new Session();
  try {
    /* ---------------------------------------------------------------- admin */
    const loginPage = await admin.get('/admin/login');
    const signIn = await admin.post('/admin/login', {
      _csrf: extractCsrf(loginPage.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });
    assert.equal(signIn.status, 302, 'the administrator could not sign in');

    const states = await query("SELECT id FROM constituencies WHERE level = 'state' ORDER BY id ASC LIMIT 1");
    assert.ok(states.length, 'the root state must be seeded');
    ids.state = states[0].id;

    /* --------------------------------------------- create the whole chain */
    const manager = await admin.get('/admin/election/constituencies?level=zone');
    assert.equal(manager.status, 200, 'the constituency settings page does not render');
    const token = extractCsrf(manager.html);

    const createNode = async (level, parentId, name) => {
      const res = await admin.post('/admin/election/constituencies', {
        _csrf: token, level, parentId: parentId || '', name, code: '', sortOrder: '0',
      });
      assert.equal(res.status, 302, `creating a ${level} failed`);
      const rows = await query('SELECT id FROM constituencies WHERE level = ? AND name = ?', [level, name]);
      assert.equal(rows.length, 1, `the ${level} was not stored`);
      return rows[0].id;
    };

    ids.zone = await createNode('zone', ids.state, `QA Zone ${tag}`);
    ids.federal = await createNode('federal', ids.zone, `QA Federal ${tag}`);
    ids.lga = await createNode('lga', ids.zone, `QA LGA ${tag}`);
    ids.stateConstituency = await createNode('state_constituency', ids.lga, `QA State Constituency ${tag}`);
    ids.ward = await createNode('ward', ids.stateConstituency, `QA Ward ${tag}`);
    ids.pollingUnit = await createNode('polling_unit', ids.ward, `QA Polling Unit ${tag}`);

    /* the dependent-dropdown API only offers the children of the selected parent */
    const zones = await (await fetch(`${server.base}/api/election/children?parentId=${ids.state}`)).json();
    assert.ok(zones.items.some((item) => item.id === ids.zone), 'the zone is missing from the state children');
    const lgas = await (await fetch(`${server.base}/api/election/children?parentId=${ids.zone}`)).json();
    assert.ok(lgas.items.some((item) => item.id === ids.lga && item.level === 'lga'), 'the LGA is missing from the zone children');
    assert.ok(!lgas.items.some((item) => item.id === ids.federal && item.level === 'lga'), 'federal constituencies must not be offered as LGAs');

    /* ------------------------------------------------------ upload a result */
    const uploadForm = await admin.get('/admin/election/upload');
    assert.equal(uploadForm.status, 200, 'the upload page does not render');
    const upload = await admin.post('/admin/election/upload', {
      _csrf: extractCsrf(uploadForm.html),
      state: ids.state, zone: ids.zone, federal: ids.federal, lga: ids.lga,
      state_constituency: ids.stateConstituency, ward: ids.ward, polling_unit: ids.pollingUnit,
      registeredVoters: '120', accreditedVoters: '70', validVotes: '66', rejectedVotes: '2', totalVotesCast: '68',
      party_APC: '45', party_PDP: '18', party_LP: '3',
      comment: 'QA fixture result',
    });
    assert.equal(upload.status, 302, `the upload answered ${upload.status}`);

    const stored = await query('SELECT * FROM election_results WHERE polling_unit_id = ?', [ids.pollingUnit]);
    assert.equal(stored.length, 1, 'the result was not stored');
    ids.result = stored[0].id;
    assert.equal(stored[0].status, 'submitted', 'a new result must await verification');
    assert.equal(Number(stored[0].is_published), 0, 'a new result must not be public');
    assert.equal(stored[0].zone_id, ids.zone, 'the zone was not denormalised onto the result');
    assert.equal(stored[0].lga_id, ids.lga, 'the LGA was not denormalised onto the result');
    assert.equal(stored[0].ward_id, ids.ward, 'the ward was not denormalised onto the result');

    /* unpublished results stay invisible to the public */
    const beforePublish = await new Session().get(`/live?tab=results&polling_unit=${ids.pollingUnit}`);
    assert.ok(!beforePublish.html.includes(`QA Polling Unit ${tag}`), 'an unpublished result leaked to the public page');

    /* ---------------------------------------------------------- publish it */
    const resultsPage = await admin.get('/admin/election/results');
    assert.equal(resultsPage.status, 200, 'the results manager does not render');
    assert.ok(resultsPage.html.includes(`QA Polling Unit ${tag}`), 'the uploaded result is missing from the admin list');
    const publish = await admin.post(`/admin/election/results/${ids.result}/status`, {
      _csrf: extractCsrf(resultsPage.html), action: 'publish',
    });
    assert.equal(publish.status, 302, 'publishing failed');
    const publishedRow = await query('SELECT status, is_published FROM election_results WHERE id = ?', [ids.result]);
    assert.equal(publishedRow[0].status, 'published');
    assert.equal(Number(publishedRow[0].is_published), 1);

    /* ------------------------------------------------ public live results */
    const livePage = await new Session().get(`/live?tab=results&polling_unit=${ids.pollingUnit}`);
    assert.equal(livePage.status, 200);
    assert.ok(livePage.html.includes('live-tabs'), 'the Live Stream / Live Results / Past Results tabs are missing');
    assert.ok(livePage.html.includes(`QA Polling Unit ${tag}`), 'the published result is missing from the public page');
    assert.ok(livePage.html.includes('APC'), 'the leading party is not shown');
    assert.ok(livePage.html.includes('conic-gradient'), 'the party pie chart is missing');

    const feed = await (await fetch(`${server.base}/api/live/results?tab=results&polling_unit=${ids.pollingUnit}`)).json();
    assert.equal(feed.reported, 1, 'the JSON feed does not report the unit');
    assert.equal(feed.leader.party, 'APC', 'the JSON feed does not report the leading party');
    assert.equal(feed.totals.registered, 120);
    assert.equal(feed.totals.valid, 66);

    /* --------------------------------------------- move it to Past Results */
    const toPast = await admin.post(`/admin/election/results/${ids.result}/status`, {
      _csrf: extractCsrf(resultsPage.html), action: 'final',
    });
    assert.equal(toPast.status, 302);
    const liveAfter = await new Session().get(`/live?tab=results&polling_unit=${ids.pollingUnit}`);
    assert.ok(!liveAfter.html.includes(`QA Polling Unit ${tag}`), 'a finalised result still shows on Live Results');
    const pastPage = await new Session().get(`/live?tab=past&polling_unit=${ids.pollingUnit}`);
    assert.ok(pastPage.html.includes(`QA Polling Unit ${tag}`), 'the finalised result is missing from Past Results');

    /* ------------------------------------------------- file an incident */
    const incidentForm = await admin.get('/admin/election/incidents/new');
    const incident = await admin.post('/admin/election/incidents', {
      _csrf: extractCsrf(incidentForm.html),
      state: ids.state, zone: ids.zone, lga: ids.lga, state_constituency: ids.stateConstituency,
      ward: ids.ward, polling_unit: ids.pollingUnit,
      category: 'ballot_snatching', severity: 'high',
      title: `QA incident ${tag}`, description: 'QA fixture incident for the situation room.',
    });
    assert.equal(incident.status, 302, `filing the incident answered ${incident.status}`);
    const incidents = await query('SELECT * FROM election_incidents WHERE title = ?', [`QA incident ${tag}`]);
    assert.equal(incidents.length, 1, 'the incident was not stored');
    ids.incident = incidents[0].id;
    assert.equal(incidents[0].status, 'open');
    assert.equal(incidents[0].severity, 'high');

    const room = await admin.get('/admin/election/incidents');
    assert.ok(room.html.includes(`QA incident ${tag}`), 'the incident is missing from the situation room');
    const ack = await admin.post(`/admin/election/incidents/${ids.incident}/status`, {
      _csrf: extractCsrf(room.html), action: 'acknowledge',
    });
    assert.equal(ack.status, 302);
    const acked = await query('SELECT status FROM election_incidents WHERE id = ?', [ids.incident]);
    assert.equal(acked[0].status, 'acknowledged');

    /* --------------------------------------------------- dashboard summary */
    const summary = await (await fetch(`${server.base}/admin/api/election/summary`, {
      headers: { cookie: admin.cookieHeader() },
    })).json();
    assert.ok(summary.puCount >= 1, 'the summary does not count polling units');
    assert.ok(summary.resultsTotal >= 1, 'the summary does not count results');
    assert.ok(summary.incidents.total >= 1, 'the summary does not count incidents');
  } finally {
    if (ids.incident) await query('DELETE FROM election_incidents WHERE id = ?', [ids.incident]);
    if (ids.result) await query('DELETE FROM election_results WHERE id = ?', [ids.result]);
    await query('DELETE FROM election_results WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituency_agents WHERE constituency_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    for (const level of ['polling_unit', 'ward', 'state_constituency', 'lga', 'federal', 'zone']) {
      await query('DELETE FROM constituencies WHERE level = ? AND name LIKE ?', [level, `%${tag}%`]);
    }
  }
});

test('election: an agent may only upload results inside their assigned jurisdiction', async () => {
  const stamp = Date.now();
  const tag = `AG${stamp}`;
  const ids = {};
  let agentEmail = null;
  try {
    const insertNode = async (level, parentId, name) => (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      [level, parentId, name]
    )).insertId;

    ids.state = (await query("SELECT id FROM constituencies WHERE level = 'state' ORDER BY id ASC LIMIT 1"))[0].id;
    ids.zone = await insertNode('zone', ids.state, `QA Agent Zone ${tag}`);
    ids.lga = await insertNode('lga', ids.zone, `QA Agent LGA ${tag}`);
    ids.stateConstituency = await insertNode('state_constituency', ids.lga, `QA Agent Constituency ${tag}`);
    ids.wardA = await insertNode('ward', ids.stateConstituency, `QA Agent Ward A ${tag}`);
    ids.wardB = await insertNode('ward', ids.stateConstituency, `QA Agent Ward B ${tag}`);
    ids.puA = await insertNode('polling_unit', ids.wardA, `QA Agent PU A ${tag}`);
    ids.puB = await insertNode('polling_unit', ids.wardB, `QA Agent PU B ${tag}`);

    /* the super admin creates the agent account (no role: only election.upload) */
    const owner = new Session();
    const ownerLogin = await owner.get('/admin/login');
    await owner.post('/admin/login', {
      _csrf: extractCsrf(ownerLogin.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });
    const adminsPage = await owner.get('/admin/administrators');
    agentEmail = `qa-agent-${stamp}@yes-father.test`;
    const created = await owner.post('/admin/administrators', {
      _csrf: extractCsrf(adminsPage.html),
      fullName: `QA Agent ${tag}`,
      email: agentEmail,
      password: 'QaAgent!2026',
      roleIds: '',
    });
    assert.equal(created.status, 302, 'the agent account could not be created');
    const agentRow = await query('SELECT id FROM administrators WHERE email = ?', [agentEmail]);
    assert.equal(agentRow.length, 1, 'the agent account is missing');
    ids.agent = agentRow[0].id;

    /* direct permissions + jurisdiction assignment */
    const perms = await query("SELECT id, `key` FROM permissions WHERE `key` IN ('election.view','election.upload')");
    for (const perm of perms) {
      await query('INSERT INTO administrator_permissions (administrator_id, permission_id, created_at, updated_at) VALUES (?,?,NOW(),NOW())', [ids.agent, perm.id]);
    }
    await query('INSERT INTO constituency_agents (constituency_id, administrator_id, created_at, updated_at) VALUES (?,?,NOW(),NOW())', [ids.wardA, ids.agent]);

    /* sign in as the agent */
    const agent = new Session();
    const agentLogin = await agent.get('/admin/login');
    const agentSignIn = await agent.post('/admin/login', {
      _csrf: extractCsrf(agentLogin.html), email: agentEmail, password: 'QaAgent!2026',
    });
    assert.equal(agentSignIn.status, 302, 'the agent could not sign in');

    const uploadPage = await agent.get('/admin/election/upload');
    assert.equal(uploadPage.status, 200, 'the agent cannot open the upload page');
    assert.ok(uploadPage.html.includes('assigned jurisdiction'), 'the agent is not told about the jurisdiction scope');

    /* inside the ward → accepted */
    const inside = await agent.post('/admin/election/upload', {
      _csrf: extractCsrf(uploadPage.html),
      state: ids.state, zone: ids.zone, lga: ids.lga, state_constituency: ids.stateConstituency,
      ward: ids.wardA, polling_unit: ids.puA,
      registeredVoters: '50', accreditedVoters: '30', validVotes: '28', rejectedVotes: '1', totalVotesCast: '29',
      party_APC: '20', party_PDP: '8', comment: 'agent upload',
    });
    assert.equal(inside.status, 302, 'the agent upload did not redirect');
    const insideRows = await query('SELECT id FROM election_results WHERE polling_unit_id = ?', [ids.puA]);
    assert.equal(insideRows.length, 1, 'the agent could not upload inside their ward');
    assert.equal(Number((await query('SELECT is_published FROM election_results WHERE id = ?', [insideRows[0].id]))[0].is_published), 0, 'an agent upload must not auto-publish');

    /* outside the ward → refused */
    const outside = await agent.post('/admin/election/upload', {
      _csrf: extractCsrf(uploadPage.html),
      state: ids.state, zone: ids.zone, lga: ids.lga, state_constituency: ids.stateConstituency,
      ward: ids.wardB, polling_unit: ids.puB,
      registeredVoters: '50', accreditedVoters: '30', validVotes: '28', rejectedVotes: '1', totalVotesCast: '29',
      party_APC: '20', party_PDP: '8', comment: 'should be refused',
    });
    assert.equal(outside.status, 302);
    const outsideRows = await query('SELECT id FROM election_results WHERE polling_unit_id = ?', [ids.puB]);
    assert.equal(outsideRows.length, 0, 'the agent uploaded outside their jurisdiction');
  } finally {
    await query('DELETE FROM election_results WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM election_incidents WHERE constituency_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    if (ids.agent) {
      await query('DELETE FROM constituency_agents WHERE administrator_id = ?', [ids.agent]);
      await query('DELETE FROM administrator_permissions WHERE administrator_id = ?', [ids.agent]);
      await query('DELETE FROM administrators WHERE id = ?', [ids.agent]);
    }
    for (const level of ['polling_unit', 'ward', 'state_constituency', 'lga', 'zone']) {
      await query('DELETE FROM constituencies WHERE level = ? AND name LIKE ?', [level, `%${tag}%`]);
    }
  }
});

test('the admin sidebar highlights exactly one link per page, including the Election group', async () => {
  const admin = new Session();
  const login = await admin.get('/admin/login');
  await admin.post('/admin/login', {
    _csrf: extractCsrf(login.html),
    email: process.env.SUPER_ADMIN_EMAIL,
    password: process.env.SUPER_ADMIN_PASSWORD,
  });

  const pages = {
    '/admin': '/admin',
    '/admin/election': '/admin/election',
    '/admin/election/results': '/admin/election/results',
    '/admin/election/results/compare': '/admin/election/results/compare',
    '/admin/election/settings': '/admin/election/settings',
    '/admin/election/parties': '/admin/election/parties',
    '/admin/election/upload': '/admin/election/upload',
    '/admin/election/agents': '/admin/election/agents',
    /* Incident Reports is a sub-tab of the Situation Room, so the group keeps
       the highlight and the sub-link marks the current page. */
    '/admin/election/incidents': '/admin/election',
    '/admin/election/incidents/new': '/admin/election',
    '/admin/election/constituencies': '/admin/election/constituencies',
    '/admin/manifesto': '/admin/manifesto',
  };
  for (const [page, expectedHref] of Object.entries(pages)) {
    const { status, html } = await admin.get(page);
    assert.equal(status, 200, `${page} returned ${status}`);
    const active = [...html.matchAll(/<a href="([^"]+)" class="admin-sidebar__link is-active"/g)].map((match) => match[1]);
    assert.equal(active.length, 1, `${page} highlights ${active.length} sidebar links: ${active.join(', ')}`);
    assert.equal(active[0], expectedHref, `${page} highlights ${active[0]} instead of ${expectedHref}`);
    /* Exactly one current item *inside the sidebar* (in-page sub-tab bars mark
       their own current tab separately). */
    const aside = html.slice(html.indexOf('<aside class="admin-sidebar"'), html.indexOf('</aside>'));
    assert.equal((aside.match(/aria-current="page"/g) || []).length, 1, `${page} does not mark exactly one sidebar item`);
  }

  /* The Election group starts with the Situation Room and nests its two tabs. */
  const electionPage = await admin.get('/admin/election');
  const groupStart = electionPage.html.indexOf('Situation Room');
  assert.ok(groupStart > 0, 'the Situation Room tab is missing from the sidebar');
  const firstElectionLink = electionPage.html.indexOf('Election Settings');
  assert.ok(groupStart < firstElectionLink, 'Situation Room must be the first tab of the Election group');
  assert.ok(electionPage.html.includes('admin-sidebar__sublink'), 'the Situation Room sub-tabs are missing');
  assert.ok(electionPage.html.includes('Incident Reports'), 'Incident Reports is missing from the Situation Room');
  assert.ok(electionPage.html.includes('Political Parties'), 'the Political Parties tab is missing');
  /* The incident page carries the in-page sub-tab bar too. */
  const incidentsPage = await admin.get('/admin/election/incidents');
  assert.ok(incidentsPage.html.includes('el-subtab'), 'the Situation Room sub-tab bar is missing on Incident Reports');
  assert.ok(incidentsPage.html.includes('Incident Reports'), 'the page is not renamed to Incident Reports');
});

test('the account page avatar uploads and removes a profile photo by clicking it', async () => {
  const stamp = Date.now();
  const email = `qa-avatar-${stamp}@yes-father.test`;
  const password = 'QaAvatar!2026';
  try {
    const session = new Session();
    const registerPage = await session.get('/register');
    const registered = await session.post('/register', {
      _csrf: extractCsrf(registerPage.html),
      firstName: 'Avatar', middleName: '', surname: 'Tester',
      email, password, confirmPassword: password, gender: 'female',
    });
    assert.equal(registered.status, 302, `registration failed: ${registered.location}`);

    const loginPage = await session.get('/login');
    const signedIn = await session.post('/login', { _csrf: extractCsrf(loginPage.html), email, password });
    assert.equal(signedIn.status, 302, 'the supporter could not sign in');

    const accountPage = await session.get('/account');
    assert.equal(accountPage.status, 200);
    assert.ok(accountPage.html.includes('id="avatarForm"'), 'the avatar upload form is missing');
    assert.ok(accountPage.html.includes('account-avatar__badge'), 'the avatar has no camera badge');
    assert.ok(accountPage.html.includes('Click the photo to upload it'), 'the avatar hint is missing');

    const avatarsDir = path.join(ROOT, 'public', 'uploads', 'avatars');
    const before = new Set(fs.readdirSync(avatarsDir));

    /* A heavy camera-sized JPEG (1600×1200) — the server must store a small WebP. */
    const sourceJpeg = await sharp({
      create: { width: 1600, height: 1200, channels: 3, background: { r: 18, g: 110, b: 60 } },
    }).jpeg({ quality: 96 }).toBuffer();
    const form = new FormData();
    form.append('_csrf', extractCsrf(accountPage.html));
    form.append('avatar', new Blob([sourceJpeg], { type: 'image/jpeg' }), 'portrait.jpg');
    const upload = await fetch(`${server.base}/account/avatar`, {
      method: 'POST', body: form, headers: { cookie: session.cookieHeader() }, redirect: 'manual',
    });
    assert.equal(upload.status, 302, `the avatar upload answered ${upload.status}`);

    const stored = await query('SELECT avatar_path AS avatarPath FROM users WHERE email = ?', [email]);
    assert.ok(stored[0].avatarPath && stored[0].avatarPath.startsWith('/uploads/avatars/'), 'the avatar path was not stored');
    assert.ok(stored[0].avatarPath.endsWith('.webp'), 'the stored profile picture is not a compressed WebP');

    const added = fs.readdirSync(avatarsDir).filter((name) => !before.has(name));
    assert.equal(added.length, 1, `exactly one optimised file should be written, got: ${added.join(', ')}`);
    assert.ok(added[0].endsWith('.webp'), 'the file written to disk is not a WebP');

    const absolute = path.join(ROOT, 'public', stored[0].avatarPath.replace(/^\//, ''));
    assert.ok(fs.existsSync(absolute), 'the compressed avatar file is missing on disk');
    const info = fs.statSync(absolute);
    assert.ok(info.size < sourceJpeg.length / 4, `the picture was not compressed (${info.size} B vs ${sourceJpeg.length} B)`);
    assert.ok(info.size < 120 * 1024, `the compressed avatar is unexpectedly large (${info.size} B)`);
    const meta = await sharp(fs.readFileSync(absolute)).metadata();
    assert.equal(meta.format, 'webp', 'the avatar is not WebP');
    assert.equal(meta.width, 512, 'the avatar was not resized to 512 px');
    assert.equal(meta.height, 512, 'the avatar is not square');

    const withPhoto = await session.get('/account');
    assert.ok(withPhoto.html.includes(stored[0].avatarPath), 'the avatar is not rendered on the account page');
    assert.ok(withPhoto.html.includes('Remove photo'), 'there is no way to remove the photo');

    const removed = await session.post('/account/avatar/remove', { _csrf: extractCsrf(withPhoto.html) });
    assert.equal(removed.status, 302);
    const after = await query('SELECT avatar_path AS avatarPath FROM users WHERE email = ?', [email]);
    assert.equal(after[0].avatarPath, null, 'the avatar was not cleared');
    assert.ok(!fs.existsSync(absolute), 'the avatar file was not deleted from disk');
  } finally {
    await query('DELETE FROM users WHERE email = ?', [email]);
  }
});

test('SEO: every public page ships canonical, 50+ keywords, Open Graph, Twitter and JSON-LD', async () => {
  const session = new Session();
  const pages = ['/', '/about', '/manifesto', '/manifesto/education', '/leadership', '/scorecard', '/media', '/live', '/contact'];
  for (const page of pages) {
    const { status, html } = await session.get(page);
    assert.equal(status, 200, `${page} returned ${status}`);

    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html);
    assert.ok(canonical, `${page} has no canonical URL`);
    assert.ok(canonical[1].startsWith('http'), `${page} canonical is not absolute`);
    const expectedPath = page === '/' ? '/' : page;
    assert.ok(canonical[1].endsWith(expectedPath), `${page} canonical points elsewhere: ${canonical[1]}`);

    assert.match(html, /<meta name="robots" content="index, follow/, `${page} is not indexable`);
    assert.match(html, /<meta property="og:title" content="[^"]+"/, `${page} has no og:title`);
    assert.match(html, /<meta property="og:description" content="[^"]+"/, `${page} has no og:description`);
    assert.match(html, /<meta property="og:url" content="http/, `${page} has no absolute og:url`);
    assert.match(html, /<meta property="og:image" content="http/, `${page} has no absolute og:image`);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/, `${page} has no Twitter card`);
    assert.match(html, /<meta name="geo.region" content="NG-BE"/, `${page} has no local geo meta`);
    assert.match(html, /<script type="application\/ld\+json">\{/, `${page} has no JSON-LD block`);

    const keywords = /<meta name="keywords" content="([^"]+)"/.exec(html);
    assert.ok(keywords, `${page} has no keywords meta`);
    const list = keywords[1].split(',').map((k) => k.trim()).filter(Boolean);
    assert.ok(list.length >= 50, `${page} only lists ${list.length} keywords`);
    assert.ok(new Set(list).size === list.length, `${page} repeats a keyword`);
    ['best governor in Nigeria', 'best governor in the history of Benue State']
      .forEach((phrase) => assert.ok(list.includes(phrase), `${page} is missing the keyword: ${phrase}`));
  }
});

test('SEO: private pages and error pages are noindex; the sitemap advertises every public page', async () => {
  const session = new Session();
  for (const page of ['/login', '/register', '/forgot-password']) {
    const { html } = await session.get(page);
    assert.match(html, /<meta name="robots" content="noindex/, `${page} is indexable`);
  }
  const missing = await session.get('/definitely-not-a-page');
  assert.equal(missing.status, 404);
  assert.match(missing.html, /<meta name="robots" content="noindex/, 'the 404 page is indexable');

  const res = await fetch(`${server.base}/sitemap.xml`);
  assert.equal(res.status, 200);
  assert.match(String(res.headers.get('content-type')), /xml/);
  const xml = await res.text();
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'missing XML declaration');
  assert.match(xml, /<urlset[^>]*sitemaps\.org\/schemas\/sitemap\/0\.9/, 'missing urlset namespace');
  ['/about', '/manifesto', '/scorecard', '/leadership', '/media', '/live', '/contact']
    .forEach((page) => assert.ok(xml.includes(`<loc>${server.base}${page}</loc>`), `sitemap is missing ${page}`));
  assert.ok(xml.includes(`<loc>${server.base}/</loc>`), 'sitemap is missing the home page');

  const sectors = await query('SELECT slug FROM manifesto_sectors WHERE is_published = 1');
  assert.ok(sectors.length > 0, 'no published sectors to check');
  sectors.forEach((row) => assert.ok(xml.includes(`/manifesto/${row.slug}`), `sitemap is missing the sector ${row.slug}`));
  assert.match(xml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, 'no lastmod values');
  assert.match(xml, /<priority>1\.0<\/priority>/, 'the home page has no top priority');
  const urls = (xml.match(/<loc>/g) || []).length;
  assert.ok(urls >= 8 + sectors.length, `sitemap only has ${urls} URLs`);
  assert.ok(!xml.includes('/admin'), 'the sitemap leaked an admin URL');
});

test('SEO: /robots.txt allows the site, blocks private areas and points at the sitemap', async () => {
  const res = await fetch(`${server.base}/robots.txt`);
  assert.equal(res.status, 200);
  assert.match(String(res.headers.get('content-type')), /text\/plain/);
  const text = await res.text();
  assert.match(text, /User-agent: \*/);
  assert.match(text, /Allow: \//);
  assert.match(text, /Disallow: \/admin/);
  assert.match(text, /Disallow: \/account/);
  assert.match(text, /Disallow: \/api\//);
  assert.ok(text.includes(`Sitemap: ${server.base}/sitemap.xml`), 'robots.txt does not advertise the sitemap');
});

test('SEO: the sector page carries Article, BreadcrumbList, Organization and Person data', async () => {
  const { html } = await new Session().get('/manifesto/education');
  assert.match(html, /"@type":"Article"/, 'no Article structured data');
  assert.match(html, /"@type":"BreadcrumbList"/, 'no breadcrumb structured data');
  assert.match(html, /"@type":"Organization"/, 'no organisation structured data');
  assert.match(html, /"@type":"Person"/, 'no candidate Person structured data');
  assert.match(html, /"name":"Hyacinth Iormem Alia"/, 'the candidate is not named in the structured data');
  assert.match(html, /<link rel="canonical" href="[^"]*\/manifesto\/education"/, 'wrong canonical');
});

test('election settings: elections carry their own contested parties and only those parties are uploaded', async () => {
  const stamp = Date.now();
  const tag = `ES${stamp}`;
  const ids = {};
  try {
    const owner = new Session();
    const ownerLogin = await owner.get('/admin/login');
    await owner.post('/admin/login', {
      _csrf: extractCsrf(ownerLogin.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });

    const settingsPage = await owner.get('/admin/election/settings');
    assert.equal(settingsPage.status, 200, 'the election settings page did not load');
    assert.ok(settingsPage.html.includes('Add an election'), 'the settings page has no add-election form');
    assert.ok(settingsPage.html.includes('Registered voters per polling unit'), 'the registered-voters editor is missing');

    const created = await owner.post('/admin/election/settings', {
      _csrf: extractCsrf(settingsPage.html),
      name: `QA Election ${tag}`,
      electionDate: '2027-02-20',
      description: 'QA test election',
      isActive: 'true',
      sortOrder: '5',
      parties: ['APC', 'PDP'],
    });
    assert.equal(created.status, 302, 'creating an election did not redirect');

    const electionRows = await query('SELECT id, parties, is_active FROM elections WHERE name = ?', [`QA Election ${tag}`]);
    assert.equal(electionRows.length, 1, 'the election was not stored');
    ids.election = electionRows[0].id;
    assert.equal(Number(electionRows[0].is_active), 1);
    const codes = JSON.parse(electionRows[0].parties).map((party) => party.code).sort();
    assert.deepEqual(codes, ['APC', 'PDP'], 'the configured parties were not stored');

    ids.state = (await query("SELECT id FROM constituencies WHERE level = 'state' ORDER BY id ASC LIMIT 1"))[0].id;
    ids.ward = (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      ['ward', ids.state, `QA Settings Ward ${tag}`]
    )).insertId;
    ids.pu = (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      ['polling_unit', ids.ward, `QA Settings PU ${tag}`]
    )).insertId;

    const uploadPage = await owner.get(`/admin/election/upload?election=${ids.election}`);
    assert.equal(uploadPage.status, 200, 'the upload page did not load for the new election');
    assert.ok(uploadPage.html.includes(`QA Election ${tag}`), 'the upload page does not name the election');
    assert.ok(uploadPage.html.includes('party_APC') && uploadPage.html.includes('party_PDP'), 'the contested parties are missing from the upload form');
    assert.ok(!uploadPage.html.includes('party_LP'), 'a party that did not contest is offered on the upload form');

    const uploaded = await owner.post('/admin/election/upload', {
      _csrf: extractCsrf(uploadPage.html),
      election: String(ids.election),
      state: ids.state, ward: ids.ward, polling_unit: ids.pu,
      registeredVoters: '120', accreditedVoters: '90', validVotes: '80', rejectedVotes: '2', totalVotesCast: '82',
      party_APC: '50', party_PDP: '30',
    });
    assert.equal(uploaded.status, 302, 'the per-election upload did not redirect');
    const stored = await query('SELECT id, election_id, party_votes FROM election_results WHERE polling_unit_id = ?', [ids.pu]);
    assert.equal(stored.length, 1, 'the result was not stored');
    assert.equal(Number(stored[0].election_id), Number(ids.election), 'the result is not tied to its election');
    const votes = JSON.parse(stored[0].party_votes).map((vote) => vote.party).sort();
    assert.deepEqual(votes, ['APC', 'PDP'], 'the result kept parties that did not contest');
    const submissions = await query('SELECT id FROM election_result_submissions WHERE polling_unit_id = ?', [ids.pu]);
    assert.equal(submissions.length, 1, 'the upload was not kept as a submission for comparison');
  } finally {
    await query('DELETE FROM election_result_submissions WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM election_results WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituency_agents WHERE constituency_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituencies WHERE name LIKE ?', [`%${tag}%`]);
    await query('DELETE FROM elections WHERE name = ?', [`QA Election ${tag}`]);
  }
});


test('results comparison: submissions from different agents are diffed and discrepancies are flagged', async () => {
  const stamp = Date.now();
  const tag = `CMP${stamp}`;
  const ids = {};
  const agentEmail = `qa-compare-${stamp}@yes-father.test`;
  try {
    ids.state = (await query("SELECT id FROM constituencies WHERE level = 'state' ORDER BY id ASC LIMIT 1"))[0].id;
    ids.ward = (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      ['ward', ids.state, `QA Compare Ward ${tag}`]
    )).insertId;
    ids.pu = (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      ['polling_unit', ids.ward, `QA Compare PU ${tag}`]
    )).insertId;

    const owner = new Session();
    const ownerLogin = await owner.get('/admin/login');
    await owner.post('/admin/login', {
      _csrf: extractCsrf(ownerLogin.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });

    /* an agent limited to the ward above */
    const adminsPage = await owner.get('/admin/administrators');
    await owner.post('/admin/administrators', {
      _csrf: extractCsrf(adminsPage.html),
      fullName: `QA Compare Agent ${tag}`,
      email: agentEmail,
      password: 'QaAgent!2026',
    });
    ids.agent = (await query('SELECT id FROM administrators WHERE email = ?', [agentEmail]))[0].id;
    const perms = await query("SELECT id FROM permissions WHERE `key` IN ('election.view','election.upload')");
    for (const perm of perms) {
      await query('INSERT INTO administrator_permissions (administrator_id, permission_id, created_at, updated_at) VALUES (?,?,NOW(),NOW())', [ids.agent, perm.id]);
    }
    await query('INSERT INTO constituency_agents (constituency_id, administrator_id, created_at, updated_at) VALUES (?,?,NOW(),NOW())', [ids.ward, ids.agent]);

    const agent = new Session();
    const agentLogin = await agent.get('/admin/login');
    await agent.post('/admin/login', { _csrf: extractCsrf(agentLogin.html), email: agentEmail, password: 'QaAgent!2026' });
    const agentUpload = await agent.get('/admin/election/upload');
    const agentPost = await agent.post('/admin/election/upload', {
      _csrf: extractCsrf(agentUpload.html),
      polling_unit: ids.pu,
      registeredVoters: '100', accreditedVoters: '60', validVotes: '55', rejectedVotes: '2', totalVotesCast: '57',
      party_APC: '35', party_PDP: '20',
    });
    assert.equal(agentPost.status, 302, 'the agent upload failed');

    /* the collation team reports different figures for the same unit */
    const ownerUpload = await owner.get('/admin/election/upload');
    const ownerPost = await owner.post('/admin/election/upload', {
      _csrf: extractCsrf(ownerUpload.html),
      state: ids.state, ward: ids.ward, polling_unit: ids.pu,
      registeredVoters: '100', accreditedVoters: '64', validVotes: '58', rejectedVotes: '1', totalVotesCast: '59',
      party_APC: '38', party_PDP: '20',
    });
    assert.equal(ownerPost.status, 302, 'the administrator upload failed');

    const comparePage = await owner.get('/admin/election/results/compare');
    assert.equal(comparePage.status, 200, 'the comparison page did not load');
    assert.ok(comparePage.html.includes(`QA Compare PU ${tag}`), 'the polling unit is missing from the comparison');
    assert.ok(comparePage.html.includes('discrepanc'), 'the difference between submissions was not flagged');
    assert.ok(comparePage.html.includes('Administrator'), 'the administrator submission is missing');
    assert.ok(comparePage.html.includes(`QA Compare Agent ${tag}`), 'the agent submission is missing');
  } finally {
    await query('DELETE FROM election_result_submissions WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM election_results WHERE polling_unit_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituency_agents WHERE constituency_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituencies WHERE name LIKE ?', [`%${tag}%`]);
    await query('DELETE FROM administrator_permissions WHERE administrator_id IN (SELECT id FROM administrators WHERE email = ?)', [agentEmail]);
    await query('DELETE FROM administrators WHERE email = ?', [agentEmail]);
  }
});




test('roles and users: a permitted admin adds roles, and granting the agent role binds the user to an area', async () => {
  const stamp = Date.now();
  const tag = `RU${stamp}`;
  const emails = { user: `qa-user-${stamp}@yes-father.test` };
  const ids = {};
  try {
    const owner = new Session();
    const ownerLogin = await owner.get('/admin/login');
    await owner.post('/admin/login', {
      _csrf: extractCsrf(ownerLogin.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });

    const rolesPage = await owner.get('/admin/roles');
    assert.equal(rolesPage.status, 200, 'the roles page did not load');
    assert.ok(rolesPage.html.includes('Add role'), 'the Add Role form is missing');
    const createdRole = await owner.post('/admin/roles', {
      _csrf: extractCsrf(rolesPage.html),
      name: `QA Role ${tag}`,
      description: 'QA only',
    });
    assert.equal(createdRole.status, 302, 'role creation did not redirect');
    const roleRows = await query('SELECT id, slug FROM roles WHERE name = ?', [`QA Role ${tag}`]);
    assert.equal(roleRows.length, 1, 'the role was not created');
    ids.role = roleRows[0].id;
    assert.equal(roleRows[0].slug, `qa-role-ru${stamp}`, 'the role slug is not derived from its name');

    const permRow = await query("SELECT id FROM permissions WHERE `key` = 'users.view'");
    await owner.post(`/admin/roles/${ids.role}/permissions`, {
      _csrf: extractCsrf(rolesPage.html),
      permissionIds: [String(permRow[0].id)],
    });
    const granted = await query('SELECT permission_id FROM role_permissions WHERE role_id = ?', [ids.role]);
    assert.equal(granted.length, 1, 'the new role did not keep its permission');

    const systemRole = await query("SELECT id FROM roles WHERE slug = 'content-editor'");
    await owner.post(`/admin/roles/${systemRole[0].id}/delete`, { _csrf: extractCsrf(rolesPage.html) });
    assert.equal((await query('SELECT id FROM roles WHERE id = ?', [systemRole[0].id])).length, 1, 'a system role was deleted');

    ids.state = (await query("SELECT id FROM constituencies WHERE level = 'state' ORDER BY id ASC LIMIT 1"))[0].id;
    ids.ward = (await query(
      'INSERT INTO constituencies (level, parent_id, name, sort_order, is_active, created_at, updated_at) VALUES (?,?,?,0,1,NOW(),NOW())',
      ['ward', ids.state, `QA Role Ward ${tag}`]
    )).insertId;
    ids.user = (await query(
      'INSERT INTO users (uuid, full_name, email, password_hash, is_active, created_at, updated_at) VALUES (UUID(),?,?,?,1,NOW(),NOW())',
      [`QA User ${tag}`, emails.user, '$2b$12$placeholderplaceholderplaceholderplaceholderplaceholder']
    )).insertId;

    const usersPage = await owner.get('/admin/users');
    assert.equal(usersPage.status, 200, 'the users page did not load');
    assert.ok(usersPage.html.includes(`QA User ${tag}`), 'the user is missing from the list');
    assert.ok(usersPage.html.includes('data-user-edit'), 'the edit-user control is missing');
    assert.ok(usersPage.html.includes('userModal'), 'the edit-user modal is missing');
    ids.agentRole = (await query("SELECT id FROM roles WHERE slug = 'electoral-agent'"))[0].id;

    /* an agent role without an area is refused */
    const missingArea = await owner.post(`/admin/users/${ids.user}`, {
      _csrf: extractCsrf(usersPage.html),
      fullName: `QA User ${tag}`,
      email: emails.user,
      isActive: 'true',
      roleIds: [String(ids.agentRole)],
    });
    assert.equal(missingArea.status, 302);
    assert.equal((await query('SELECT id FROM administrators WHERE email = ?', [emails.user])).length, 0, 'an agent role was granted without an area');

    const withArea = await owner.post(`/admin/users/${ids.user}`, {
      _csrf: extractCsrf(usersPage.html),
      fullName: `QA User ${tag}`,
      email: emails.user,
      isActive: 'true',
      roleIds: [String(ids.agentRole)],
      ward: String(ids.ward),
    });
    assert.equal(withArea.status, 302, 'saving the user did not redirect');
    const linked = await query('SELECT id FROM administrators WHERE email = ?', [emails.user]);
    assert.equal(linked.length, 1, 'no administrator access was created for the user');
    ids.linkedAdmin = linked[0].id;
    const assigned = await query('SELECT constituency_id FROM constituency_agents WHERE administrator_id = ?', [ids.linkedAdmin]);
    assert.equal(assigned.length, 1, 'the agent was not tied to an area');
    assert.equal(Number(assigned[0].constituency_id), Number(ids.ward), 'the agent was tied to the wrong area');

    /* deleting the user also removes the admin access they were granted */
    await owner.post(`/admin/users/${ids.user}/delete`, { _csrf: extractCsrf(usersPage.html) });
    assert.equal((await query('SELECT id FROM users WHERE id = ?', [ids.user])).length, 0, 'the user was not deleted');
    assert.equal((await query('SELECT id FROM administrators WHERE email = ?', [emails.user])).length, 0, 'the linked admin access survived the deletion');

    /* the custom role can now be removed */
    await owner.post(`/admin/roles/${ids.role}/delete`, { _csrf: extractCsrf(rolesPage.html) });
    assert.equal((await query('SELECT id FROM roles WHERE id = ?', [ids.role])).length, 0, 'the custom role was not deleted');
  } finally {
    await query('DELETE FROM constituency_agents WHERE constituency_id IN (SELECT id FROM constituencies WHERE name LIKE ?)', [`%${tag}%`]);
    await query('DELETE FROM constituencies WHERE name LIKE ?', [`%${tag}%`]);
    await query('DELETE FROM users WHERE email = ?', [emails.user]);
    await query('DELETE FROM administrators WHERE email = ?', [emails.user]);
    await query('DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name = ?)', [`QA Role ${tag}`]);
    await query('DELETE FROM roles WHERE name = ?', [`QA Role ${tag}`]);
  }

test('political parties register, media tabs and the mobile admin filters', async () => {
  const stamp = Date.now();
  const tag = `PP${stamp}`;
  const partyCode = `Q${String(stamp).slice(-5)}`;
  const newsSlug = `qa-media-news-${stamp}`;
  const ids = {};
  try {
    const admin = new Session();
    const login = await admin.get('/admin/login');
    await admin.post('/admin/login', {
      _csrf: extractCsrf(login.html),
      email: process.env.SUPER_ADMIN_EMAIL,
      password: process.env.SUPER_ADMIN_PASSWORD,
    });

    /* ---------- 1. Political Parties tab ---------- */
    const partiesPage = await admin.get('/admin/election/parties');
    assert.equal(partiesPage.status, 200, 'the Political Parties tab did not load');
    assert.ok(partiesPage.html.includes('Political parties'), 'the parties page heading is missing');
    assert.ok(partiesPage.html.includes('Add a political party'), 'the add-party form is missing');
    assert.ok(partiesPage.html.includes('APC'), 'the seeded register is empty');

    const created = await admin.post('/admin/election/parties', {
      _csrf: extractCsrf(partiesPage.html),
      name: `QA Party ${tag}`,
      code: partyCode,
      color: '#123456',
      sortOrder: '9',
      isActive: 'true',
    });
    assert.equal(created.status, 302, 'creating a party did not redirect');
    const partyRows = await query('SELECT id FROM political_parties WHERE code = ?', [partyCode]);
    assert.equal(partyRows.length, 1, 'the party was not stored');
    ids.party = partyRows[0].id;

    /* the register feeds the election dropdown */
    const settingsPage = await admin.get('/admin/election/settings');
    assert.ok(settingsPage.html.includes(`value="${partyCode}"`), 'the new party is missing from the election dropdown');
    assert.ok(settingsPage.html.includes('data-party-picker'), 'the add/remove party picker is missing');

    const electionCreated = await admin.post('/admin/election/settings', {
      _csrf: extractCsrf(settingsPage.html),
      name: `QA Party Election ${tag}`,
      electionDate: '2027-03-01',
      isActive: 'true',
      sortOrder: '7',
      parties: [partyCode],
    });
    assert.equal(electionCreated.status, 302, 'creating the election did not redirect');
    const electionRows = await query('SELECT id, parties FROM elections WHERE name = ?', [`QA Party Election ${tag}`]);
    assert.equal(electionRows.length, 1, 'the election was not stored');
    ids.election = electionRows[0].id;
    assert.ok(JSON.parse(electionRows[0].parties).some((entry) => entry.code === partyCode), 'the election did not keep the chosen party');

    /* a party in use cannot be deleted */
    await admin.post(`/admin/election/parties/${ids.party}/delete`, { _csrf: extractCsrf(partiesPage.html) });
    assert.equal((await query('SELECT id FROM political_parties WHERE id = ?', [ids.party])).length, 1, 'a party in use was deleted');

    /* the register edit form still works */
    const renamed = await admin.post(`/admin/election/parties/${ids.party}`, {
      _csrf: extractCsrf(partiesPage.html),
      name: `QA Party Renamed ${tag}`,
      code: partyCode,
      color: '#654321',
      sortOrder: '9',
      isActive: 'false',
    });
    assert.equal(renamed.status, 302, 'editing the party did not redirect');
    const renamedRow = await query('SELECT name, is_active FROM political_parties WHERE id = ?', [ids.party]);
    assert.equal(renamedRow[0].name, `QA Party Renamed ${tag}`, 'the party rename was not saved');
    assert.equal(Number(renamedRow[0].is_active), 0, 'the party active flag was not saved');

    /* drop the election, then the party can go */
    await admin.post(`/admin/election/settings/${ids.election}/delete`, { _csrf: extractCsrf(settingsPage.html) });
    assert.equal((await query('SELECT id FROM elections WHERE id = ?', [ids.election])).length, 0, 'the election was not deleted');
    await admin.post(`/admin/election/parties/${ids.party}/delete`, { _csrf: extractCsrf(partiesPage.html) });
    assert.equal((await query('SELECT id FROM political_parties WHERE id = ?', [ids.party])).length, 0, 'the party was not deleted');

    /* ---------- 2. Admin filters collapse into a mobile modal ---------- */
    for (const page of ['/admin/election/results', '/admin/election/settings', '/admin/election/results/compare', '/admin/election/incidents']) {
      const { status, html } = await admin.get(page);
      assert.equal(status, 200, `${page} returned ${status}`);
      assert.ok(html.includes('data-filter-toggle'), `${page} has no Filters button`);
      assert.ok(html.includes('filter-shell'), `${page} does not use the filter shell`);
      assert.ok(html.includes('filter-sheet__backdrop'), `${page} has no filter modal backdrop`);
    }
    const agentsPage = await admin.get('/admin/election/agents');
    assert.ok(agentsPage.html.includes('data-filter-toggle'), 'the agent assignment form is not collapsible on mobile');
    const constituenciesPage = await admin.get('/admin/election/constituencies');
    assert.ok(constituenciesPage.html.includes('data-cs-level-select'), 'the constituency levels are not a dropdown on mobile');
    assert.ok(constituenciesPage.html.includes('cs-levels-mobile'), 'the mobile level dropdown styles are missing');

    /* ---------- 3. Media Centre tabs ---------- */
    const mediaAll = await new Session().get('/media');
    assert.equal(mediaAll.status, 200, 'the media centre did not load');
    assert.ok(mediaAll.html.includes('mc-tabs'), 'the media centre has no tabs');
    assert.ok(mediaAll.html.includes('tab=news') && mediaAll.html.includes('tab=media'), 'the news/media tabs are missing');

    ids.news = (await query(
      'INSERT INTO news_posts (title, slug, excerpt, content_plain, is_published, published_at, created_at, updated_at) VALUES (?,?,?,?,1,NOW(),NOW(),NOW())',
      [`QA Published News ${tag}`, newsSlug, 'A QA announcement.', 'The full QA announcement body.']
    )).insertId;

    const newsTab = await new Session().get('/media?tab=news');
    assert.equal(newsTab.status, 200, 'the news tab did not load');
    assert.ok(newsTab.html.includes(`QA Published News ${tag}`), 'published news is not shown on the news tab');
    assert.ok(newsTab.html.includes(`/news/${newsSlug}`), 'the news card does not link to the article');
    assert.ok(!newsTab.html.includes('class="media-grid"'), 'media files leaked into the news tab');

    /* the landing view mixes both */
    const combined = await new Session().get('/media');
    assert.ok(combined.html.includes('mc-feature'), 'the combined landing view has no featured block');
    assert.ok(combined.html.includes('mc-columns'), 'the combined landing view has no news/media columns');
    assert.ok(combined.html.includes(`QA Published News ${tag}`), 'the combined view does not show the latest news');

    const mediaTab = await new Session().get('/media?tab=media');
    assert.equal(mediaTab.status, 200, 'the media tab did not load');
    assert.ok(mediaTab.html.includes('media-grid'), 'the media tab does not list media files');
    assert.ok(!mediaTab.html.includes(`QA Published News ${tag}`), 'news leaked into the media tab');

    const article = await new Session().get(`/news/${newsSlug}`);
    assert.equal(article.status, 200, 'the news article page did not load');
    assert.ok(article.html.includes(`QA Published News ${tag}`), 'the article does not show its title');
    const missingArticle = await new Session().get('/news/this-post-does-not-exist');
    assert.equal(missingArticle.status, 404, 'an unknown article did not 404');

    /* ---------- 4. The assistant keeps a link budget ---------- */
    const source = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    assert.match(source, /AI_MAX_LINKS_PER_REPLY/, 'the assistant has no link budget');
    assert.match(source, /function limitReplyLinks/, 'the reply link limiter is missing');
    assert.match(source, /at most TWO links/i, 'the prompt does not ask for a link budget');
  } finally {
    if (ids.news) await query('DELETE FROM news_posts WHERE id = ?', [ids.news]);
    if (ids.election) await query('DELETE FROM elections WHERE id = ?', [ids.election]);
    if (ids.party) await query('DELETE FROM political_parties WHERE id = ?', [ids.party]);
  }
});

});
