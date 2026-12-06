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
    'Hyacinth Iormem Alia,', 'Executive Governor of Benue State.']
    .forEach((line) => assert.ok(lede.includes(line), `missing lede line: ${line}`));
  assert.equal((lede.match(/<br>/g) || []).length, 5, 'expected exactly five line breaks');
  assert.match(lede, /<span class="hero__lede-accent">His Excellency,<br>Reverend Father Dr<\/span>/, 'the two accent lines are not grouped');
  assert.match(html, /\.hero__lede-accent\{[^}]*font-weight:900[^}]*color:var\(--blue-400/, 'the accent block has no unique style');
});

test('the wordmark reads "Yes, Father" everywhere and the header subtitle is red and heavy', async () => {
  const session = new Session();
  for (const page of ['/', '/about', '/manifesto', '/login', '/register']) {
    const { html } = await session.get(page);
    assert.ok(!html.includes('Yes Father'), `${page} still shows the old wordmark`);
    assert.ok(html.includes('Yes, Father'), `${page} is missing the new wordmark`);
  }
  const { html } = await session.get('/');
  assert.match(html, /\.site-nav__title-sub\{[^}]*color:#ED1111/, 'the header subtitle is not red');
  assert.match(html, /\.site-nav__title-sub\{[^}]*font-weight:900/, 'the header subtitle is not heavy');
  assert.ok(html.includes('Gov. H.I. Alia 2027–2031'), 'the header subtitle text is missing');
});

test('the hero media frame is taller, ratio-aware and never wider than the image', async () => {
  const { html } = await new Session().get('/');
  assert.match(html, /\.hero-slider\{--hero-ratio:3\/4/, 'the base frame ratio was not raised');
  assert.match(html, /\.hero-slider__stage\{position:relative;aspect-ratio:var\(--hero-ratio,3\/4\)/, 'stage does not use the ratio variable');
  assert.match(html, /\.hero-slider\{width:100%;max-width:440px;\}/, 'the desktop width cap was not increased');
  assert.match(html, /@media\(max-width:820px\)\{[\s\S]{0,900}?\.hero-slider\{--hero-ratio:4\/3/, 'no taller mobile ratio');
  assert.match(html, /--hero-ratio,4\/3\);max-height:34svh/, 'the mobile frame height was not increased');
  assert.match(html, /var MIN_RATIO = 2 \/ 3/, 'no clamp for very tall media');
  assert.match(html, /stage\.style\.setProperty\('--hero-ratio'/, 'the stage ratio is never updated');
  assert.match(html, /slider\.style\.maxWidth = Math\.round\(Math\.min\(layoutCap, w\)\)/, 'the container is not capped at the image width');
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
    fullName: 'QA Supporter',
    email,
    phone: '08000000000',
    gender: 'prefer_not_to_say',
    password,
    confirmPassword: password,
  });
  assert.equal(registered.status, 302, `registration failed: ${registered.location}`);
  assert.equal(registered.location, '/login');

  assert.ok(await waitForEmail(email, { subjectIncludes: 'Verify' }), 'verification e-mail was not delivered');
  assert.ok(await waitForEmail(email, { subjectIncludes: 'Welcome' }), 'signup welcome e-mail was not delivered');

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

