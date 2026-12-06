# Campaign-site-first AI, half-width mobile menu, floating About button, equal wordmark

Date: 2026-12-06 · Revision `2026-12-05-r12`

## 1. The assistant searches the campaign website before the web

`retrieveSiteContext()` used to take the *entire* message as one `LIKE` pattern, so anything but an exact
title matched nothing and the model fell back to the open web. It is now a ranked, whole-site search.

| Step | Implementation |
|---|---|
| keywords | `extractSiteSearchTerms()` — lower-cases, strips possessives (`governor's` → `governor`), drops ~190 stopwords and 1–3 character noise, keeps years (`2027`), max 8 terms |
| variants | `siteSearchVariants()` adds the singular/plural form so `roads` also finds `road` |
| search | every keyword × variant + the untokenised phrase is OR-ed against **about sections, manifesto sectors, scorecard publications *and their page captions*, news posts, media-library items, campaign events and site settings**; 40 candidates per model, all `isPublished` |
| scoring | `scoreSiteEntry()` = number of distinct keywords found in title + body; only `score > 0` rows are kept |
| ordering | sorted strongest-first, each block labelled `[n] {type} — {title}` + `Source: /deep/link` |
| budget | max 14 excerpts, 1 400 chars each (900 when there are more than 8), 10 000 chars total |
| no keywords | (question made entirely of stopwords) the phrase rows are kept instead of being scored to zero |

`buildSiteIndex()` adds a cached (60 s) catalogue of everything published — page list, manifesto sector
names, scorecard publication titles, latest headlines, media count, next events — so the model can point to
content whose wording differs from the question.

`shouldUseExternalSearch()` decides whether the web is consulted at all:

```js
if (!config.webSearchEnabled) return false;          // admin switch always wins
if (site.strength === 'none' || 'weak') return true; // nothing (useful) on the site
return EXTERNAL_SEARCH_HINTS.test(question);          // latest/other sources/compare/critics/polls/…
```

`buildGroundedPrompt()` then orders the material **CAMPAIGN WEBSITE CONTENT → SITE MAP → EXTERNAL WEB
RESULTS → question**, with four explicit rules: answer from the site first, use the site map to point at
pages, only reach for the web when the site cannot answer, and where both cover a point *compare them* —
say whether they agree, prefer the campaign version and flag differences with the source. When no search was
run the model is told *“none requested … do not speculate beyond it.”* `buildSystemPrompt()` gained the same
two rules, and every answer logs
`[AI] Context for "…": site=strong (4 item(s)/3 term(s)), web=skipped`.

Site settings are filtered twice: only contact-ish keys (`contact|email|phone|address|office|slogan|tagline|
site_name|facebook|twitter|instagram|youtube|whatsapp|social`) are used, and anything matching
`password|secret|token|api_key|smtp|template|acknowledgement|reply` is dropped, so credentials and e-mail
templates can never reach a provider.

## 2. Mobile menu: half the screen, closes on an outside click

- `@media(max-width:960px)` → `.site-nav__menu{position:absolute; top:100%; right:1rem; width:50%;
  max-width:50%; …}`: a rounded panel under the hamburger instead of a full-width sheet. Padding, link and
  button sizes were reduced so the half-width panel stays comfortable down to 320 px
  (`.site-nav__cta .btn{font-size:.8rem; white-space:normal}`).
- The toggle handler now goes through `setOpen()`, and the panel closes on **any click outside**
  (`document` click + `menu.contains`/`toggle.contains` guard), on `Esc`, when focus tabs out of it, when a
  link is followed, and when the viewport returns to the desktop layout.

## 3. About page: floating *Sections* button, biography always to the right

| Requirement | Implementation |
|---|---|
| collapsed = floating button, always visible | `.about-toc.is-collapsed{position:fixed; left:1rem; bottom:1rem; z-index:860; padding:.6rem .9rem; border-radius:999px}` — a dark pill that stays on screen while scrolling; `▾` rotates to `▴` |
| closes on outside click | `document` click handler collapses the panel whenever the target is outside it (plus `Esc` and section links); the state is persisted (`yf.aboutToc.collapsed`) |
| biography always to the right | `.about-content{grid-column:2}` and the layout is a two-column grid at **every** width — it never stacks the TOC above the text |
| aside = 40 % of the screen | `grid-template-columns:minmax(0,40%) minmax(0,1fr)` below 900 px (desktop keeps the 260 px column), with smaller type/padding so the TOC stays legible |
| never wider than header/footer | both tracks are `minmax(0, …)`, `.about-layout` is `width:100%;max-width:100%`, children are `min-width:0;max-width:100%`, long words wrap (`overflow-wrap:anywhere`) and tables scroll inside their own box below 640 px — all inside the same `.container` the header and footer use |

Collapsing also adds `.is-toc-collapsed` to the layout, which switches it to a single full-width column
(`grid-template-columns:minmax(0,1fr)`), so the floating button does not leave an empty 40 % gutter behind.

## 4. Header wordmark: bold red subtitle, exactly as wide as *Yes Father*

- `.site-nav__title-sub` → `color:var(--red-500)` (#ba0606, the site's red), `font-weight:800`, display font,
  `white-space:nowrap`.
- `.site-nav__title` is an `inline-grid`, so both lines share one column and therefore the same **box** width.
- `fitBrand()` then equalises the **rendered text** width: it clears both inline letter-spacings, measures
  each line with tracking set to `0`, takes `Math.max(mainW, subW)` and letter-spaces whichever line is
  narrower by `(target − natural) / characters`. Because the subtitle is now bold it is usually the wider
  line, so `Yes Father` receives the tracking and the two lines end flush. Recomputed on `fonts.ready`,
  `load` and `resize` (webfonts swap in after first paint).

## Verification

| Check | Result |
|---|---|
| `node --check app.js` | OK |
| EJS compile (13 public views/partials touched) | all compile |
| inline `<script>` parse (`public-nav.ejs`, `about.ejs`) | both parse |
| `tmp-validate-round6.js` | **26/26 PASS** — keyword extraction, plurals, scoring, hit strength, web-search policy, prompt section order, handler ordering, menu width/outside-click, subtitle colour/weight, wordmark equalising, About grid/FAB/containment |
| `tmp-site-retrieval-sim.js` (stubbed DB) | **10/10 PASS** — irrelevant rows excluded, deep links (`/about#section-health`, `/manifesto#sector-health`), score ordering, contact settings included while `smtp_password` is not, no-match → `none`, site index built and cached |
| `node app.js` boot | `revision: '2026-12-05-r12'` (stops at `ECONNREFUSED …3306` locally, as always) |

## Deploy

```bash
bash scripts/safe-pull.sh          # backup local edits, then pull
# cPanel → Setup Node.js App → Restart
curl -s https://<your-domain>/healthz | grep -o '"revision":"[^"]*"'   # → 2026-12-05-r12
```

Then: open `/about` on a phone (Sections pill at the bottom-left, 40 % dark panel to the left of the text
when opened, tap outside to close), open the site menu (half-width panel that closes on an outside tap), and
ask the assistant something that only the campaign site knows, e.g. *“What is the manifesto position on
health?”* — `stderr.log` should show `site=strong … web=skipped`.
