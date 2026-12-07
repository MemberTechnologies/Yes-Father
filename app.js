/* ============================================================================
   YES, FATHER — GOVERNOR HYACINTH ALIA 2027–2031 RE-ELECTION CAMPAIGN
   Complete backend application — single consolidated app.js
   Revision 3.5 — adds Events, Email, Social, Security, Reports, Profile
   ========================================================================== */

'use strict';

require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const SequelizeStore = require('connect-session-sequelize')(session.Store);
const flash = require('connect-flash');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const csurf = require('csurf');
const cookieParser = require('cookie-parser');
const validator = require('validator');
const nodemailer = require('nodemailer');
const multer = require('multer');
const sharp = require('sharp');
const { Sequelize, DataTypes, Op } = require('sequelize');
const mysql2 = require('mysql2');
const slugify = require('slugify');
const { v4: uuidv4 } = require('uuid');
const { GoogleGenerativeAI } = require('@google/generative-ai');

/* ---------------------------------------------------------------------------
   0. CONSTANTS & ENVIRONMENT
   ------------------------------------------------------------------------- */

const NODE_ENV = process.env.NODE_ENV || 'development';

/* Listening endpoint.
   - Plain Node / VPS / PM2: PORT is a number (default 3000).
   - cPanel "Setup Node.js App" (Phusion Passenger) and LiteSpeed's Node app
     manager inject PORT as a **unix socket path** (or a numeric port). The old
     parseInt() turned that path into NaN and silently fell back to 3000, which
     the proxy can never reach — the classic "Web application could not be
     started / 503" on cPanel. So keep a non-numeric PORT exactly as given. */
const RAW_PORT = process.env.PORT;
const PORT_IS_SOCKET_PATH = typeof RAW_PORT === 'string'
  && RAW_PORT.trim().length > 0
  && Number.isNaN(Number(RAW_PORT));
const PORT = PORT_IS_SOCKET_PATH ? RAW_PORT.trim() : (parseInt(RAW_PORT, 10) || 3000);

/* Bind address (ignored when PORT is a socket path). 0.0.0.0 keeps the app
   reachable from a reverse proxy (nginx, Passenger, LiteSpeed) and from outside
   the machine, which is what a hosted deployment needs. Set HOST=127.0.0.1 if
   you only want proxy-local access. */
const HOST = process.env.HOST || '0.0.0.0';
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
/* Bumped with every release. Logged at startup and exposed by /healthz so a
   deployment can prove which build is actually running. */
const APP_REVISION = process.env.APP_REVISION || '2026-12-06-r28';

/* ---------------------------------------------------------------------------
   AI model defaults.

   The campaign's first-choice model is "gemini-4-hydrogen", so it is attempted
   first. Providers retire model names constantly (Google already retired
   gemini-2.0-flash and gemini-1.5-flash), so a rejected name must never break the
   assistant: the runtime discovers the models the API key can actually use and
   falls back through them (see listGeminiModels / listGroqModels).
   ------------------------------------------------------------------------- */
const PREFERRED_GEMINI_MODEL = 'gemini-4-hydrogen';

/* Model names the providers have already retired — replaced at boot. */
const RETIRED_MODEL_PATTERN = /gemini-1\.0|gemini-1\.5|gemini-2\.0-flash|llama-3\.1|llama-3\.3-70b-versatile/i;

/* `.env` may pin the model, but a retired name never wins over the default. */
const DEFAULT_GEMINI_MODEL = (() => {
  const fromEnv = (process.env.GEMINI_PRIMARY_MODEL || '').trim();
  return fromEnv && !RETIRED_MODEL_PATTERN.test(fromEnv) ? fromEnv : PREFERRED_GEMINI_MODEL;
})();
const PREFERRED_GEMINI_FALLBACKS = 'gemini-3.8-flash,gemini-2.5-flash';

/* Kept for callers that just need a non-empty value. */
function sanitizeModelName(value, fallback) {
  const candidate = (value || '').trim();
  return candidate || fallback;
}
const APP_NAME = process.env.APP_NAME || 'Yes, Father — Governor Hyacinth Alia 2027–2031';
const SESSION_SECRET = process.env.SESSION_SECRET;
const SESSION_MAX_AGE_MS = parseInt(process.env.SESSION_MAX_AGE_MS, 10) || 86400000;

if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be set and at least 32 characters long.');
}

const UPLOAD_ROOT = path.join(__dirname, 'public', 'uploads');
const MEDIA_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'media');
const SCORECARD_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'scorecard');
const AVATAR_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'avatars');
const ASSISTANT_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'assistant');
/* Attachments for news posts, manifesto sectors, scorecard covers and events. */
const CONTENT_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'content');
/* Hero slideshow media (images and silent videos). */
const HERO_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'hero');
/* Election result sheets and incident photos. */
const RESULTS_UPLOAD_DIR = path.join(UPLOAD_ROOT, 'results');

[UPLOAD_ROOT, MEDIA_UPLOAD_DIR, SCORECARD_UPLOAD_DIR, AVATAR_UPLOAD_DIR, ASSISTANT_UPLOAD_DIR, CONTENT_UPLOAD_DIR, HERO_UPLOAD_DIR, RESULTS_UPLOAD_DIR].forEach((d) => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

/* The assistant avatar default used to point at a PNG that never existed, so
   every public page logged a 404 and rendered a broken image. Generate an SVG
   placeholder on boot instead: no binary asset is needed in git and the file is
   served by the app's static middleware. */
/* The favicon PNG must exist for browsers to show it: regenerate it from the SVG
   at boot if it was removed from the deployment. */
const FAVICON_PNG = path.join(__dirname, 'public', 'favicon.png');
const FAVICON_SVG = path.join(__dirname, 'public', 'favicon.svg');
if (!fs.existsSync(FAVICON_PNG) && fs.existsSync(FAVICON_SVG)) {
  sharp(FAVICON_SVG).resize(192, 192).png().toFile(FAVICON_PNG)
    .then(() => console.log('[INIT] Regenerated public/favicon.png from the SVG.'))
    .catch((err) => console.warn('[INIT] Could not regenerate favicon.png:', err.message));
}

const DEFAULT_ASSISTANT_ICON_SRC = '/uploads/assistant/default-avatar.svg';
const DEFAULT_ASSISTANT_ICON_FILE = path.join(ASSISTANT_UPLOAD_DIR, 'default-avatar.svg');
if (!fs.existsSync(DEFAULT_ASSISTANT_ICON_FILE)) {
  const defaultAvatarSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Assistant">'
    + '<rect width="64" height="64" rx="32" fill="#0a6b3d"/>'
    + '<text x="32" y="42" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="26" font-weight="700" fill="#ffffff">YF</text>'
    + '</svg>\n';
  try {
    fs.writeFileSync(DEFAULT_ASSISTANT_ICON_FILE, defaultAvatarSvg, 'utf8');
  } catch (err) {
    console.error('[INIT] Could not write the default assistant avatar:', err.message);
  }
}

/* ---------------------------------------------------------------------------
   0b. DURABLE FILE LOGGING — stderr.log
   Every console.error/warn/log is mirrored (with an ISO timestamp and level)
   to stderr.log in the project root, together with uncaught exceptions,
   unhandled rejections, HTTP listen failures and shutdown events. This means a
   failed boot or crash is always diagnosable, even when the app is started by
   a process manager, hosting panel or cron job with no visible console.
   The file is rotated to stderr.log.1 once it exceeds STDERR_LOG_MAX_MB (5 MB).
   stderr.log is git-ignored (see *.log in .gitignore) — it is runtime data.
   ------------------------------------------------------------------------- */

const STDERR_LOG_FILE = path.join(__dirname, 'stderr.log');
const STDERR_LOG_MAX_BYTES = (parseInt(process.env.STDERR_LOG_MAX_MB, 10) || 5) * 1024 * 1024;

function formatLogArg(value) {
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch (_) {
    return String(value);
  }
}

function appendToStderrLog(level, args) {
  const line = `[${new Date().toISOString()}] [${level}] ${args.map(formatLogArg).join(' ')}\n`;
  try {
    if (fs.existsSync(STDERR_LOG_FILE) && fs.statSync(STDERR_LOG_FILE).size >= STDERR_LOG_MAX_BYTES) {
      const rotated = `${STDERR_LOG_FILE}.1`;
      try { if (fs.existsSync(rotated)) fs.unlinkSync(rotated); } catch (_) { /* ignore */ }
      fs.renameSync(STDERR_LOG_FILE, rotated);
    }
    fs.appendFileSync(STDERR_LOG_FILE, line, { encoding: 'utf8' });
  } catch (_) {
    /* Disk full or read-only volume: the console still receives the message. */
  }
  return line;
}

/* Mirror the console API into stderr.log without changing console behaviour. */
for (const [method, level] of Object.entries({ error: 'ERROR', warn: 'WARN', log: 'INFO', info: 'INFO', debug: 'DEBUG' })) {
  const original = console[method].bind(console);
  // eslint-disable-next-line no-console
  console[method] = (...args) => {
    appendToStderrLog(level, args);
    original(...args);
  };
}

/* Process-level safety nets: anything that escapes Express is still logged. */
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception — process is exiting:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[ERROR] Unhandled promise rejection (process kept alive):', reason instanceof Error ? reason : { reason });
});

['SIGINT', 'SIGTERM'].forEach((signal) => {
  process.on(signal, () => {
    console.warn(`[SHUTDOWN] Received ${signal} — stopping the HTTP server.`);
    process.exit(0);
  });
});

process.on('exit', (code) => {
  console.warn(`[SHUTDOWN] Process exiting with code ${code}.`);
});

/* Campaign uploads: 100 MB per file by default (override with UPLOAD_MAX_SIZE_MB). */
const UPLOAD_MAX_SIZE_MB = parseInt(process.env.UPLOAD_MAX_SIZE_MB, 10) || 100;
const UPLOAD_MAX_SIZE_BYTES = UPLOAD_MAX_SIZE_MB * 1024 * 1024;

/* Profile pictures are always re-encoded before they are stored: a square WebP
   no larger than AVATAR_MAX_DIMENSION px. Defaults keep a 6 MB phone photo at
   roughly 25 KB while staying sharp on retina screens. */
const AVATAR_MAX_DIMENSION = Math.min(1024, Math.max(128, parseInt(process.env.AVATAR_MAX_DIMENSION, 10) || 512));
const AVATAR_WEBP_QUALITY = Math.min(95, Math.max(40, parseInt(process.env.AVATAR_WEBP_QUALITY, 10) || 82));
const AVATAR_MAX_UPLOAD_MB = Math.min(50, Math.max(1, parseInt(process.env.AVATAR_MAX_UPLOAD_MB, 10) || 10));
const AVATAR_MAX_UPLOAD_BYTES = AVATAR_MAX_UPLOAD_MB * 1024 * 1024;
const ALLOWED_MIMES = new Set(
  [
    process.env.UPLOAD_ALLOWED_IMAGE_TYPES,
    process.env.UPLOAD_ALLOWED_VIDEO_TYPES,
    process.env.UPLOAD_ALLOWED_AUDIO_TYPES,
    process.env.UPLOAD_ALLOWED_DOCUMENT_TYPES,
  ]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

/* ---------------------------------------------------------------------------
   1. DATABASE CONNECTION
   ------------------------------------------------------------------------- */

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    dialect: 'mysql',
    dialectModule: mysql2,
    logging: NODE_ENV === 'development' ? console.log : false,
    pool: {
      max: parseInt(process.env.DB_CONNECTION_LIMIT, 10) || 20,
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
    define: {
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
      underscored: true,
      timestamps: true,
    },
  }
);

/* ---------------------------------------------------------------------------
   2. MODEL DEFINITIONS
   ------------------------------------------------------------------------- */

const db = {};

db.User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, unique: true, allowNull: false },
    fullName: { type: DataTypes.STRING(160), allowNull: false },
    email: { type: DataTypes.STRING(190), allowNull: false, unique: true, validate: { isEmail: true } },
    phone: { type: DataTypes.STRING(30), allowNull: true },
    gender: { type: DataTypes.ENUM('male', 'female', 'other', 'prefer_not_to_say'), allowNull: true },
    /* Profile photo (public/uploads/avatars) — uploaded by clicking the avatar
       on the account page. */
    avatarPath: { type: DataTypes.STRING(500), allowNull: true },
    ninEncrypted: { type: DataTypes.TEXT, allowNull: true },
    /* Optional Voter's Identification Number, stored encrypted at rest. */
    voterIdEncrypted: { type: DataTypes.TEXT, allowNull: true },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    isEmailVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
    emailVerificationToken: { type: DataTypes.STRING(128), allowNull: true },
    emailVerificationExpires: { type: DataTypes.DATE, allowNull: true },
    passwordResetToken: { type: DataTypes.STRING(128), allowNull: true },
    passwordResetExpires: { type: DataTypes.DATE, allowNull: true },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
    loginAttempts: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    lockedUntil: { type: DataTypes.DATE, allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'users' }
);

db.Administrator = sequelize.define(
  'Administrator',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, unique: true, allowNull: false },
    fullName: { type: DataTypes.STRING(160), allowNull: false },
    email: { type: DataTypes.STRING(190), allowNull: false, unique: true, validate: { isEmail: true } },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    isSuperAdmin: { type: DataTypes.BOOLEAN, defaultValue: false },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
    loginAttempts: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    lockedUntil: { type: DataTypes.DATE, allowNull: true },
    avatarPath: { type: DataTypes.STRING(500), allowNull: true },
  },
  { tableName: 'administrators' }
);

db.Role = sequelize.define(
  'Role',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    slug: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    description: { type: DataTypes.TEXT, allowNull: true },
    isSystem: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  { tableName: 'roles' }
);

db.Permission = sequelize.define(
  'Permission',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(120), allowNull: false, unique: true },
    module: { type: DataTypes.STRING(80), allowNull: false },
    action: { type: DataTypes.STRING(50), allowNull: false },
    label: { type: DataTypes.STRING(160), allowNull: false },
  },
  { tableName: 'permissions' }
);

db.AdministratorRole = sequelize.define(
  'AdministratorRole',
  { id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true } },
  { tableName: 'administrator_roles' }
);

db.RolePermission = sequelize.define(
  'RolePermission',
  { id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true } },
  { tableName: 'role_permissions' }
);

db.AdministratorPermission = sequelize.define(
  'AdministratorPermission',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    granted: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'administrator_permissions' }
);

db.SiteSetting = sequelize.define(
  'SiteSetting',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(120), allowNull: false, unique: true },
    value: { type: DataTypes.TEXT('long'), allowNull: true },
    type: { type: DataTypes.STRING(30), defaultValue: 'string' },
    group: { type: DataTypes.STRING(60), defaultValue: 'general' },
  },
  { tableName: 'site_settings' }
);

db.AboutContent = sequelize.define(
  'AboutContent',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    sectionKey: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    title: { type: DataTypes.STRING(200), allowNull: true },
    contentHtml: { type: DataTypes.TEXT('long'), allowNull: true },
    contentPlain: { type: DataTypes.TEXT('long'), allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  { tableName: 'about_content' }
);

db.ManifestoSector = sequelize.define(
  'ManifestoSector',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    slug: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    summary: { type: DataTypes.TEXT, allowNull: true },
    contentHtml: { type: DataTypes.TEXT('long'), allowNull: true },
    contentPlain: { type: DataTypes.TEXT('long'), allowNull: true },
    icon: { type: DataTypes.STRING(80), allowNull: true },
    /* Optional illustration shown on the public manifesto page. */
    imagePath: { type: DataTypes.STRING(500), allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  { tableName: 'manifesto_sectors' }
);

db.ScorecardPublication = sequelize.define(
  'ScorecardPublication',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    title: { type: DataTypes.STRING(220), allowNull: false },
    slug: { type: DataTypes.STRING(220), allowNull: false, unique: true },
    edition: { type: DataTypes.STRING(100), allowNull: true },
    description: { type: DataTypes.TEXT, allowNull: true },
    coverImagePath: { type: DataTypes.STRING(500), allowNull: true },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
    /* Tick to show this publication in the home-page scorecard teaser. */
    showOnTeaser: { type: DataTypes.BOOLEAN, defaultValue: false },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
  },
  { tableName: 'scorecard_publications' }
);

db.ScorecardPage = sequelize.define(
  'ScorecardPage',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    publicationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    pageNumber: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    title: { type: DataTypes.STRING(220), allowNull: true },
    caption: { type: DataTypes.TEXT, allowNull: true },
    descriptionHtml: { type: DataTypes.TEXT('long'), allowNull: true },
    sector: { type: DataTypes.STRING(160), allowNull: true },
    projectLocation: { type: DataTypes.STRING(200), allowNull: true },
    projectDate: { type: DataTypes.DATEONLY, allowNull: true },
    mediaType: { type: DataTypes.ENUM('image', 'video', 'document', 'none'), defaultValue: 'image' },
    mediaPath: { type: DataTypes.STRING(500), allowNull: true },
    thumbnailPath: { type: DataTypes.STRING(500), allowNull: true },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: true },
    /* Tick to show this project in the home-page scorecard teaser. */
    showOnTeaser: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  { tableName: 'scorecard_pages' }
);

/* Public conversation thread attached to a scorecard project. Administrators
   can hide an individual comment without deleting it (kept for moderation). */
db.ScorecardProjectComment = sequelize.define(
  'ScorecardProjectComment',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    projectId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    authorName: { type: DataTypes.STRING(120), allowNull: false },
    authorEmail: { type: DataTypes.STRING(190), allowNull: true },
    body: { type: DataTypes.TEXT('long'), allowNull: false },
    isHidden: { type: DataTypes.BOOLEAN, defaultValue: false },
    ipHash: { type: DataTypes.STRING(64), allowNull: true },
  },
  { tableName: 'scorecard_project_comments' }
);

db.MediaCategory = sequelize.define(
  'MediaCategory',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(120), allowNull: false, unique: true },
    slug: { type: DataTypes.STRING(120), allowNull: false, unique: true },
  },
  { tableName: 'media_categories' }
);

db.MediaItem = sequelize.define(
  'MediaItem',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, unique: true },
    title: { type: DataTypes.STRING(220), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    mediaType: {
      type: DataTypes.ENUM('image', 'video', 'audio', 'document', 'press_release', 'speech', 'interview'),
      allowNull: false,
    },
    categoryId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    filePath: { type: DataTypes.STRING(500), allowNull: true },
    thumbnailPath: { type: DataTypes.STRING(500), allowNull: true },
    externalUrl: { type: DataTypes.STRING(1000), allowNull: true },
    mimeType: { type: DataTypes.STRING(120), allowNull: true },
    fileSize: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    downloadable: { type: DataTypes.BOOLEAN, defaultValue: true },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
    publishedAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'media_items', paranoid: true }
);

db.LiveStream = sequelize.define(
  'LiveStream',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    title: { type: DataTypes.STRING(220), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    thumbnailPath: { type: DataTypes.STRING(500), allowNull: true },

    /* NEW: the YouTube video ID (11 chars). When set, the public page embeds
       https://www.youtube.com/embed/<youtubeVideoId> instead of an HLS player. */
    youtubeVideoId: { type: DataTypes.STRING(32), allowNull: true },

    status: { type: DataTypes.ENUM('scheduled', 'live', 'ended', 'archived'), defaultValue: 'scheduled' },
    scheduledAt: { type: DataTypes.DATE, allowNull: true },
    startedAt: { type: DataTypes.DATE, allowNull: true },
    endedAt: { type: DataTypes.DATE, allowNull: true },

    /* Legacy MediaMTX columns. Kept so existing rows do not break; new rows
       leave them null. */
    streamKey: { type: DataTypes.STRING(120), allowNull: true },
    playbackUrl: { type: DataTypes.STRING(1000), allowNull: true },
    recordingUrl: { type: DataTypes.STRING(1000), allowNull: true },

    isPublic: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'live_streams' }
);

/* Slideshow items for the home hero: images or silent videos with a caption. */
db.HeroSlide = sequelize.define(
  'HeroSlide',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    mediaType: { type: DataTypes.ENUM('image', 'video'), defaultValue: 'image' },
    mediaPath: { type: DataTypes.STRING(500), allowNull: false },
    caption: { type: DataTypes.STRING(160), allowNull: true },
    description: { type: DataTypes.STRING(500), allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'hero_slides' }
);

db.ContactMessage = sequelize.define(
  'ContactMessage',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    fullName: { type: DataTypes.STRING(160), allowNull: false },
    email: { type: DataTypes.STRING(190), allowNull: false, validate: { isEmail: true } },
    phone: { type: DataTypes.STRING(30), allowNull: true },
    category: { type: DataTypes.STRING(80), defaultValue: 'general' },
    subject: { type: DataTypes.STRING(220), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    ipHash: { type: DataTypes.STRING(64), allowNull: true },
    userAgent: { type: DataTypes.STRING(500), allowNull: true },
    isRead: { type: DataTypes.BOOLEAN, defaultValue: false },
    readAt: { type: DataTypes.DATE, allowNull: true },
    readByAdminId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    repliedAt: { type: DataTypes.DATE, allowNull: true },
    replyMessage: { type: DataTypes.TEXT, allowNull: true },
    turnstileVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  { tableName: 'contact_messages' }
);

db.NewsPost = sequelize.define(
  'NewsPost',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    title: { type: DataTypes.STRING(240), allowNull: false },
    slug: { type: DataTypes.STRING(240), allowNull: false, unique: true },
    excerpt: { type: DataTypes.TEXT, allowNull: true },
    contentHtml: { type: DataTypes.TEXT('long'), allowNull: true },
    contentPlain: { type: DataTypes.TEXT('long'), allowNull: true },
    featuredImagePath: { type: DataTypes.STRING(500), allowNull: true },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
    publishedAt: { type: DataTypes.DATE, allowNull: true },
    authorAdminId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  },
  { tableName: 'news_posts', paranoid: true }
);

db.CampaignEvent = sequelize.define(
  'CampaignEvent',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    title: { type: DataTypes.STRING(240), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    location: { type: DataTypes.STRING(300), allowNull: true },
    /* Optional flyer/photo shown on the public events list. */
    imagePath: { type: DataTypes.STRING(500), allowNull: true },
    startsAt: { type: DataTypes.DATE, allowNull: false },
    endsAt: { type: DataTypes.DATE, allowNull: true },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'campaign_events' }
);

/* Campaign leadership directory: state → zonal → LGA → ward → polling unit.
   `sortOrder` is the hierarchy position the administration assigns (lower = higher rank). */
db.LeadershipOfficial = sequelize.define(
  'LeadershipOfficial',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    fullName: { type: DataTypes.STRING(160), allowNull: false },
    designation: { type: DataTypes.STRING(160), allowNull: false },
    scope: { type: DataTypes.ENUM('state', 'zonal', 'lga', 'ward', 'polling_unit'), allowNull: false, defaultValue: 'state' },
    zone: { type: DataTypes.STRING(120), allowNull: true },
    lga: { type: DataTypes.STRING(160), allowNull: true },
    ward: { type: DataTypes.STRING(160), allowNull: true },
    pollingUnit: { type: DataTypes.STRING(160), allowNull: true },
    phone: { type: DataTypes.STRING(40), allowNull: true },
    email: { type: DataTypes.STRING(190), allowNull: true },
    imagePath: { type: DataTypes.STRING(500), allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'leadership_officials' }
);

/* ---------------------------------------------------------------------------
   ELECTION MANAGEMENT

   One generic `constituencies` table models the whole Nigerian electoral tree:
     state → zone → { federal, lga }   and   lga → state_constituency → ward → polling_unit
   `parentId` always points one level up, so the admin forms and the public
   filters can cascade (zone → its own LGAs, ward → its own polling units…).
   ------------------------------------------------------------------------- */
db.Constituency = sequelize.define(
  'Constituency',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    level: {
      type: DataTypes.ENUM('state', 'zone', 'federal', 'lga', 'state_constituency', 'ward', 'polling_unit'),
      allowNull: false,
    },
    parentId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    code: { type: DataTypes.STRING(60), allowNull: true },
    /* Registered voters — only meaningful for polling units (used by the
       election settings bulk editor and shown on the public results page). */
    registeredVoters: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'constituencies', indexes: [{ fields: ['level', 'parent_id'] }] }
);

/* Which administrator may submit results / incidents for which constituency. */
db.ConstituencyAgent = sequelize.define(
  'ConstituencyAgent',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    constituencyId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    administratorId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
  },
  {
    tableName: 'constituency_agents',
    indexes: [{ unique: true, fields: ['constituency_id', 'administrator_id'] }, { fields: ['administrator_id'] }],
  }
);

/* One row per polling unit (re-uploading replaces the figures and resets the
   status to `submitted`). The ancestor ids are copied in at upload time so the
   dashboards can filter/aggregate without walking the tree. */
db.ElectionResult = sequelize.define(
  'ElectionResult',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    electionId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    pollingUnitId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    wardId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateConstituencyId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    lgaId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    federalId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    zoneId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    registeredVoters: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    accreditedVoters: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    validVotes: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    rejectedVotes: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    totalVotesCast: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    partyVotes: { type: DataTypes.TEXT('long'), allowNull: true },
    resultSheetPath: { type: DataTypes.STRING(500), allowNull: true },
    comment: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.ENUM('submitted', 'verified', 'published', 'rejected'), defaultValue: 'submitted' },
    isPublished: { type: DataTypes.BOOLEAN, defaultValue: false },
    isFinal: { type: DataTypes.BOOLEAN, defaultValue: false },
    uploadedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    verifiedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    publishedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    verifiedAt: { type: DataTypes.DATE, allowNull: true },
    publishedAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'election_results',
    indexes: [
      /* The unique (election, polling unit) index is created by
         ensureElectionResultIndexes() after the safe migrations run, because
         sequelize.sync() would try to build it before election_id exists. */
      { fields: ['is_published', 'is_final'] },
      { fields: ['state_id', 'zone_id', 'lga_id'] },
      { fields: ['ward_id'] },
    ],
  }
);

/* Incidents filed by agents — the situation room watches this table (and admins
   receive an alert e-mail) as soon as anything is reported. */
db.ElectionIncident = sequelize.define(
  'ElectionIncident',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    constituencyId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    level: { type: DataTypes.STRING(40), allowNull: true },
    pollingUnitId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    wardId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateConstituencyId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    lgaId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    federalId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    zoneId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    category: {
      type: DataTypes.ENUM('violence', 'ballot_snatching', 'vote_buying', 'intimidation', 'late_materials', 'equipment_failure', 'misinformation', 'other'),
      defaultValue: 'other',
    },
    severity: { type: DataTypes.ENUM('low', 'medium', 'high', 'critical'), defaultValue: 'medium' },
    title: { type: DataTypes.STRING(200), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    photoPath: { type: DataTypes.STRING(500), allowNull: true },
    status: { type: DataTypes.ENUM('open', 'acknowledged', 'resolved'), defaultValue: 'open' },
    reportedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    acknowledgedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    resolvedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    resolvedAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'election_incidents',
    indexes: [
      { fields: ['status', 'severity'] },
      { fields: ['state_id', 'zone_id', 'lga_id'] },
    ],
  }
);

/* An election on the day (Presidential, Senatorial, State Constituency…). Several
   can run simultaneously; each keeps its own list of contested parties so agents
   only ever see the parties that are actually on that ballot. */
db.Election = sequelize.define(
  'Election',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    electionDate: { type: DataTypes.DATEONLY, allowNull: true },
    /* JSON: [{ code, name, color }] — the contested parties for this election. */
    parties: { type: DataTypes.TEXT('long'), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
  },
  { tableName: 'elections' }
);

/* The register of political parties. Elections pick from this list, so a party's
   name and colour are edited once and every result page follows. */
db.PoliticalParty = sequelize.define(
  'PoliticalParty',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    code: { type: DataTypes.STRING(20), allowNull: false, unique: true },
    color: { type: DataTypes.STRING(20), allowNull: true },
    logoPath: { type: DataTypes.STRING(500), allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'political_parties' }
);

/* Every upload is kept as an immutable submission (the comparison view diffs the
   submissions made by different agents/levels for the same polling unit). */
db.ElectionResultSubmission = sequelize.define(
  'ElectionResultSubmission',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    electionId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    pollingUnitId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    wardId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateConstituencyId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    lgaId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    federalId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    zoneId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    stateId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    level: { type: DataTypes.STRING(40), allowNull: true },
    agentId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    registeredVoters: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    accreditedVoters: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    validVotes: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    rejectedVotes: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    totalVotesCast: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    partyVotes: { type: DataTypes.TEXT('long'), allowNull: true },
    resultSheetPath: { type: DataTypes.STRING(500), allowNull: true },
    comment: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: 'election_result_submissions',
    indexes: [{ fields: ['election_id', 'polling_unit_id'] }, { fields: ['polling_unit_id'] }],
  }
);

db.Notification = sequelize.define(
  'Notification',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    adminId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    module: { type: DataTypes.STRING(80), allowNull: false },
    type: { type: DataTypes.STRING(60), allowNull: false },
    title: { type: DataTypes.STRING(240), allowNull: false },
    body: { type: DataTypes.TEXT, allowNull: true },
    link: { type: DataTypes.STRING(500), allowNull: true },
    isRead: { type: DataTypes.BOOLEAN, defaultValue: false },
    readAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'notifications' }
);

db.ModuleReadState = sequelize.define(
  'ModuleReadState',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    adminId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    module: { type: DataTypes.STRING(80), allowNull: false },
    lastViewedAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'module_read_states', indexes: [{ unique: true, fields: ['admin_id', 'module'] }] }
);

db.EmailTemplate = sequelize.define(
  'EmailTemplate',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(160), allowNull: false },
    subject: { type: DataTypes.STRING(300), allowNull: false },
    htmlBody: { type: DataTypes.TEXT('long'), allowNull: false },
    plainBody: { type: DataTypes.TEXT('long'), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'email_templates' }
);

db.AiConfiguration = sequelize.define(
  'AiConfiguration',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    assistantName: { type: DataTypes.STRING(120), defaultValue: 'Yes Fada' },
    assistantIconPath: { type: DataTypes.STRING(500), allowNull: true },
    welcomeMessage: { type: DataTypes.TEXT, allowNull: true },
    systemInstructions: { type: DataTypes.TEXT('long'), allowNull: true },
    primaryProvider: { type: DataTypes.ENUM('gemini', 'groq'), defaultValue: 'gemini' },
    geminiPrimaryModel: { type: DataTypes.STRING(120), defaultValue: 'gemini-4-hydrogen' },
    geminiFallbackModels: { type: DataTypes.STRING(500), allowNull: true },
    groqModels: { type: DataTypes.STRING(500), allowNull: true },
    webSearchEnabled: { type: DataTypes.BOOLEAN, defaultValue: false },
    isEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { tableName: 'ai_configuration' }
);

db.AiConversation = sequelize.define(
  'AiConversation',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    sessionKey: { type: DataTypes.STRING(128), allowNull: false },
    userMessage: { type: DataTypes.TEXT, allowNull: false },
    assistantReply: { type: DataTypes.TEXT('long'), allowNull: true },
    provider: { type: DataTypes.STRING(40), allowNull: true },
    modelUsed: { type: DataTypes.STRING(120), allowNull: true },
    tokensIn: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    tokensOut: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    error: { type: DataTypes.TEXT, allowNull: true },
    ipHash: { type: DataTypes.STRING(64), allowNull: true },
  },
  { tableName: 'ai_conversations' }
);

db.ActivityLog = sequelize.define(
  'ActivityLog',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    actorType: { type: DataTypes.ENUM('admin', 'user', 'system', 'public'), allowNull: false },
    actorId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    action: { type: DataTypes.STRING(120), allowNull: false },
    module: { type: DataTypes.STRING(80), allowNull: true },
    targetType: { type: DataTypes.STRING(80), allowNull: true },
    targetId: { type: DataTypes.STRING(80), allowNull: true },
    ipHash: { type: DataTypes.STRING(64), allowNull: true },
    userAgent: { type: DataTypes.STRING(500), allowNull: true },
    metaJson: { type: DataTypes.TEXT('long'), allowNull: true },
  },
  { tableName: 'activity_logs' }
);

/* ---------------------------------------------------------------------------
   3. ASSOCIATIONS
   ------------------------------------------------------------------------- */

db.ScorecardPublication.hasMany(db.ScorecardPage, { foreignKey: 'publicationId', as: 'pages', onDelete: 'CASCADE' });
db.ScorecardPage.belongsTo(db.ScorecardPublication, { foreignKey: 'publicationId', as: 'publication' });
db.ScorecardPage.hasMany(db.ScorecardProjectComment, { foreignKey: 'projectId', as: 'comments', onDelete: 'CASCADE' });
db.ScorecardProjectComment.belongsTo(db.ScorecardPage, { foreignKey: 'projectId', as: 'project' });

db.MediaCategory.hasMany(db.MediaItem, { foreignKey: 'categoryId', as: 'items' });
db.MediaItem.belongsTo(db.MediaCategory, { foreignKey: 'categoryId', as: 'category' });

db.Administrator.belongsToMany(db.Role, { through: db.AdministratorRole, foreignKey: 'administratorId', otherKey: 'roleId', as: 'roles' });
db.Role.belongsToMany(db.Administrator, { through: db.AdministratorRole, foreignKey: 'roleId', otherKey: 'administratorId', as: 'administrators' });

db.Role.belongsToMany(db.Permission, { through: db.RolePermission, foreignKey: 'roleId', otherKey: 'permissionId', as: 'permissions' });
db.Permission.belongsToMany(db.Role, { through: db.RolePermission, foreignKey: 'permissionId', otherKey: 'roleId', as: 'roles' });

db.Administrator.belongsToMany(db.Permission, { through: db.AdministratorPermission, foreignKey: 'administratorId', otherKey: 'permissionId', as: 'directPermissions' });
db.Permission.belongsToMany(db.Administrator, { through: db.AdministratorPermission, foreignKey: 'permissionId', otherKey: 'administratorId', as: 'directAdministrators' });

db.Administrator.hasMany(db.Notification, { foreignKey: 'adminId', as: 'notifications' });
db.Notification.belongsTo(db.Administrator, { foreignKey: 'adminId', as: 'admin' });

db.ContactMessage.belongsTo(db.Administrator, { foreignKey: 'readByAdminId', as: 'readBy' });
db.NewsPost.belongsTo(db.Administrator, { foreignKey: 'authorAdminId', as: 'author' });

/* ---------------------------------------------------------------------------
   4. DATABASE INITIALISATION & SAFE MIGRATION
   ------------------------------------------------------------------------- */

/* Lists the model tables that do not exist in the database yet. */
async function listMissingTables() {
  const qi = sequelize.getQueryInterface();
  let rawTables = [];
  try {
    rawTables = await qi.showAllTables();
  } catch (err) {
    console.warn('[DB] Could not list existing tables:', err.message);
    return [];
  }

  const existing = new Set(
    rawTables.map((t) => {
      if (typeof t === 'string') return t.toLowerCase();
      return String(t.tableName || t.TABLE_NAME || t.name || '').toLowerCase();
    })
  );

  const missing = [];
  for (const model of Object.values(sequelize.models)) {
    const table = model.getTableName();
    const name = typeof table === 'string' ? table : table.tableName;
    if (!existing.has(String(name).toLowerCase())) missing.push(String(name));
  }
  return missing;
}

/* Ensures every table and every seed row exists on EVERY boot:
   - missing tables are created (Sequelize emits CREATE TABLE IF NOT EXISTS with
     the model's columns, indexes and foreign keys — the same shape as the
     hand-written DDL);
   - missing columns on tables that already exist are added by
     runSafeMigrations() (additive only — nothing is ever dropped or renamed);
   - reference data (permissions, roles, site settings, email templates, media
     categories, AI config, super admin) is (re)created with findOrCreate, so a
     row that was deleted by hand comes back on the next restart. */
async function initializeDatabase() {
  await sequelize.authenticate();
  console.log('[DB] Connection established.');

  const missingBefore = await listMissingTables();
  const firstRun = missingBefore.length > 0;
  if (firstRun) console.log('[DB] Creating missing tables:', missingBefore.join(', '));

  await sequelize.sync({ alter: false, force: false });

  const missingAfter = await listMissingTables();
  if (missingAfter.length) {
    console.error('[DB] Tables still missing after sync:', missingAfter.join(', '));
    console.error('[DB] Grant the database user CREATE / ALTER / INDEX privileges and restart.');
  } else {
    console.log(`[DB] Schema verified — ${firstRun ? 'missing tables created' : 'all tables present'} (non-destructive).`);
  }

  await runSafeMigrations();
  await runSeeders(firstRun);
  await ensureElectionResultIndexes();

  console.log('[DB] Initialisation complete.');
}

async function runSeeders(firstRun) {
  if (firstRun) console.log('[SEED] Fresh or partial database detected — seeding initial data.');
  await seedPermissions();
  await seedRoles();
  await seedSuperAdmin();
  await seedDefaultSettings();
  await seedDefaultAiConfiguration();
  await repairAiModelConfig();
  await seedDefaultEmailTemplates();
  await upgradeEmailTemplates();
  await seedElectionBaseline();
  await seedDefaultMediaCategories();
  await seedDefaultManifestoSectors();
  await rebrandLegacyWordmark();
}

async function runSafeMigrations() {
  const qi = sequelize.getQueryInterface();
  const migrations = [
    { table: 'users', column: 'nin_encrypted', definition: { type: DataTypes.TEXT, allowNull: true } },
    { table: 'users', column: 'voter_id_encrypted', definition: { type: DataTypes.TEXT, allowNull: true } },
    { table: 'users', column: 'avatar_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    { table: 'administrators', column: 'avatar_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    /* Election management: registered voters per polling unit, and one result row
       per (election, polling unit) so several elections can run the same day. */
    { table: 'constituencies', column: 'registered_voters', definition: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 } },
    { table: 'election_results', column: 'election_id', definition: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true } },
    { table: 'news_posts', column: 'deleted_at', definition: { type: DataTypes.DATE, allowNull: true } },
    { table: 'media_items', column: 'deleted_at', definition: { type: DataTypes.DATE, allowNull: true } },
    { table: 'live_streams', column: 'youtube_video_id', definition: { type: DataTypes.STRING(32), allowNull: true } },
    /* Media attachments for news, manifesto, scorecard and events. */
    { table: 'news_posts', column: 'featured_image_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    { table: 'manifesto_sectors', column: 'image_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    { table: 'scorecard_publications', column: 'cover_image_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    { table: 'campaign_events', column: 'image_path', definition: { type: DataTypes.STRING(500), allowNull: true } },
    /* Scorecard teaser flags (home-page slideshow) — additive only. */
    { table: 'scorecard_publications', column: 'show_on_teaser', definition: { type: DataTypes.BOOLEAN, defaultValue: false } },
    { table: 'scorecard_pages', column: 'show_on_teaser', definition: { type: DataTypes.BOOLEAN, defaultValue: false } },
  ];

  for (const m of migrations) {
    try {
      const description = await qi.describeTable(m.table);
      if (!description[m.column]) {
        await qi.addColumn(m.table, m.column, m.definition);
        console.log(`[DB] Added column ${m.table}.${m.column}`);
      }
    } catch (err) {
      if (!/doesn't exist|Unknown table/i.test(err.message)) {
        console.warn(`[DB] Migration warning for ${m.table}.${m.column}:`, err.message);
      }
    }
  }
}

/* ---------------------------------------------------------------------------
   5. SEEDING
   ------------------------------------------------------------------------- */

async function seedPermissions() {
  const permissionDefs = [
    { module: 'dashboard', action: 'view', label: 'View dashboard overview' },
    { module: 'users', action: 'view', label: 'View users' },
    { module: 'users', action: 'edit', label: 'Edit users' },
    { module: 'users', action: 'delete', label: 'Delete users' },
    { module: 'administrators', action: 'view', label: 'View administrators' },
    { module: 'administrators', action: 'create', label: 'Create administrators' },
    { module: 'administrators', action: 'edit', label: 'Edit administrators' },
    { module: 'administrators', action: 'delete', label: 'Delete administrators' },
    { module: 'roles', action: 'view', label: 'View roles and permissions' },
    { module: 'roles', action: 'create', label: 'Create roles' },
    { module: 'roles', action: 'edit', label: 'Edit roles and permissions' },
    { module: 'roles', action: 'delete', label: 'Delete roles' },
    { module: 'about', action: 'view', label: 'View about content' },
    { module: 'about', action: 'edit', label: 'Edit about content' },
    { module: 'about', action: 'publish', label: 'Publish about content' },
    { module: 'manifesto', action: 'view', label: 'View manifesto' },
    { module: 'manifesto', action: 'create', label: 'Create manifesto sectors' },
    { module: 'manifesto', action: 'edit', label: 'Edit manifesto' },
    { module: 'manifesto', action: 'publish', label: 'Publish manifesto' },
    { module: 'manifesto', action: 'delete', label: 'Delete manifesto sectors' },
    { module: 'scorecard', action: 'view', label: 'View scorecard' },
    { module: 'scorecard', action: 'create', label: 'Create scorecard publications' },
    { module: 'scorecard', action: 'edit', label: 'Edit scorecard' },
    { module: 'scorecard', action: 'publish', label: 'Publish scorecard' },
    { module: 'scorecard', action: 'delete', label: 'Delete scorecard content' },
    { module: 'leadership', action: 'view', label: 'View leadership officials' },
    { module: 'leadership', action: 'create', label: 'Add leadership officials' },
    { module: 'leadership', action: 'edit', label: 'Edit leadership officials' },
    { module: 'leadership', action: 'delete', label: 'Delete leadership officials' },
    { module: 'leadership', action: 'publish', label: 'Publish leadership officials' },
    { module: 'election', action: 'view', label: 'View the election dashboard and situation room' },
    { module: 'election', action: 'constituencies', label: 'Manage constituency settings' },
    { module: 'election', action: 'agents', label: 'Assign agents to constituencies' },
    { module: 'election', action: 'upload', label: 'Upload results and file incidents' },
    { module: 'election', action: 'verify', label: 'Verify uploaded results' },
    { module: 'election', action: 'publish', label: 'Publish election results' },
    { module: 'election', action: 'incidents', label: 'Manage the situation room' },
    { module: 'election', action: 'settings', label: 'Configure elections, parties and registered voters' },
    { module: 'election', action: 'parties', label: 'Manage the political parties register' },
    { module: 'media', action: 'view', label: 'View media library' },
    { module: 'media', action: 'create', label: 'Upload media' },
    { module: 'media', action: 'edit', label: 'Edit media' },
    { module: 'media', action: 'publish', label: 'Publish media' },
    { module: 'media', action: 'delete', label: 'Delete media' },
    { module: 'live', action: 'view', label: 'View live streams' },
    { module: 'live', action: 'create', label: 'Create live streams' },
    { module: 'live', action: 'edit', label: 'Edit live streams' },
    { module: 'live', action: 'manage', label: 'Start/stop live broadcasts' },
    { module: 'live', action: 'delete', label: 'Delete live streams' },
    { module: 'contact_messages', action: 'view', label: 'View contact messages' },
    { module: 'contact_messages', action: 'edit', label: 'Mark messages read/replied' },
    { module: 'contact_messages', action: 'delete', label: 'Delete contact messages' },
    { module: 'news', action: 'view', label: 'View news' },
    { module: 'news', action: 'create', label: 'Create news posts' },
    { module: 'news', action: 'edit', label: 'Edit news posts' },
    { module: 'news', action: 'publish', label: 'Publish news posts' },
    { module: 'news', action: 'delete', label: 'Delete news posts' },
    { module: 'events', action: 'view', label: 'View events' },
    { module: 'events', action: 'create', label: 'Create events' },
    { module: 'events', action: 'edit', label: 'Edit events' },
    { module: 'events', action: 'publish', label: 'Publish events' },
    { module: 'events', action: 'delete', label: 'Delete events' },
    { module: 'ai', action: 'view', label: 'View AI configuration' },
    { module: 'ai', action: 'edit', label: 'Edit AI configuration' },
    { module: 'ai', action: 'manage', label: 'Manage AI providers and models' },
    { module: 'email', action: 'view', label: 'View email settings' },
    { module: 'email', action: 'edit', label: 'Edit email templates and settings' },
    { module: 'site_config', action: 'view', label: 'View site configuration' },
    { module: 'site_config', action: 'edit', label: 'Edit site configuration' },
    { module: 'social', action: 'view', label: 'View social configuration' },
    { module: 'social', action: 'edit', label: 'Edit social configuration' },
    { module: 'security', action: 'view', label: 'View security settings' },
    { module: 'security', action: 'edit', label: 'Edit security settings' },
    { module: 'logs', action: 'view', label: 'View activity logs' },
    { module: 'reports', action: 'view', label: 'View reports and analytics' },
    { module: 'profile', action: 'view', label: 'View own profile' },
    { module: 'profile', action: 'edit', label: 'Edit own profile' },
  ];

  for (const p of permissionDefs) {
    const key = `${p.module}.${p.action}`;
    await db.Permission.findOrCreate({ where: { key }, defaults: { ...p, key } });
  }
  console.log('[SEED] Permissions ready.');
}

async function seedRoles() {
  const roles = [
    { name: 'Super Admin', slug: 'super-admin', description: 'Full system access', isSystem: true },
    { name: 'Content Editor', slug: 'content-editor', description: 'Manages public website content', isSystem: true },
    { name: 'Media Manager', slug: 'media-manager', description: 'Manages media and live streams', isSystem: true },
    { name: 'Communications Officer', slug: 'communications-officer', description: 'Manages contact messages, news and events', isSystem: true },
    { name: 'Election Officer', slug: 'election-officer', description: 'Runs election-day results, agents and the situation room', isSystem: true },
    { name: 'Electoral Agent', slug: 'electoral-agent', description: 'Uploads results and incidents for an assigned jurisdiction only', isSystem: true },
  ];
  for (const r of roles) {
    await db.Role.findOrCreate({ where: { slug: r.slug }, defaults: r });
  }

  const superAdminRole = await db.Role.findOne({ where: { slug: 'super-admin' } });
  const allPerms = await db.Permission.findAll();
  if (superAdminRole && allPerms.length > 0) await superAdminRole.setPermissions(allPerms);

  const contentEditor = await db.Role.findOne({ where: { slug: 'content-editor' } });
  if (contentEditor) {
    const perms = await db.Permission.findAll({ where: { module: { [Op.in]: ['dashboard', 'about', 'manifesto', 'scorecard', 'news', 'events', 'leadership', 'profile'] } } });
    await contentEditor.setPermissions(perms);
  }

  const mediaManager = await db.Role.findOne({ where: { slug: 'media-manager' } });
  if (mediaManager) {
    const perms = await db.Permission.findAll({ where: { module: { [Op.in]: ['dashboard', 'media', 'live', 'profile'] } } });
    await mediaManager.setPermissions(perms);
  }

  const commsOfficer = await db.Role.findOne({ where: { slug: 'communications-officer' } });
  if (commsOfficer) {
    const perms = await db.Permission.findAll({ where: { module: { [Op.in]: ['dashboard', 'contact_messages', 'news', 'events', 'profile'] } } });
    await commsOfficer.setPermissions(perms);
  }

  const electionOfficer = await db.Role.findOne({ where: { slug: 'election-officer' } });
  if (electionOfficer) {
    const perms = await db.Permission.findAll({ where: { module: { [Op.in]: ['dashboard', 'election', 'profile'] } } });
    await electionOfficer.setPermissions(perms);
  }

  /* Agents only get the dashboard (their upload/incident pages) and the two
     election actions they need — never publishing or constituency management. */
  const electoralAgent = await db.Role.findOne({ where: { slug: 'electoral-agent' } });
  if (electoralAgent) {
    const perms = await db.Permission.findAll({
      where: { module: { [Op.in]: ['dashboard', 'profile'] } },
    });
    const uploadPerms = await db.Permission.findAll({
      where: { module: 'election', action: { [Op.in]: ['view', 'upload'] } },
    });
    await electoralAgent.setPermissions([...perms, ...uploadPerms]);
  }

  console.log('[SEED] Roles and role permissions ready.');
}

async function seedSuperAdmin() {
  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || '';
  const fullName = (process.env.SUPER_ADMIN_FULL_NAME || 'Super Administrator').trim();

  /* Check for an existing super admin FIRST. Once one exists the .env values are
     irrelevant, so removing them must never be able to take the site down
     (previously this threw and the whole app exited → HTTP 503 for every page). */
  const existing = await db.Administrator.findOne({
    where: email ? { email } : { isSuperAdmin: true },
    attributes: ['id', 'email'],
  });
  if (existing) {
    /* Optional, deliberate password recovery: set SUPER_ADMIN_RESET_PASSWORD=true
       in .env, restart once, and the configured SUPER_ADMIN_PASSWORD becomes the
       account password (also re-activates it and clears lockouts). Remove the
       flag afterwards so a changed password is never overwritten again. */
    const forceReset = String(process.env.SUPER_ADMIN_RESET_PASSWORD || '').toLowerCase() === 'true';
    if (forceReset && email && isValidPassword(password)) {
      existing.passwordHash = await bcrypt.hash(password, 12);
      existing.loginAttempts = 0;
      existing.lockedUntil = null;
      existing.isActive = true;
      existing.isSuperAdmin = true;
      await existing.save();
      const role = await db.Role.findOne({ where: { slug: 'super-admin' } });
      if (role) { try { await existing.addRole(role); } catch (_) { /* already linked */ } }
      console.warn('[SEED] SUPER_ADMIN_RESET_PASSWORD=true — password for', email, 'was reset from .env.');
      console.warn('[SEED] Sign in now, then REMOVE SUPER_ADMIN_RESET_PASSWORD from .env and restart.');
    } else {
      console.log('[SEED] Super Admin already exists; credentials left unchanged.');
      console.log('[SEED] (Forgotten password? set SUPER_ADMIN_RESET_PASSWORD=true in .env and restart once.)');
    }
    return;
  }

  /* No administrator exists yet. Prefer the configured credentials; if they are
     missing (or too short) generate a working account instead, so a fresh or
     hand-wiped database is never left without a way to sign in. The generated
     password is printed once, here and in stderr.log. */
  let seedEmail = email;
  let seedPassword = password;
  let generated = false;

  if (!seedEmail) {
    let host = 'localhost';
    try { host = new URL(APP_URL).hostname; } catch (_) { /* keep default */ }
    seedEmail = `superadmin@${host}`;
    generated = true;
  }
  if (!isValidPassword(seedPassword)) {
    seedPassword = `Yf!${crypto.randomBytes(9).toString('hex')}`;
    generated = true;
  }

  const passwordHash = await bcrypt.hash(seedPassword, 12);
  const admin = await db.Administrator.create({ fullName, email: seedEmail, passwordHash, isSuperAdmin: true, isActive: true });
  const superAdminRole = await db.Role.findOne({ where: { slug: 'super-admin' } });
  if (superAdminRole) await admin.addRole(superAdminRole);

  if (generated) {
    console.warn('[SEED] =============================================================');
    console.warn('[SEED] Super Admin created with GENERATED credentials — sign in and');
    console.warn('[SEED] change the password immediately:');
    console.warn(`[SEED]   URL      : ${APP_URL.replace(/\/$/, '')}/admin/login`);
    console.warn(`[SEED]   Email    : ${seedEmail}`);
    console.warn(`[SEED]   Password : ${seedPassword}`);
    console.warn('[SEED] =============================================================');
  } else {
    console.log('[SEED] Super Admin created:', seedEmail);
  }
}

/* ---------------------------------------------------------------------------
   Editable site settings — single source of truth.

   These keys are edited in the admin "Website Configuration" tab. The seeder,
   the fallback values and the public templates all read from here, so a change
   saved in the admin is immediately visible on the public site (the cache is
   invalidated whenever the config is saved).
   ------------------------------------------------------------------------- */
const DEFAULT_SITE_SETTINGS = {
  site_title: APP_NAME,
  site_tagline: 'Consolidating the Mandate. Building a Greater Benue.',
  contact_email: 'campaign@yes-father.com',
  contact_phone: '',
  campaign_office_address: '',
  /* Path of the hero portrait uploaded in Website Configuration. */
  hero_portrait: '',
  facebook_url: '',
  twitter_url: '',
  instagram_url: '',
  youtube_url: '',
  whatsapp_url: '',
  turnstile_enabled: 'true',
  registration_enabled: 'true',
  require_email_verification: 'false',
  login_max_attempts: '5',
  session_timeout_minutes: '1440',
};

const SITE_SETTING_GROUPS = {
  site_title: 'general',
  site_tagline: 'general',
  contact_email: 'contact',
  contact_phone: 'contact',
  campaign_office_address: 'contact',
  hero_portrait: 'appearance',
  facebook_url: 'social',
  twitter_url: 'social',
  instagram_url: 'social',
  youtube_url: 'social',
  whatsapp_url: 'social',
  turnstile_enabled: 'security',
  registration_enabled: 'security',
  require_email_verification: 'security',
  login_max_attempts: 'security',
  session_timeout_minutes: 'security',
};

async function seedDefaultSettings() {
  for (const [key, value] of Object.entries(DEFAULT_SITE_SETTINGS)) {
    await db.SiteSetting.findOrCreate({
      where: { key },
      defaults: { key, value, group: SITE_SETTING_GROUPS[key] || 'general' },
    });
  }
  console.log('[SEED] Default site settings ready.');
}

async function seedDefaultAiConfiguration() {
  const existing = await db.AiConfiguration.findOne();
  if (existing) return;
  await db.AiConfiguration.create({
    assistantName: 'Yes Fada',
    welcomeMessage:
      "Hello! I am Yes Fada, your campaign assistant. I can help you learn about Governor Hyacinth Alia's biography, manifesto, scorecard and public information. How can I assist you today?",
    systemInstructions:
      'You are Yes Fada, the official campaign assistant for Governor Hyacinth Alia. ' +
      'Answer accurately, respectfully and in a professional tone. ' +
      'Use only verified campaign content and clearly label external or unverified information. ' +
      'Never invent achievements, statistics, quotations, promises or news. ' +
      'When relevant, cite sources and distinguish official campaign positions from external reports. ' +
      'Politely decline abusive, harassing or misinformation requests.',
    primaryProvider: 'gemini',
    geminiPrimaryModel: PREFERRED_GEMINI_MODEL,
    geminiFallbackModels: process.env.GEMINI_FALLBACK_MODELS || 'gemini-2.0-flash,gemini-1.5-flash',
    groqModels: process.env.GROQ_MODELS || 'llama-3.3-70b-versatile',
    webSearchEnabled: false,
    isEnabled: true,
  });
  console.log('[SEED] Default AI configuration ready.');
}

/* Keeps the stored configuration usable: an empty or retired model name is
   replaced by the campaign's first-choice default, and retired fallback/Groq
   lists are cleared so the runtime discovery can fill them. */
async function repairAiModelConfig() {
  try {
    const config = await db.AiConfiguration.findOne();
    if (!config) return;
    let changed = false;

    const primary = (config.geminiPrimaryModel || '').trim();
    if (!primary || RETIRED_MODEL_PATTERN.test(primary)) {
      console.warn(`[AI] Gemini primary model "${primary || 'empty'}" is retired — using "${PREFERRED_GEMINI_MODEL}" first.`);
      config.geminiPrimaryModel = PREFERRED_GEMINI_MODEL;
      changed = true;
    }
    if (!(config.geminiFallbackModels || '').trim() || RETIRED_MODEL_PATTERN.test(config.geminiFallbackModels)) {
      config.geminiFallbackModels = PREFERRED_GEMINI_FALLBACKS;
      changed = true;
    }
    if (RETIRED_MODEL_PATTERN.test(config.groqModels || '')) {
      config.groqModels = '';
      changed = true;
    }
    if (changed) { await config.save(); console.log('[AI] AI configuration repaired.'); }
  } catch (err) {
    console.warn('[AI] Could not repair the AI configuration:', err.message);
  }
}

/* Non-blocking startup check: confirms the Gemini key works and that the
   configured model is actually offered to it. */
/* ---------------------------------------------------------------------------
   Model discovery: providers retire model names without warning, so ask the API
   which models the key may actually use and fall back through them. Cached 10 min.
   ------------------------------------------------------------------------- */
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const geminiModelCache = { at: 0, models: [] };
const groqModelCache = { at: 0, models: [] };

/* Drops non-chat models (TTS, image, audio, embeddings, AQA) and ranks the rest
   so a current fast chat model comes first. */
function rankGeminiModels(names) {
  const usable = names.filter((n) => !/tts|image|audio|embedding|imagen|veo|learnlm|vision-last|aqa/i.test(n));
  const score = (n) => {
    let s = 0;
    if (/flash/i.test(n)) s += 6;
    if (/gemini-3\./i.test(n)) s += 5;
    if (/gemini-2\.5/i.test(n)) s += 3;
    if (/lite/i.test(n)) s -= 1;
    if (/preview|exp/i.test(n)) s -= 2;
    if (/pro/i.test(n)) s -= 1;
    return s;
  };
  return usable.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
}

async function listGeminiModels(apiKey) {
  if (geminiModelCache.models.length && Date.now() - geminiModelCache.at < MODEL_CACHE_TTL_MS) {
    return geminiModelCache.models;
  }
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return [];
    const data = await resp.json();
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    const ranked = rankGeminiModels(names);
    geminiModelCache.at = Date.now();
    geminiModelCache.models = ranked;
    console.log('[AI] Discovered Gemini models:', ranked.slice(0, 6).join(', ') || '(none)');
    return ranked;
  } catch (err) {
    console.warn('[AI] Could not list Gemini models:', err.message);
    return [];
  }
}

async function listGroqModels(apiKey) {
  if (groqModelCache.models.length && Date.now() - groqModelCache.at < MODEL_CACHE_TTL_MS) {
    return groqModelCache.models;
  }
  try {
    const resp = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const names = (data.data || [])
      .map((m) => String(m.id || ''))
      .filter((id) => id && !/whisper|tts|guard|embed|orpheus|playai|rerank/i.test(id));
    groqModelCache.at = Date.now();
    groqModelCache.models = names;
    console.log('[AI] Discovered Groq models:', names.slice(0, 6).join(', ') || '(none)');
    return names;
  } catch (err) {
    console.warn('[AI] Could not list Groq models:', err.message);
    return [];
  }
}

async function probeAiProviders() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.warn('[AI] GEMINI_API_KEY is not set — the Gemini provider is unavailable.');
  } else {
    try {
      /* Warm the model cache here so the first real message never pays for a
         discovery round-trip. */
      const ranked = await listGeminiModels(key);
      if (!ranked.length) {
        console.warn('[AI] Gemini key check failed or returned no usable chat models.');
      } else {
        const config = await db.AiConfiguration.findOne().catch(() => null);
        const primary = (config && config.geminiPrimaryModel) || DEFAULT_GEMINI_MODEL;
        console.log(`[AI] Gemini reachable — ${ranked.length} chat models; configured primary "${primary}" ${ranked.includes(primary) ? 'is available' : 'is NOT available (a listed model is used instead)'}.`);
        if (!ranked.includes(primary)) console.warn(`[AI] Suggested Gemini model: ${ranked[0]}`);
      }
    } catch (err) {
      console.warn('[AI] Gemini key check could not complete:', err.message);
    }
  }
  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) {
    console.warn('[AI] GROQ_API_KEY is not set — the Groq fallback is unavailable.');
  } else {
    /* Same for Groq: discovering the account's real models up front keeps the
       fallback ladder fast and avoids 404s on retired names. */
    const ranked = await listGroqModels(groqKey).catch(() => []);
    if (ranked.length) console.log(`[AI] Groq reachable — ${ranked.length} chat models; preferred "${ranked[0]}".`);
  }
}

/* ---------------------------------------------------------------------------
   TRANSACTIONAL E-MAIL TEMPLATES

   One responsive, table-based layout with inline styles only, so Gmail, Outlook
   and Apple Mail render it identically:
     • header  — the campaign favicon (absolute URL) + the "Yes, Father" title
     • body    — white card, bold heading, centred rounded action button and
                 light-green callout panels
     • footer  — campaign name, office address, deep links and the monitored
                 campaign mailbox (replies go there, never to no-reply@)

   Bodies are stored in `email_templates`, so the administration can still edit
   the subject/body in Admin → Email Settings.
   ------------------------------------------------------------------------- */
const CAMPAIGN_EMAIL = (process.env.CAMPAIGN_EMAIL || 'campaign@yes-father.com').trim();
/* Templates a supporter or an administrator may genuinely reply to: their
   Reply-To is the monitored campaign mailbox. Pure automation (verification,
   password reset) keeps no Reply-To. */
const HUMAN_FACING_TEMPLATES = new Set([
  'welcome_supporter', 'contact_acknowledgement', 'contact_reply', 'admin_new_contact',
  'event_published', 'login_notice', 'failed_login_alert', 'password_changed',
  'election_incident_alert',
]);
const EMAIL_TEMPLATE_MARKER = '<!--yf-email-v2-->';
const EMAIL_FONT = "'Segoe UI',Helvetica,Arial,sans-serif";

/* Centred, rounded call-to-action button (bullet-proof for Outlook). */
function emailButton(href, label, tone = 'primary') {
  const background = tone === 'danger' ? '#ba0606' : '#0a6b3d';
  return ''
    + '<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:26px auto 4px;">'
    + `<tr><td align="center" bgcolor="${background}" style="border-radius:999px;">`
    + `<a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 36px;font-family:${EMAIL_FONT};font-size:16px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:999px;">${label}</a>`
    + '</td></tr></table>';
}

/* Light callout for secondary information (expiry, reference numbers, quotes). */
function emailPanel(innerHtml) {
  return ''
    + '<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:18px 0 0;">'
    + '<tr><td bgcolor="#f3fbf7" style="background:#f3fbf7;border-left:4px solid #0a6b3d;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.7;color:#2a3a31;">'
    + innerHtml
    + '</td></tr></table>';
}

/* Wraps the content in the branded header/body/footer shell. */
function emailTemplate({ heading, body }) {
  return EMAIL_TEMPLATE_MARKER
    + '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light only"><title>Yes, Father</title></head>'
    + '<body style="margin:0;padding:0;background:#eef4f0;">'
    + '<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background:#eef4f0;padding:24px 12px;"><tr><td align="center">'
    + `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 18px 40px rgba(6,61,34,.14);font-family:${EMAIL_FONT};">`
    /* ---- header: favicon + title ---- */
    + '<tr><td align="center" bgcolor="#063d22" style="background:#063d22;padding:26px 24px 22px;">'
    + '<img src="{{appUrl}}/favicon.png" alt="Yes, Father" width="60" height="60" style="display:block;margin:0 auto 12px;border:0;border-radius:14px;background:#ffffff;">'
    + `<div style="font-family:${EMAIL_FONT};font-size:22px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#ffffff;">Yes, Father</div>`
    + `<div style="margin-top:5px;font-family:${EMAIL_FONT};font-size:11px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#9fe3c0;">Campaign 2027&ndash;2031</div>`
    + '</td></tr>'
    /* ---- body ---- */
    + '<tr><td style="padding:30px 28px 10px;">'
    + `<h1 style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:21px;line-height:1.35;font-weight:800;color:#0f1a14;">${heading}</h1>`
    + `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.75;color:#2a3a31;">${body}</div>`
    + `<p style="margin:22px 0 0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.7;color:#2a3a31;">Warm regards,<br><strong>The Yes, Father Campaign Team</strong></p>`
    + '</td></tr>'
    /* ---- footer: address, deep links, monitored mailbox ---- */
    + '<tr><td bgcolor="#04231a" style="background:#04231a;padding:24px 24px 20px;text-align:center;">'
    + `<p style="margin:0 0 6px;font-family:${EMAIL_FONT};font-size:13px;font-weight:800;letter-spacing:.04em;color:#ffffff;">Yes, Father Campaign Organisation</p>`
    + `<p style="margin:0 0 12px;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:#a8c4b5;">Government House, Makurdi, Benue State, Nigeria</p>`
    + `<p style="margin:0 0 12px;font-family:${EMAIL_FONT};font-size:12px;line-height:1.9;">`
    + '<a href="{{appUrl}}/manifesto" style="color:#9fe3c0;text-decoration:none;font-weight:700;">Manifesto</a> &middot; '
    + '<a href="{{appUrl}}/scorecard" style="color:#9fe3c0;text-decoration:none;font-weight:700;">Scorecard</a> &middot; '
    + '<a href="{{appUrl}}/leadership" style="color:#9fe3c0;text-decoration:none;font-weight:700;">Leadership</a> &middot; '
    + '<a href="{{appUrl}}/media" style="color:#9fe3c0;text-decoration:none;font-weight:700;">Media</a> &middot; '
    + '<a href="{{appUrl}}/contact" style="color:#9fe3c0;text-decoration:none;font-weight:700;">Contact</a>'
    + '</p>'
    + `<p style="margin:0;font-family:${EMAIL_FONT};font-size:11px;line-height:1.7;color:#7fa18f;">You are receiving this message because you registered on the Yes, Father campaign website. Replies go straight to the campaign team: <a href="mailto:{{campaignEmail}}" style="color:#9fe3c0;text-decoration:none;font-weight:700;">{{campaignEmail}}</a>.</p>`
    + '</td></tr></table></td></tr></table></body></html>';
}

function buildDefaultEmailTemplates() {
  const templates = [
    {
      key: 'verify_email',
      name: 'Email Verification',
      subject: 'Verify your email address — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'Confirm your email address, {{fullName}}',
        body:
          '<p style="margin:0;">Thank you for joining the Yes, Father movement. Confirm this email address so we can keep you updated on the campaign, its events and its verified results.</p>'
          + emailButton('{{verifyUrl}}', 'Verify my email address')
          + emailPanel('This link expires in <strong>24 hours</strong>. If you did not create this account, please ignore this message.'),
      }),
      plainBody: 'Hello {{fullName}},\n\nConfirm your email address:\n{{verifyUrl}}\n\nThis link expires in 24 hours. If you did not create this account, ignore this message.\n\nYes, Father Campaign Team',
    },
    {
      key: 'reset_password',
      name: 'Password Reset',
      subject: 'Reset your password — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'Choose a new password',
        body:
          '<p style="margin:0;">Hello {{fullName}}, we received a request to reset the password on your Yes, Father campaign account. Use the button below to choose a new one.</p>'
          + emailButton('{{resetUrl}}', 'Reset my password')
          + emailPanel('This link expires in <strong>1 hour</strong>. If you did not request a reset, no action is needed — your password stays unchanged.'),
      }),
      plainBody: 'Hello {{fullName}},\n\nReset your password:\n{{resetUrl}}\n\nThis link expires in 1 hour. If you did not request a reset, ignore this message.\n\nYes, Father Campaign Team',
    },
    {
      key: 'contact_acknowledgement',
      name: 'Contact Message Acknowledgement',
      subject: 'We received your message — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'We have your message, {{fullName}}',
        body:
          '<p style="margin:0;">Thank you for reaching out to the Yes, Father campaign. Your message has arrived safely and a member of the team will reply as soon as possible.</p>'
          + emailPanel('<strong>Your subject:</strong> {{subject}}<br><strong>Reply to:</strong> <a href="mailto:{{campaignEmail}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">{{campaignEmail}}</a>')
          + '<p style="margin:16px 0 0;">While you wait, you can follow the campaign’s delivery record on the public scorecard.</p>'
          + emailButton('{{scorecardUrl}}', 'Open the campaign scorecard'),
      }),
      plainBody: 'Hello {{fullName}},\n\nThank you for contacting the Yes, Father campaign. Your message has been received and the team will reply shortly.\n\nYour subject: {{subject}}\nReply to: {{campaignEmail}}\nScorecard: {{scorecardUrl}}\n\nYes, Father Campaign Team',
    },
    {
      key: 'contact_reply',
      name: 'Contact Message Reply',
      subject: 'Re: {{subject}} — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'Re: {{subject}}',
        body:
          '<p style="margin:0;">Hello {{fullName}}, the campaign team has replied to your message.</p>'
          + emailPanel('{{replyMessage}}')
          + emailButton('mailto:{{campaignEmail}}', 'Continue the conversation')
          + emailPanel('<strong>Your original message:</strong><br>{{originalMessage}}'),
      }),
      plainBody: 'Hello {{fullName}},\n\nReply from the campaign team:\n{{replyMessage}}\n\nContinue the conversation: {{campaignEmail}}\n\nYour original message:\n{{originalMessage}}\n\nYes, Father Campaign Team',
    },
    {
      key: 'admin_new_contact',
      name: 'New Contact Message (Admin)',
      subject: 'New contact message: {{subject}}',
      htmlBody: emailTemplate({
        heading: 'New contact message',
        body:
          '<p style="margin:0;">A supporter has sent a message through the campaign website.</p>'
          + emailPanel('<strong>From:</strong> {{fullName}} &lt;{{email}}&gt;<br><strong>Category:</strong> {{category}}<br><strong>Subject:</strong> {{subject}}')
          + '<p style="margin:16px 0 0;"><strong>Message</strong></p><p style="margin:6px 0 0;">{{message}}</p>'
          + emailButton('{{adminContactUrl}}', 'Open the campaign inbox'),
      }),
      plainBody: 'New contact message\n\nFrom: {{fullName}} <{{email}}>\nCategory: {{category}}\nSubject: {{subject}}\n\n{{message}}\n\nInbox: {{adminContactUrl}}',
    },
    {
      key: 'welcome_supporter',
      name: 'Welcome (New Supporter)',
      subject: 'Welcome to the "Yes, Father" Movement, {{fullName}}',
      forceSubject: true,
      htmlBody: emailTemplate({
        heading: 'Welcome to the movement, {{fullName}}!',
        body:
          '<p style="margin:0;">Your supporter account is active. Thank you for standing with His Excellency, Reverend Father Dr Hyacinth Iormem Alia and the Yes, Father movement.</p>'
          + emailButton('{{loginUrl}}', 'Sign in to your account')
          + emailPanel('<strong>Make it yours:</strong> add a profile photo and keep your details current on your <a href="{{accountUrl}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">account page</a>.')
          + '<p style="margin:16px 0 0;">Follow the campaign as it happens:</p>'
          + '<p style="margin:8px 0 0;">'
          + '<a href="{{manifestoUrl}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">Manifesto</a> &middot; '
          + '<a href="{{scorecardUrl}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">Scorecard</a> &middot; '
          + '<a href="{{leadershipUrl}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">Leadership</a> &middot; '
          + '<a href="{{mediaUrl}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">Media</a>'
          + '</p>',
      }),
      plainBody: 'Welcome to the "Yes, Father" Movement, {{fullName}}!\n\nYour supporter account is active. Sign in: {{loginUrl}}\n\nComplete your profile: {{accountUrl}}\nManifesto: {{manifestoUrl}}\nScorecard: {{scorecardUrl}}\nLeadership: {{leadershipUrl}}\nMedia: {{mediaUrl}}\n\nIf you did not create this account, write to {{campaignEmail}} immediately.\n\nYes, Father Campaign Team',
    },
    {
      key: 'login_notice',
      name: 'Sign-in Notice',
      subject: 'New sign-in to your account — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'New sign-in to your account',
        body:
          '<p style="margin:0;">Hello {{fullName}}, your Yes, Father campaign account was signed in at <strong>{{loginTime}}</strong> (GMT+1) from IP address {{ipAddress}}.</p>'
          + emailButton('{{accountUrl}}', 'Review my account')
          + emailPanel('If this was not you, reset your password immediately using the link on the sign-in page and write to <a href="mailto:{{campaignEmail}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">{{campaignEmail}}</a>.'),
      }),
      plainBody: 'Hello {{fullName}},\n\nYour account was signed in at {{loginTime}} (GMT+1) from IP address {{ipAddress}}.\n\nReview your account: {{accountUrl}}\n\nIf this was not you, reset your password and contact {{campaignEmail}}.\n\nYes, Father Campaign Team',
    },
    {
      key: 'failed_login_alert',
      name: 'Failed Sign-in Alert',
      subject: 'Security alert: failed sign-in attempt — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'Security alert: failed sign-in attempt',
        body:
          '<p style="margin:0;">We recorded a failed sign-in attempt on your account at <strong>{{loginTime}}</strong> (GMT+1) from IP address {{ipAddress}}.</p>'
          + emailPanel('Failed attempts so far: <strong>{{attempts}}</strong>. {{lockNote}}')
          + emailButton('{{resetUrl}}', 'Reset my password', 'danger')
          + emailPanel('If this was not you, write to <a href="mailto:{{campaignEmail}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">{{campaignEmail}}</a> so the team can secure the account.'),
      }),
      plainBody: 'Hello {{fullName}},\n\nA failed sign-in attempt was recorded at {{loginTime}} (GMT+1) from IP address {{ipAddress}}.\n\nFailed attempts so far: {{attempts}}. {{lockNote}}\n\nReset your password: {{resetUrl}}\n\nIf this was not you, contact {{campaignEmail}}.\n\nYes, Father Campaign Team',
    },
    {
      key: 'event_published',
      name: 'Campaign Event Published',
      subject: 'New campaign event: {{eventTitle}}',
      htmlBody: emailTemplate({
        heading: 'New campaign event: {{eventTitle}}',
        body:
          '<p style="margin:0;">Hello {{fullName}}, a new campaign event has just been published and you are invited.</p>'
          + emailPanel('<strong>{{eventTitle}}</strong><br>{{eventDate}}<br>{{eventLocation}}')
          + '<p style="margin:16px 0 0;">{{eventDescription}}</p>'
          + emailButton('{{eventUrl}}', 'See the event details'),
      }),
      plainBody: 'Hello {{fullName}},\n\nA new campaign event has been published:\n\n{{eventTitle}}\n{{eventDate}}\n{{eventLocation}}\n\n{{eventDescription}}\n\nEvent details: {{eventUrl}}\n\nYes, Father Campaign Team',
    },
    {
      key: 'password_changed',
      name: 'Password Changed',
      subject: 'Your password was changed — Yes, Father Campaign',
      htmlBody: emailTemplate({
        heading: 'Your password was changed',
        body:
          '<p style="margin:0;">Hello {{fullName}}, the password on your Yes, Father campaign account was changed at <strong>{{changeTime}}</strong> (GMT+1).</p>'
          + emailButton('{{loginUrl}}', 'Sign in to your account')
          + emailPanel('If you did not make this change, reset your password immediately and write to <a href="mailto:{{campaignEmail}}" style="color:#0a6b3d;text-decoration:none;font-weight:700;">{{campaignEmail}}</a>.'),
      }),
      plainBody: 'Hello {{fullName}},\n\nYour password was changed at {{changeTime}} (GMT+1).\n\nSign in: {{loginUrl}}\n\nIf you did not make this change, reset your password and contact {{campaignEmail}}.\n\nYes, Father Campaign Team',
    },
    {
      key: 'election_incident_alert',
      name: 'Election Incident Alert (Situation Room)',
      subject: 'ALERT ({{incidentSeverity}}): {{incidentTitle}}',
      htmlBody: emailTemplate({
        heading: 'ALERT — {{incidentSeverity}} incident: {{incidentTitle}}',
        body:
          '<p style="margin:0;">A new election incident has just been reported to the situation room and needs attention now.</p>'
          + emailPanel('<strong>Place:</strong> {{incidentPlace}}<br><strong>Category:</strong> {{incidentCategory}}<br><strong>Severity:</strong> {{incidentSeverity}}')
          + '<p style="margin:16px 0 0;">{{incidentDescription}}</p>'
          + emailButton('{{incidentUrl}}', 'Open the situation room', 'danger'),
      }),
      plainBody: 'NEW ELECTION INCIDENT: {{incidentTitle}}\n\nSeverity: {{incidentSeverity}}\nCategory: {{incidentCategory}}\nPlace: {{incidentPlace}}\n\n{{incidentDescription}}\n\nSituation room: {{incidentUrl}}\n\nYes, Father Campaign Team',
    },
  ];
  return templates;
}

async function seedDefaultEmailTemplates() {
  for (const t of buildDefaultEmailTemplates()) {
    await db.EmailTemplate.findOrCreate({
      where: { key: t.key },
      defaults: { key: t.key, name: t.name, subject: t.subject, htmlBody: t.htmlBody, plainBody: t.plainBody || null },
    });
  }
  console.log('[SEED] Default email templates ready.');
}

/* Brings an existing install onto the branded layout: a stored body without the
   marker is replaced with the default design, and the welcome subject is
   normalised. Admin edits made *after* this upgrade are preserved on every
   later boot (the marker travels with the body). */
async function upgradeEmailTemplates() {
  const templates = buildDefaultEmailTemplates();
  let upgraded = 0;
  for (const t of templates) {
    const row = await db.EmailTemplate.findOne({ where: { key: t.key } });
    if (!row) continue;
    let dirty = false;
    if (!String(row.htmlBody || '').includes(EMAIL_TEMPLATE_MARKER)) {
      row.htmlBody = t.htmlBody;
      if (t.plainBody) row.plainBody = t.plainBody;
      dirty = true;
    }
    if (t.forceSubject && String(row.subject || '').trim() !== t.subject) {
      row.subject = t.subject;
      dirty = true;
    }
    if (dirty) {
      await row.save();
      upgraded += 1;
    }
  }
  if (upgraded) console.log(`[SEED] Branded e-mail layout applied to ${upgraded} template(s).`);
}

/* The electoral tree needs a root before anything can be attached to it, so the
   campaign state is seeded once. Every other level (zones, LGAs, wards, polling
   units…) is created by the administration in Constituency Settings. A default
   election is seeded too, and any result uploaded before elections existed is
   attached to it. */
async function seedElectionBaseline() {
  await db.Constituency.findOrCreate({
    where: { level: 'state', name: 'Benue State' },
    defaults: { level: 'state', name: 'Benue State', code: 'NG-BE', parentId: null, sortOrder: 0, isActive: true },
  });
  const [election] = await db.Election.findOrCreate({
    where: { name: 'General Election' },
    defaults: {
      name: 'General Election',
      description: 'Benue State general election results.',
      isActive: true,
      sortOrder: 0,
      parties: JSON.stringify(ELECTION_PARTIES),
    },
  });
  await db.ElectionResult.update({ electionId: election.id }, { where: { electionId: null } }).catch(() => 0);
  await db.ElectionResultSubmission.update({ electionId: election.id }, { where: { electionId: null } }).catch(() => 0);
  await seedPoliticalParties();
  console.log('[SEED] Election constituency tree and the default election are ready.');
}

/* The party register is seeded from the built-in list once, then maintained in
   the Political Parties tab. */
async function seedPoliticalParties() {
  for (const party of ELECTION_PARTIES) {
    await db.PoliticalParty.findOrCreate({
      where: { code: party.code },
      defaults: { code: party.code, name: party.name, color: party.color, sortOrder: ELECTION_PARTIES.indexOf(party), isActive: true },
    });
  }
  await loadPoliticalParties({ force: true });
}

/* election_results used to be unique per polling unit. It is now unique per
   (election, polling unit) — drop the legacy single-column unique index and add
   the composite one. Idempotent and safe on every boot. */
async function ensureElectionResultIndexes() {
  try {
    const [indexes] = await sequelize.query(
      "SELECT INDEX_NAME AS name, COLUMN_NAME AS col FROM INFORMATION_SCHEMA.STATISTICS "
      + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'election_results' AND NON_UNIQUE = 0"
    );
    const legacy = new Set(
      indexes.filter((row) => row.col === 'polling_unit_id' && row.name !== 'PRIMARY').map((row) => row.name)
    );
    for (const name of legacy) {
      const composite = indexes.some((row) => row.name === name && row.col !== 'polling_unit_id');
      if (composite) continue;
      await sequelize.query(`ALTER TABLE election_results DROP INDEX \`${name}\``);
      console.log(`[DB] Dropped the legacy unique index ${name} on election_results.polling_unit_id.`);
    }
  } catch (err) {
    console.warn('[DB] Could not inspect election_results indexes:', err.message);
  }
  try {
    const [composite] = await sequelize.query(
      "SELECT INDEX_NAME AS name FROM INFORMATION_SCHEMA.STATISTICS "
      + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'election_results' "
      + "AND NON_UNIQUE = 0 AND COLUMN_NAME = 'election_id'"
    );
    if (!composite.length) {
      await sequelize.query('ALTER TABLE election_results ADD UNIQUE INDEX election_results_election_pu (election_id, polling_unit_id)');
      console.log('[DB] Added the unique index election_results(election_id, polling_unit_id).');
    }
  } catch (err) {
    console.warn('[DB] Could not add the election_results composite index:', err.message);
  }
}

/* The six pillars shown on the home page are real manifesto sectors. They are
   seeded once (findOrCreate by slug) so the administration can edit them — name,
   summary, icon, image, full content, order and publish state — in
   Admin → Manifesto, and so the home cards, the manifesto page and the sector
   detail pages all read from one source. Existing rows are never overwritten. */
async function seedDefaultManifestoSectors() {
  const sectors = [
    {
      slug: 'agriculture-food-security',
      name: 'Agriculture & Food Security',
      icon: '🌾',
      summary: "Strengthening the agricultural value chain, expanding food production and supporting Benue's farmers.",
      contentHtml:
        "<p>Benue is Nigeria's food basket, and agriculture remains the backbone of its economy. The 2027–2031 plan strengthens the whole value chain so that production, processing and marketing create wealth inside the state.</p>" +
        '<h3>Commitments</h3><ul>' +
        '<li>Expand access to improved inputs, extension services and mechanisation for smallholder farmers.</li>' +
        '<li>Support agro-processing clusters so produce is processed and packaged in Benue instead of leaving the state raw.</li>' +
        '<li>Rehabilitate rural feeder roads and storage to cut post-harvest losses.</li>' +
        '<li>Strengthen farmer cooperatives and out-grower schemes with transparent off-take agreements.</li>' +
        '<li>Promote irrigation and climate-smart practices so yields depend less on rainfall.</li></ul>' +
        '<p>Each commitment is tracked on the public scorecard as projects are delivered.</p>',
    },
    {
      slug: 'education',
      name: 'Education',
      icon: '📚',
      summary: 'Investing in schools, teachers and learning outcomes for every Benue child.',
      contentHtml:
        '<p>Education is the surest route out of poverty and the foundation of a skilled workforce.</p>' +
        '<h3>Commitments</h3><ul>' +
        '<li>Rehabilitate and equip primary and secondary schools, with priority for rural communities.</li>' +
        '<li>Recruit, train and retain qualified teachers, and pay salaries and allowances on time.</li>' +
        '<li>Improve learning outcomes through teacher development, supervision and basic teaching materials.</li>' +
        '<li>Expand technical and vocational education so school leavers gain employable skills.</li>' +
        '<li>Support scholarships and bursaries for indigent but capable students.</li></ul>' +
        '<p>Progress is published on the scorecard sector by sector.</p>',
    },
    {
      slug: 'healthcare',
      name: 'Healthcare',
      icon: '🏥',
      summary: 'Accessible, affordable healthcare delivery from primary to tertiary levels.',
      contentHtml:
        '<p>Health is a public good. The plan strengthens primary care first, then links it to functioning secondary and tertiary services.</p>' +
        '<h3>Commitments</h3><ul>' +
        '<li>Upgrade primary healthcare centres with staffing, equipment and reliable drug supply.</li>' +
        '<li>Improve maternal and child health services, including antenatal and immunisation outreach.</li>' +
        '<li>Support the state health insurance scheme so households are protected from catastrophic costs.</li>' +
        '<li>Strengthen referral systems and emergency transport between rural facilities and general hospitals.</li>' +
        '<li>Invest in health workers through recruitment, training and retention incentives.</li></ul>' +
        '<p>Delivery is reported on the public scorecard.</p>',
    },

    {
      slug: 'infrastructure',
      name: 'Infrastructure',
      icon: '🛣️',
      summary: 'Roads, power and public works connecting communities across the state.',
      contentHtml:
        '<p>Good infrastructure lowers the cost of doing business, links farms to markets and makes public services reachable.</p>' +
        '<h3>Commitments</h3><ul>' +
        '<li>Complete and maintain strategic state roads and urban streets, with durable drainage.</li>' +
        '<li>Rehabilitate rural roads that connect farming communities to markets and storage.</li>' +
        '<li>Improve electricity through rural electrification and support for renewable mini-grids.</li>' +
        '<li>Provide safe water and sanitation infrastructure in towns and villages.</li>' +
        '<li>Deliver public works with open procurement and published contract information.</li></ul>' +
        '<p>Completed and ongoing works appear on the public scorecard.</p>',
    },
    {
      slug: 'security',
      name: 'Security',
      icon: '🛡️',
      summary: 'Community-based security, partnership with federal agencies and investment in safety.',
      contentHtml:
        '<p>No development can take root without safety. The plan combines community intelligence with professional, rights-respecting law enforcement.</p>' +
        '<h3>Commitments</h3><ul>' +
        '<li>Strengthen community-based security structures in partnership with traditional institutions.</li>' +
        '<li>Deepen cooperation with federal security agencies on intelligence sharing and joint operations.</li>' +
        '<li>Invest in equipment, training and welfare for state security personnel.</li>' +
        '<li>Support farmer–herder dialogue, early-warning systems and rapid response.</li>' +
        '<li>Promote transparency and accountability in the conduct of security operations.</li></ul>' +
        '<p>Public safety measures and outcomes are tracked on the scorecard.</p>',
    },
    {
      slug: 'youth-jobs',
      name: 'Youth & Jobs',
      icon: '💼',
      summary: "Skills, enterprise and employment pathways for Benue's young population.",
      contentHtml:
        '<p>A young state needs real opportunities. The plan connects skills training to enterprise finance and to actual public and private demand.</p>' +
        '<h3>Commitments</h3><ul>' +
        '<li>Expand vocational and digital skills training for young people and women.</li>' +
        '<li>Improve access to affordable finance and start-up support for micro and small enterprises.</li>' +
        '<li>Support youth-led agriculture and agro-processing businesses.</li>' +
        '<li>Create transparent public-works and internship placements.</li>' +
        '<li>Simplify business registration and levies for small businesses in the state.</li></ul>' +
        '<p>Jobs, training and enterprise programmes are reported on the scorecard.</p>',
    },
  ];

  let created = 0;
  for (let i = 0; i < sectors.length; i += 1) {
    const sector = sectors[i];
    const [, wasCreated] = await db.ManifestoSector.findOrCreate({
      where: { slug: sector.slug },
      defaults: {
        name: sector.name,
        slug: sector.slug,
        summary: sector.summary,
        contentHtml: sector.contentHtml,
        contentPlain: sanitizePlainText(sector.contentHtml, 50000),
        icon: sector.icon,
        sortOrder: i + 1,
        isPublished: true,
      },
    });
    if (wasCreated) created += 1;
  }
  console.log(`[SEED] Manifesto sectors ready (${created} new, ${sectors.length - created} existing).`);
}

/* ---------------------------------------------------------------------------
   Wordmark rebrand: the campaign is now written "Yes, Father". Rows that still
   carry the old token are updated in place — nothing else in the text is
   touched — so stored e-mail subjects/bodies and the site title follow the new
   brand even on databases seeded before the change. Safe to run on every boot.
   ------------------------------------------------------------------------- */
async function rebrandLegacyWordmark() {
  /* The tokens are assembled from parts on purpose: a future find-and-replace of
     the brand string must not be able to rewrite this query into a no-op. */
  const legacyToken = ['Yes', 'Father'].join(' ');
  const newToken = ['Yes,', 'Father'].join(' ');
  const likeToken = `%${legacyToken}%`;
  try {
    const [templates] = await sequelize.query(
      'UPDATE email_templates SET ' +
        'subject = REPLACE(subject, ?, ?), ' +
        'name = REPLACE(name, ?, ?), ' +
        'html_body = REPLACE(html_body, ?, ?) ' +
        'WHERE subject LIKE ? OR name LIKE ? OR html_body LIKE ?',
      { replacements: [legacyToken, newToken, legacyToken, newToken, legacyToken, newToken, likeToken, likeToken, likeToken] }
    );
    const [settings] = await sequelize.query(
      'UPDATE site_settings SET value = REPLACE(value, ?, ?) WHERE value LIKE ?',
      { replacements: [legacyToken, newToken, likeToken] }
    );
    const changed = Number((templates && templates.affectedRows) || 0) + Number((settings && settings.affectedRows) || 0);
    if (changed > 0) console.log(`[SEED] Rebranded ${changed} stored row(s) to "${newToken}".`);
  } catch (err) {
    console.warn('[SEED] Wordmark rebrand skipped:', err.message);
  }
}

async function seedDefaultMediaCategories() {

  const categories = ['Photographs', 'Videos', 'Audio', 'Press Releases', 'Speeches', 'Interviews', 'Campaign Documentaries', 'Publications'];
  for (const name of categories) {
    await db.MediaCategory.findOrCreate({
      where: { slug: slugify(name, { lower: true, strict: true }) },
      defaults: { name, slug: slugify(name, { lower: true, strict: true }) },
    });
  }
  console.log('[SEED] Default media categories ready.');
}

/* ---------------------------------------------------------------------------
   6. EXPRESS APP SETUP
   ------------------------------------------------------------------------- */

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

const sessionStore = new SequelizeStore({
  db: sequelize,
  tableName: 'sessions',
  checkExpirationInterval: 15 * 60 * 1000,
  expiration: SESSION_MAX_AGE_MS,
});

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://challenges.cloudflare.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        mediaSrc: ["'self'", 'https:'],
        /* YouTube embeds (public live page) and Turnstile widgets. */
        frameSrc: [
          "'self'",
          'https://challenges.cloudflare.com',
          'https://www.youtube.com',
          'https://www.youtube-nocookie.com',
        ],
        connectSrc: ["'self'", 'https:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

/* gzip/deflate every text response (HTML, CSS, JS, JSON, SVG). This is the
   single biggest win for first-load speed on a shared host. */
app.use(compression({ threshold: 1024, level: 6 }));

/* Long-lived caching for static assets. Images/fonts are immutable in practice
   and cut repeat-visit transfer to zero; HTML is never served from /public. */
const STATIC_ASSET_RE = /\.(?:woff2?|ttf|otf|eot|jpe?g|png|webp|avif|gif|svg|ico)$/i;
/* Browsers request /favicon.ico directly even when <link rel="icon"> is set, so
   answer it with the PNG icon. */
app.get(['/favicon.ico', '/favicon.png'], (req, res) => {
  const iconPath = path.join(__dirname, 'public', 'favicon.png');
  res.type('image/png');
  res.setHeader('Cache-Control', 'public, max-age=604800');
  return res.sendFile(iconPath, (err) => { if (err) res.status(404).end(); });
});

app.use(
  express.static(path.join(__dirname, 'public'), {
    maxAge: NODE_ENV === 'production' ? '30d' : 0,
    etag: true,
    setHeaders(res, filePath) {
      if (NODE_ENV === 'production' && STATIC_ASSET_RE.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000');
      }
    },
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

app.use(
  session({
    secret: SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE_MS,
    },
    name: 'yf.sid',
  })
);

app.use(flash());

/* Default view locals. They are merged into `app.locals` (used by every render)
   AND into `res.locals` before the CSRF middleware runs, so any template — in
   particular an error page rendered while the request is being rejected — always
   has the values the header/nav/chat partials expect. */
const DEFAULT_VIEW_LOCALS = {
  APP_NAME,
  APP_URL,
  APP_REVISION,
  currentPath: '/',
  csrfToken: '',
  flash: { success: [], error: [], info: [] },
  currentAdmin: null,
  currentUser: null,
  site: DEFAULT_SITE_SETTINGS,
  aiConfig: {
    assistantName: 'Yes Fada',
    assistantIconPath: DEFAULT_ASSISTANT_ICON_SRC,
    welcomeMessage: 'Hello! How can I help you?',
  },
};

Object.assign(app.locals, DEFAULT_VIEW_LOCALS);

app.use((req, res, next) => {
  Object.assign(res.locals, DEFAULT_VIEW_LOCALS, {
    currentPath: req.path,
    /* fresh objects per request: never share mutable state through app.locals */
    flash: { success: [], error: [], info: [] },
    site: { ...DEFAULT_SITE_SETTINGS },
    aiConfig: { ...DEFAULT_VIEW_LOCALS.aiConfig },
  });
  next();
});

const csrfProtection = csurf({
  cookie: { httpOnly: true, secure: NODE_ENV === 'production', sameSite: 'lax' },
});

/* Multipart bodies are parsed by multer INSIDE the route chain, so a hidden
   `_csrf` field only exists after the upload runs — validating it globally would
   always fail with EBADCSRFTOKEN (this is what broke saving the AI config).
   Those routes validate with `csrfAfterUpload` immediately after their uploader.
   To prevent bypassing CSRF merely by switching the content type, multipart
   requests are rejected (415) on every path that is not an upload endpoint. */
const MULTIPART_UPLOAD_ROUTES = [
  /^\/admin\/media$/,
  /^\/admin\/scorecard\/\d+\/page$/,
  /^\/admin\/ai-config$/,
  /^\/admin\/profile$/,
  /* content attachments (news, manifesto, scorecard covers, events) */
  /^\/admin\/news$/,
  /^\/admin\/news\/\d+\/image$/,
  /^\/admin\/manifesto$/,
  /^\/admin\/manifesto\/\d+$/,
  /^\/admin\/scorecard\/publication$/,
  /^\/admin\/scorecard\/publication\/\d+\/image$/,
  /^\/admin\/events$/,
  /^\/admin\/events\/\d+\/image$/,
  /^\/admin\/leadership$/,
  /^\/admin\/leadership\/\d+$/,
  /^\/admin\/site-config\/portrait$/,
  /^\/admin\/site-config\/hero$/,
  /^\/account\/avatar$/,
  /^\/admin\/election\/upload$/,
  /^\/admin\/election\/incidents$/,
];

app.use((req, res, next) => {
  /* Machine-to-machine endpoints: they cannot carry a CSRF token.
     - /api/mediamtx/* is guarded by MEDIAMTX_WEBHOOK_SECRET / stream keys.
     - /api/ai/chat and /api/stream/status are guarded by their own limits. */
  const exemptPaths = ['/api/ai/chat', '/api/stream/status', '/api/mediamtx/'];
  if (exemptPaths.some((p) => req.path.startsWith(p))) return next();

  if (req.is('multipart/form-data')) {
    if (!MULTIPART_UPLOAD_ROUTES.some((pattern) => pattern.test(req.path))) {
      console.warn('[SECURITY] Rejected a multipart request to a non-upload endpoint.', {
        method: req.method, url: req.originalUrl, ipHash: hashIp(req.ip),
      });
      return res.status(415).type('text/plain').send('Unsupported media type: multipart requests are only accepted on upload endpoints.');
    }
    return next(); // validated by csrfAfterUpload once multer has parsed the form
  }

  return csrfProtection(req, res, next);
});

/* Validates CSRF *after* an uploader has parsed the multipart body, and removes
   any file already written to disk when the token turns out to be invalid. */
function csrfAfterUpload(req, res, next) {
  return csrfProtection(req, res, (err) => {
    if (!err) return next();
    const files = [];
    if (req.file) files.push(req.file);
    if (Array.isArray(req.files)) files.push(...req.files);
    else if (req.files && typeof req.files === 'object') {
      Object.values(req.files).flat().forEach((f) => files.push(f));
    }
    files.forEach((f) => { try { if (f && f.path) fs.unlinkSync(f.path); } catch (_) { /* ignore */ } });
    console.warn('[SECURITY] Multipart request rejected by CSRF — uploaded file(s) removed.', {
      method: req.method, url: req.originalUrl, ipHash: hashIp(req.ip), removed: files.length,
    });
    return next(err);
  });
}

const globalLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX, 10) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests. Please try again later.',
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many authentication attempts. Please try again later.',
});

const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.CONTACT_RATE_LIMIT_MAX, 10) || 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many contact submissions. Please try again later.',
});

/* Public project-comment threads: generous but flood-proof. */
const commentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.COMMENT_RATE_LIMIT_MAX, 10) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many comments submitted. Please try again later.',
});

/* AI limiter keyed by user id when signed in, IP otherwise */
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.AI_RATE_LIMIT_MAX, 10) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.session && req.session.userId ? `user:${req.session.userId}` : `ip:${req.ip}`),
  message: 'AI assistant rate limit reached. Please try again later.',
});

/* Search suggestions: read-only and debounced client-side, but still flood-proof. */
const suggestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.SUGGEST_RATE_LIMIT_MAX, 10) || 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many searches. Please slow down a little.',
});

app.use(globalLimiter);

/* ---------------------------------------------------------------------------
   6b. SEARCH-ENGINE OPTIMISATION

   One place for the campaign's keyword set, canonical URLs, Open Graph/Twitter
   cards and schema.org JSON-LD. `buildSeoLocals()` runs for every request and
   `applySeo()` lets a route refine the title/description/image and append
   page-level structured data (Article, ItemList, BreadcrumbList…).
   ------------------------------------------------------------------------- */
const SEO_KEYWORDS = [
  'best governor in Nigeria',
  'best governor in the history of Benue State',
  'best governor Benue State',
  'Governor Hyacinth Iormem Alia',
  'Hyacinth Alia',
  'Rev Fr Hyacinth Alia',
  'Rev. Father Alia',
  'Father Alia Benue',
  'Governor of Benue State',
  'Executive Governor of Benue State',
  'Benue State governor 2027',
  'Benue governorship election 2027',
  'Alia 2027',
  'Alia re-election 2027',
  'vote Alia 2027',
  'Yes Father movement',
  'Yes, Father campaign',
  'Yes Fada',
  'divine mandate Benue',
  'consolidating the divine mandate',
  'building a greater Benue',
  'greater Benue project',
  'Benue people first',
  'APC Benue State',
  'All Progressives Congress Benue',
  'Benue State APC government',
  'Benue State government',
  'Government House Makurdi',
  'Makurdi Benue State',
  'Benue State Nigeria',
  'Benue State news',
  'Benue politics',
  'Benue campaign events',
  'Benue supporters',
  'Benue youth movement',
  'Benue students empowerment',
  'Benue women empowerment',
  'Benue youth empowerment',
  'Benue jobs and skills',
  'food basket of Nigeria',
  'Benue agriculture revolution',
  'Benue farmers support',
  'Benue education policy',
  'Benue schools renovation',
  'Benue healthcare delivery',
  'Benue hospitals upgrade',
  'Benue road infrastructure',
  'Benue rural roads',
  'Benue security and peace',
  'Benue peace building',
  'Benue development projects',
  'Benue project scorecard',
  'Benue governor achievements',
  'Alia administration achievements',
  'Hyacinth Alia biography',
  'Hyacinth Alia manifesto',
  'Benue State manifesto 2027',
  'Catholic priest governor Nigeria',
  'Benue North East senatorial district',
  'Benue North West senatorial district',
  'Benue South senatorial district',
  'Zone A Benue',
  'Zone B Benue',
  'Zone C Benue',
  'Tiv Benue',
  'Idoma Benue',
  'Otukpo Benue',
  'Gboko Benue',
  'Katsina-Ala Benue',
  'Vandeikya Benue',
  'Guma Benue',
  'Benue leadership directory',
];
const SEO_DEFAULT_DESCRIPTION =
  'Official campaign website of the Yes, Father movement — consolidating the divine mandate and building a greater Benue under His Excellency, Reverend Father Dr Hyacinth Iormem Alia, Executive Governor of Benue State.';

/* JSON for <script type="application/ld+json">: escaping "<" means a stored
   value can never terminate the script tag early. */
function jsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function seoAbsolute(pathOrUrl) {
  if (!pathOrUrl) return `${APP_URL}/favicon.png`;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${APP_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

/* The site-wide @graph: WebSite + campaign Organisation + the candidate. */
function seoSiteGraph(seo, site, tagline) {
  const sameAs = ['facebook_url', 'twitter_url', 'instagram_url', 'youtube_url', 'tiktok_url', 'whatsapp_url']
    .map((key) => (site ? site[key] : null))
    .filter((value) => typeof value === 'string' && /^https?:\/\//i.test(value));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${APP_URL}/#website`,
        url: `${APP_URL}/`,
        name: APP_NAME,
        description: SEO_DEFAULT_DESCRIPTION,
        inLanguage: 'en-NG',
        publisher: { '@id': `${APP_URL}/#organisation` },
      },
      {
        '@type': 'Organization',
        '@id': `${APP_URL}/#organisation`,
        name: 'Yes, Father Campaign Organisation',
        alternateName: ['Yes Father Movement', 'Yes, Father Campaign'],
        url: `${APP_URL}/`,
        description: tagline || SEO_DEFAULT_DESCRIPTION,
        logo: { '@type': 'ImageObject', url: `${APP_URL}/favicon.png`, width: 192, height: 192 },
        image: seo.image,
        email: CAMPAIGN_EMAIL,
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Government House',
          addressLocality: 'Makurdi',
          addressRegion: 'Benue State',
          addressCountry: 'NG',
        },
        areaServed: { '@type': 'AdministrativeArea', name: 'Benue State, Nigeria' },
        ...(sameAs.length ? { sameAs } : {}),
        member: { '@id': `${APP_URL}/#hyacinth-alia` },
      },
      {
        '@type': 'Person',
        '@id': `${APP_URL}/#hyacinth-alia`,
        name: 'Hyacinth Iormem Alia',
        alternateName: ['Rev. Fr. Hyacinth Alia', 'Father Alia', 'Gov. H.I. Alia'],
        jobTitle: 'Executive Governor of Benue State',
        honorificPrefix: 'Rev. Fr. Dr.',
        description:
          'His Excellency, Reverend Father Dr Hyacinth Iormem Alia — Executive Governor of Benue State and leader of the Yes, Father movement.',
        image: seo.image,
        url: `${APP_URL}/about`,
        worksFor: { '@type': 'GovernmentOrganization', name: 'Government of Benue State, Nigeria' },
      },
    ],
  };
}

/* Default SEO locals for the current request (also feeds the header partial). */
function buildSeoLocals(req, site) {
  const path = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
  const canonical = `${APP_URL}${path}`;
  const portrait = site && typeof site.hero_portrait === 'string' && site.hero_portrait
    ? site.hero_portrait
    : '/favicon.png';
  const noIndex = /^\/(admin|login|register|account|verify-email|forgot-password|reset-password)(\/|$)/.test(path)
    || path === '/healthz';
  const tagline = (site && site.site_tagline) || 'Consolidating the Divine Mandate. Building a Greater Benue.';
  const seo = {
    siteName: APP_NAME,
    locale: 'en_NG',
    canonical,
    url: canonical,
    image: seoAbsolute(portrait),
    imageAlt: 'Yes, Father Campaign — Governor Hyacinth Iormem Alia, Executive Governor of Benue State',
    robots: noIndex
      ? 'noindex, nofollow'
      : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    keywords: SEO_KEYWORDS.slice(),
    keywordsText: SEO_KEYWORDS.join(', '),
    title: null,
    description: null,
    type: 'website',
    jsonLd: [],
  };
  seo.jsonLd.push(jsonLd(seoSiteGraph(seo, site, tagline)));
  return seo;
}

/* Merge a route's title/description/keywords/image/structured data. */
function applySeo(res, overrides = {}) {
  if (!res || !res.locals || !res.locals.seo) return;
  const seo = res.locals.seo;
  if (overrides.title) seo.title = String(overrides.title).trim();
  if (overrides.description) {
    seo.description = String(overrides.description).replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  if (Array.isArray(overrides.keywords) && overrides.keywords.length) {
    seo.keywords = [...new Set([...seo.keywords, ...overrides.keywords.map((k) => String(k).trim()).filter(Boolean)])];
  }
  if (overrides.image) seo.image = seoAbsolute(overrides.image);
  if (overrides.type) seo.type = overrides.type;
  if (overrides.noIndex) seo.robots = 'noindex, nofollow';
  if (overrides.jsonLd) {
    (Array.isArray(overrides.jsonLd) ? overrides.jsonLd : [overrides.jsonLd]).forEach((node) => {
      if (node) seo.jsonLd.push(jsonLd(node));
    });
  }
  seo.keywordsText = seo.keywords.join(', ');
}

/* ---------------------------------------------------------------------------
   ELECTION HELPERS — levels, cascades, agent jurisdictions and aggregation
   ------------------------------------------------------------------------- */
const ELECTION_LEVELS = ['state', 'zone', 'federal', 'lga', 'state_constituency', 'ward', 'polling_unit'];
const ELECTION_LEVEL_LABELS = {
  state: 'State',
  zone: 'Senatorial Zone',
  federal: 'National Assembly Constituency',
  lga: 'LGA',
  state_constituency: 'State Constituency',
  ward: 'Ward',
  polling_unit: 'Polling Unit',
};
/* Each child level hangs off exactly one parent level (federal and lga are
   both children of a senatorial zone). */
const ELECTION_PARENT_LEVEL = {
  state: null,
  zone: 'state',
  federal: 'zone',
  lga: 'zone',
  state_constituency: 'lga',
  ward: 'state_constituency',
  polling_unit: 'ward',
};
const ELECTION_LEVEL_COLUMNS = {
  state: 'stateId',
  zone: 'zoneId',
  federal: 'federalId',
  lga: 'lgaId',
  state_constituency: 'stateConstituencyId',
  ward: 'wardId',
  polling_unit: 'pollingUnitId',
};
const ELECTION_CHILD_LEVELS = {
  state: ['zone'],
  zone: ['federal', 'lga'],
  lga: ['state_constituency'],
  state_constituency: ['ward'],
  ward: ['polling_unit'],
};
const ELECTION_INCIDENT_CATEGORIES = [
  'violence', 'ballot_snatching', 'vote_buying', 'intimidation',
  'late_materials', 'equipment_failure', 'misinformation', 'other',
];
const ELECTION_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const ELECTION_PARTIES = [
  { code: 'APC', name: 'All Progressives Congress', color: '#0a6b3d' },
  { code: 'PDP', name: "Peoples Democratic Party", color: '#c0392b' },
  { code: 'LP', name: 'Labour Party', color: '#7b1fa2' },
  { code: 'NNPP', name: 'New Nigeria Peoples Party', color: '#1976d2' },
  { code: 'SDP', name: 'Social Democratic Party', color: '#f9a825' },
  { code: 'ADC', name: 'African Democratic Congress', color: '#00897b' },
  { code: 'APGA', name: 'All Progressives Grand Alliance', color: '#5d4037' },
  { code: 'OTHERS', name: 'Other parties', color: '#78909c' },
];
const ELECTION_PARTY_CODES = ELECTION_PARTIES.map((party) => party.code);

function electionLevelLabel(level) {
  return ELECTION_LEVEL_LABELS[level] || String(level || '');
}

/* Walks up the tree: { state: row, zone: row, … } for a constituency id. */
async function constituencyChain(constituencyId) {
  const chain = {};
  let currentId = Number(constituencyId) || null;
  let guard = 0;
  while (currentId && guard < 8) {
    const row = await db.Constituency.findByPk(currentId);
    if (!row) break;
    chain[row.level] = row;
    currentId = row.parentId || null;
    guard += 1;
  }
  return chain;
}

/* Denormalised ancestor ids stored on results and incidents. */
function electionChainIds(chain) {
  return {
    stateId: chain.state ? chain.state.id : null,
    zoneId: chain.zone ? chain.zone.id : null,
    federalId: chain.federal ? chain.federal.id : null,
    lgaId: chain.lga ? chain.lga.id : null,
    stateConstituencyId: chain.state_constituency ? chain.state_constituency.id : null,
    wardId: chain.ward ? chain.ward.id : null,
    pollingUnitId: chain.polling_unit ? chain.polling_unit.id : null,
  };
}

/* Every constituency an agent may report on: the assigned nodes plus all of
   their descendants. */
async function agentConstituencyIds(adminId) {
  const assignments = await db.ConstituencyAgent.findAll({
    where: { administratorId: adminId },
    attributes: ['constituencyId'],
  });
  const ids = new Set(assignments.map((row) => row.constituencyId));
  if (!ids.size) return ids;
  let frontier = [...ids];
  let guard = 0;
  while (frontier.length && guard < 10) {
    const children = await db.Constituency.findAll({
      where: { parentId: { [Op.in]: frontier } },
      attributes: ['id'],
    });
    frontier = children.map((row) => row.id).filter((id) => !ids.has(id));
    frontier.forEach((id) => ids.add(id));
    guard += 1;
  }
  return ids;
}

/* True when the chain contains a node the agent is responsible for. */
function chainWithinJurisdiction(chain, allowedIds) {
  if (!allowedIds || !allowedIds.size) return false;
  return Object.values(chain).some((row) => allowedIds.has(row.id));
}

/* Polling units under a constituency (used for turnout/reporting progress). */
async function descendantPollingUnitIds(level, id) {
  if (!ELECTION_LEVELS.includes(level) || !id) return [];
  if (level === 'polling_unit') return [Number(id)];
  let frontier = [Number(id)];
  let currentLevel = level;
  let guard = 0;
  while (ELECTION_CHILD_LEVELS[currentLevel] && guard < 8) {
    const nextLevels = ELECTION_CHILD_LEVELS[currentLevel];
    const rows = await db.Constituency.findAll({
      where: { parentId: { [Op.in]: frontier }, level: { [Op.in]: nextLevels } },
      attributes: ['id'],
    });
    frontier = rows.map((row) => row.id);
    if (!frontier.length) return [];
    currentLevel = nextLevels[0];
    guard += 1;
  }
  return currentLevel === 'polling_unit' ? frontier : [];
}

function electionPartyVotes(raw) {
  let parsed = [];
  try { parsed = JSON.parse(raw || '[]'); } catch (_) { parsed = []; }
  if (!Array.isArray(parsed)) parsed = [];
  const map = new Map(parsed.map((row) => [String(row.party || '').toUpperCase(), Math.max(0, parseInt(row.votes, 10) || 0)]));
  return ELECTION_PARTY_CODES.map((code) => ({ party: code, votes: map.get(code) || 0 }));
}

function electionNumber(value, max = 5000000) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(parsed, max);
}

/* Every polling unit underneath an assigned constituency (agents pick from this
   short list instead of drilling through the whole cascade). */
async function pollingUnitsWithin(node) {
  if (!node) return [];
  if (node.level === 'polling_unit') return [node];
  const found = [];
  let frontier = [node.id];
  for (let depth = 0; depth < 8 && frontier.length; depth += 1) {
    const children = await db.Constituency.findAll({
      where: { parentId: { [Op.in]: frontier } },
      attributes: ['id', 'level', 'name', 'code', 'parentId', 'registeredVoters'],
    });
    children.filter((child) => child.level === 'polling_unit').forEach((child) => found.push(child));
    frontier = children.filter((child) => child.level !== 'polling_unit').map((child) => child.id);
  }
  return found.sort((a, b) => String(a.name).localeCompare(String(b.name))).slice(0, 500);
}

/* The election being viewed: an explicit ?election=<id>, otherwise the single
   active one, otherwise the oldest (the seeded default). */
async function resolveElection(requested, { allowFallback = true } = {}) {
  const id = parseInt(requested, 10);
  if (Number.isFinite(id) && id > 0) {
    const row = await db.Election.findByPk(id);
    if (row) return row;
  }
  if (!allowFallback) return null;
  const active = await db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']], limit: 1 });
  if (active.length) return active[0];
  const any = await db.Election.findAll({ order: [['id', 'ASC']], limit: 1 });
  return any.length ? any[0] : null;
}

/* Contested parties of one election, resolved against the party register so a
   renamed party or a new colour shows up everywhere immediately. */
let _politicalPartyCache = { at: 0, rows: [] };

async function loadPoliticalParties({ force = false } = {}) {
  if (!force && _politicalPartyCache.rows.length && Date.now() - _politicalPartyCache.at < 60000) {
    return _politicalPartyCache.rows;
  }
  try {
    const rows = await db.PoliticalParty.findAll({ order: [['sortOrder', 'ASC'], ['name', 'ASC']] });
    _politicalPartyCache = { at: Date.now(), rows };
    return rows;
  } catch (err) {
    console.warn('[AI] Could not load the political parties:', err.message);
    return _politicalPartyCache.rows || [];
  }
}

function politicalPartyByCode(code) {
  const wanted = String(code || '').toUpperCase();
  return (_politicalPartyCache.rows || []).find((row) => String(row.code).toUpperCase() === wanted) || null;
}

/* Every party the administration has registered (active ones first). */
function allElectionParties({ includeInactive = false } = {}) {
  const rows = (_politicalPartyCache.rows || []).filter((row) => includeInactive || row.isActive);
  if (!rows.length) return ELECTION_PARTIES.map((party) => ({ ...party }));
  return rows.map((row) => ({
    code: String(row.code).toUpperCase(),
    name: row.name,
    color: /^#[0-9a-f]{6}$/i.test(String(row.color || '')) ? row.color : '#78909c',
    logoPath: row.logoPath || null,
  }));
}

function electionParties(election) {
  if (!election || !election.parties) return allElectionParties();
  let stored = [];
  try {
    const parsed = JSON.parse(election.parties);
    if (Array.isArray(parsed)) {
      stored = parsed
        .map((party) => (typeof party === 'string' ? party : party && party.code))
        .filter(Boolean)
        .map((code) => String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10));
    }
  } catch (_) { stored = []; }
  stored = [...new Set(stored)].filter(Boolean);
  if (!stored.length) return allElectionParties();
  return stored.map((code) => {
    const row = politicalPartyByCode(code);
    if (row) {
      return {
        code: String(row.code).toUpperCase(),
        name: row.name,
        color: /^#[0-9a-f]{6}$/i.test(String(row.color || '')) ? row.color : '#78909c',
      };
    }
    const builtin = ELECTION_PARTIES.find((party) => party.code === code);
    return builtin ? { ...builtin } : { code, name: code, color: '#78909c' };
  });
}

/* The deepest constituency an agent covers (used to preselect their place). */
async function agentPrimaryAssignment(adminId) {
  const links = await db.ConstituencyAgent.findAll({
    where: { administratorId: adminId },
    attributes: ['constituencyId'],
    limit: 100,
  });
  if (!links.length) return null;
  const rows = await db.Constituency.findAll({ where: { id: { [Op.in]: links.map((row) => row.constituencyId) } } });
  const order = ['polling_unit', 'ward', 'state_constituency', 'lga', 'federal', 'zone', 'state'];
  rows.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  const primary = rows[0] || null;
  if (!primary) return null;
  return {
    constituency: primary,
    level: primary.level,
    chain: await constituencyChain(primary.id),
    count: links.length,
  };
}

/* Keeps a supporter's optional admin access in sync with the roles granted in
   the Users tab: an Administrator row is created/updated with the same e-mail
   and password hash, and an Electoral Agent must cover a chosen area. */
async function syncUserAdministrator(user, roleIds = [], constituencyId = null) {
  const email = String(user.email || '').toLowerCase();
  const ids = [...new Set((Array.isArray(roleIds) ? roleIds : [roleIds])
    .map((id) => parseInt(id, 10))
    .filter((id) => Number.isFinite(id) && id > 0))];
  let admin = await db.Administrator.findOne({ where: { email } });

  if (!ids.length) {
    if (admin && !admin.isSuperAdmin) {
      await admin.setRoles([]);
      await db.ConstituencyAgent.destroy({ where: { administratorId: admin.id } });
      admin.isActive = false;
      await admin.save();
    }
    return { admin: null, roles: [], isAgent: false, needsArea: false };
  }

  const roles = await db.Role.findAll({ where: { id: { [Op.in]: ids } } });
  if (!admin) {
    admin = await db.Administrator.create({
      fullName: user.fullName,
      email,
      passwordHash: user.passwordHash,
      isSuperAdmin: false,
      isActive: true,
    });
  } else {
    admin.fullName = user.fullName;
    admin.passwordHash = user.passwordHash;
    admin.isActive = true;
    await admin.save();
  }
  await admin.setRoles(roles);

  const isAgent = roles.some((role) => role.slug === 'electoral-agent');
  await db.ConstituencyAgent.destroy({ where: { administratorId: admin.id } });
  let assigned = false;
  if (isAgent && constituencyId) {
    const target = await db.Constituency.findByPk(constituencyId);
    if (target) {
      await db.ConstituencyAgent.create({ constituencyId: target.id, administratorId: admin.id });
      assigned = true;
    }
  }
  return { admin, roles, isAgent, needsArea: isAgent && !assigned };
}

/* Public results: filters published rows of one election, aggregates totals and
   resolves the polling-unit / ward / LGA / zone names for display. */
async function buildElectionResults(filters = {}, { mode = 'live', search = '', electionId = null } = {}) {
  const where = { isPublished: true, status: 'published', isFinal: mode === 'past' };
  if (electionId) where.electionId = electionId;
  Object.entries(filters).forEach(([level, id]) => {
    const column = ELECTION_LEVEL_COLUMNS[level];
    if (column) where[column] = id;
  });
  const rows = await db.ElectionResult.findAll({
    where,
    order: [['publishedAt', 'DESC'], ['id', 'DESC']],
    limit: 500,
  });

  const needed = new Set();
  rows.forEach((row) => {
    [row.pollingUnitId, row.wardId, row.lgaId, row.zoneId, row.stateConstituencyId].forEach((id) => {
      if (id) needed.add(id);
    });
  });
  const names = new Map();
  if (needed.size) {
    const list = await db.Constituency.findAll({
      where: { id: { [Op.in]: [...needed] } },
      attributes: ['id', 'name'],
    });
    list.forEach((row) => names.set(row.id, row.name));
  }
  const nameOf = (id) => (id && names.get(id) ? names.get(id) : '');

  const tokens = String(search || '').toLowerCase().split(/\s+/).filter(Boolean);
  const display = rows.map((row) => {
    const votes = electionPartyVotes(row.partyVotes);
    const total = votes.reduce((sum, item) => sum + item.votes, 0);
    const leading = votes.slice().sort((a, b) => b.votes - a.votes)[0];
    const pollingUnit = nameOf(row.pollingUnitId);
    const ward = nameOf(row.wardId);
    const lga = nameOf(row.lgaId);
    const zone = nameOf(row.zoneId);
    return {
      id: row.id,
      pollingUnit,
      ward,
      lga,
      zone,
      registeredVoters: row.registeredVoters || 0,
      accreditedVoters: row.accreditedVoters || 0,
      validVotes: row.validVotes || 0,
      rejectedVotes: row.rejectedVotes || 0,
      totalVotesCast: row.totalVotesCast || 0,
      total,
      votes,
      leadingParty: leading && leading.votes > 0 ? leading.party : '—',
      leadingVotes: leading ? leading.votes : 0,
      resultSheetPath: row.resultSheetPath,
      comment: row.comment,
      publishedAt: row.publishedAt,
      isFinal: row.isFinal,
      haystack: [pollingUnit, ward, lga, zone].join(' ').toLowerCase(),
    };
  });

  const filtered = tokens.length ? display.filter((row) => tokens.every((token) => row.haystack.includes(token))) : display;

  const totals = filtered.reduce((acc, row) => {
    acc.registered += row.registeredVoters;
    acc.accredited += row.accreditedVoters;
    acc.valid += row.validVotes;
    acc.rejected += row.rejectedVotes;
    acc.cast += row.totalVotesCast;
    row.votes.forEach((vote) => { acc.parties[vote.party] = (acc.parties[vote.party] || 0) + vote.votes; });
    return acc;
  }, { registered: 0, accredited: 0, valid: 0, rejected: 0, cast: 0, parties: {} });

  const partyTotals = ELECTION_PARTIES
    .map((party) => ({ ...party, votes: totals.parties[party.code] || 0 }))
    .sort((a, b) => b.votes - a.votes);
  const totalPartyVotes = partyTotals.reduce((sum, party) => sum + party.votes, 0);
  partyTotals.forEach((party) => {
    party.share = totalPartyVotes ? Math.round((party.votes / totalPartyVotes) * 1000) / 10 : 0;
  });
  const leader = partyTotals[0] && partyTotals[0].votes > 0 ? partyTotals[0] : null;
  const runnerUp = partyTotals[1] && partyTotals[1].votes > 0 ? partyTotals[1] : null;

  const deepest = ELECTION_LEVELS.slice().reverse().find((level) => filters[level]);
  let scopePUs = 0;
  if (deepest) {
    scopePUs = (await descendantPollingUnitIds(deepest, filters[deepest])).length;
  } else {
    scopePUs = await db.Constituency.count({ where: { level: 'polling_unit' } });
  }
  const reported = filtered.length;
  const latest = filtered.reduce((max, row) => {
    const value = row.publishedAt ? new Date(row.publishedAt).getTime() : 0;
    return value > max ? value : max;
  }, 0);

  return {
    rows: filtered.slice(0, 200),
    totals,
    partyTotals: partyTotals.filter((party) => party.votes > 0),
    leader,
    runnerUp,
    margin: leader && runnerUp ? leader.votes - runnerUp.votes : (leader ? leader.votes : 0),
    turnout: totals.registered ? Math.round((totals.accredited / totals.registered) * 1000) / 10 : 0,
    validRate: totals.cast ? Math.round((totals.valid / totals.cast) * 1000) / 10 : 0,
    reported,
    scopePUs,
    progress: scopePUs ? Math.min(100, Math.round((reported / scopePUs) * 1000) / 10) : 0,
    totalRows: filtered.length,
    updatedAt: latest ? new Date(latest).toISOString() : null,
    mode,
  };
}

/* Root states for the first select of every cascade. */
async function electionStates() {
  return db.Constituency.findAll({
    where: { level: 'state', isActive: true },
    order: [['sortOrder', 'ASC'], ['name', 'ASC']],
    attributes: ['id', 'name'],
  });
}

/* Options for every level of a filter cascade, pre-selected from the query so
   the server-rendered form matches the filters; the browser keeps them in sync
   afterwards through /api/election/children. */
async function electionFilterOptions(filters = {}) {
  const children = async (level, parentId) => (parentId
    ? db.Constituency.findAll({
      where: { parentId, level, isActive: true },
      order: [['sortOrder', 'ASC'], ['name', 'ASC']],
      attributes: ['id', 'name', 'code'],
      limit: 2000,
    })
    : []);
  const [states, zones, federal, lgas, stateConstituencies, wards, pollingUnits] = await Promise.all([
    electionStates(),
    children('zone', filters.state),
    children('federal', filters.zone),
    children('lga', filters.zone),
    children('state_constituency', filters.lga),
    children('ward', filters.state_constituency),
    children('polling_unit', filters.ward),
  ]);
  return {
    state: states,
    zone: zones,
    federal,
    lga: lgas,
    state_constituency: stateConstituencies,
    ward: wards,
    polling_unit: pollingUnits,
  };
}

/* Reads the seven cascade values from a query string / form body into ids. */
function electionFilterIds(source = {}) {
  const ids = {};
  ELECTION_LEVELS.forEach((level) => {
    const raw = source[level];
    const value = parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
    if (Number.isFinite(value) && value > 0) ids[level] = value;
  });
  return ids;
}


app.use(async (req, res, next) => {
  res.locals.APP_NAME = APP_NAME;
  res.locals.APP_URL = APP_URL;
  res.locals.APP_REVISION = APP_REVISION;
  res.locals.currentPath = req.path;
  res.locals.csrfToken = req.csrfToken ? req.csrfToken() : '';
  res.locals.site = await getSiteSettings();
  res.locals.seo = buildSeoLocals(req, res.locals.site);
  res.locals.flash = {
    success: req.flash('success'),
    error: req.flash('error'),
    info: req.flash('info'),
  };
  res.locals.currentAdmin = req.session.adminId
    ? await db.Administrator.findByPk(req.session.adminId, {
        attributes: { exclude: ['passwordHash'] },
        include: [{ model: db.Role, as: 'roles' }],
      })
    : null;
  res.locals.currentUser = req.session.userId
    ? await db.User.findByPk(req.session.userId, {
        attributes: { exclude: ['passwordHash', 'ninEncrypted', 'emailVerificationToken', 'passwordResetToken'] },
      })
    : null;

  /* Which admin modules the signed-in administrator may see (drives the sidebar
     so each user only gets the features their role(s) permit). */
  res.locals.adminModuleAccess = null;
  if (res.locals.currentAdmin && req.path.startsWith('/admin')) {
    try {
      const keys = await getAdminPermissions(res.locals.currentAdmin);
      res.locals.adminModuleAccess = new Set(Array.from(keys).map((key) => String(key).split('.')[0]));
    } catch (_) {
      res.locals.adminModuleAccess = null;
    }
  }

  try {
    const aiConfig = await db.AiConfiguration.findOne({ where: { isEnabled: true } });
    res.locals.aiConfig = aiConfig
      ? {
          assistantName: aiConfig.assistantName,
          assistantIconPath: aiConfig.assistantIconPath || DEFAULT_ASSISTANT_ICON_SRC,
          welcomeMessage: aiConfig.welcomeMessage,
        }
      : { assistantName: 'Yes Fada', assistantIconPath: DEFAULT_ASSISTANT_ICON_SRC, welcomeMessage: 'Hello! How can I help you?' };
  } catch (_) {
    res.locals.aiConfig = { assistantName: 'Yes Fada', assistantIconPath: DEFAULT_ASSISTANT_ICON_SRC, welcomeMessage: 'Hello! How can I help you?' };
  }
  next();
});

/* ---------------------------------------------------------------------------
   7. HELPERS
   ------------------------------------------------------------------------- */

function hashIp(ip) {
  return crypto.createHash('sha256').update(String(ip || '')).digest('hex');
}

/* Masks an email for logs: "superadmin@example.com" -> "su********@example.com".
   Enough to spot a typo without writing the full address to stderr.log. */
function maskEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.indexOf('@');
  if (at < 0) return value ? '(not an email)' : '(empty)';
  const name = value.slice(0, at);
  const domain = value.slice(at);
  const keep = name.slice(0, Math.min(2, name.length));
  return `${keep}${'*'.repeat(Math.max(1, name.length - keep.length))}${domain}`;
}

function encryptSensitive(value) {
  if (!value) return null;
  const key = crypto.createHash('sha256').update(SESSION_SECRET).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decryptSensitive(payload) {
  if (!payload) return null;
  try {
    const buf = Buffer.from(payload, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const key = crypto.createHash('sha256').update(SESSION_SECRET).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

function sanitizePlainText(input, maxLen = 5000) {
  if (typeof input !== 'string') return '';
  return input.replace(/<[^>]*>/g, '').trim().slice(0, maxLen);
}

function sanitizeHtmlBasic(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/on\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/on\w+\s*=\s*'[^']*'/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '');
}

/* -------------------------------------------------------------------------
   Site setting accessors used at request time by security-sensitive routes.
   Cached per-request via a WeakMap keyed by the request object, so multiple
   guards in the same handler do not issue duplicate queries.
   ------------------------------------------------------------------------- */

const _settingCache = new WeakMap();

async function getSetting(req, key, fallback = null) {
  try {
    let cache = _settingCache.get(req);
    if (!cache) { cache = new Map(); _settingCache.set(req, cache); }
    if (cache.has(key)) return cache.get(key);
    const row = await db.SiteSetting.findOne({ where: { key } });
    const value = row ? row.value : fallback;
    cache.set(key, value);
    return value;
  } catch (_) {
    return fallback;
  }
}

async function getBoolSetting(req, key, fallback = false) {
  const v = await getSetting(req, key);
  if (v === null || v === undefined || v === '') return fallback;
  return String(v).toLowerCase() === 'true';
}

/* ---------------------------------------------------------------------------
   Public site settings: loaded once per request (briefly cached) and exposed to
   every template as `site`, so edits made in Website Configuration show up on
   the public pages instead of the hard-coded defaults.
   ------------------------------------------------------------------------- */
const SITE_SETTINGS_TTL_MS = 30 * 1000;
let siteSettingsCache = { at: 0, values: null };

async function getSiteSettings(force = false) {
  const now = Date.now();
  if (!force && siteSettingsCache.values && now - siteSettingsCache.at < SITE_SETTINGS_TTL_MS) {
    return siteSettingsCache.values;
  }
  try {
    const rows = await db.SiteSetting.findAll({ attributes: ['key', 'value'] });
    const values = { ...DEFAULT_SITE_SETTINGS };
    for (const row of rows) {
      if (row.value !== null && row.value !== undefined) values[row.key] = row.value;
    }
    siteSettingsCache = { at: now, values };
    return values;
  } catch (err) {
    console.warn('[SETTINGS] Could not load site settings, using defaults:', err.message);
    return siteSettingsCache.values || { ...DEFAULT_SITE_SETTINGS };
  }
}

function invalidateSiteSettings() {
  siteSettingsCache = { at: 0, values: null };
}

function makeToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

async function verifyTurnstile(token, remoteIp, options = {}) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  const secretConfigured = !!(secret && secret.length > 0);

  /* Effective enabled state: the caller's explicit override wins; otherwise
     fall back to "is a secret configured?". */
  const enabled = options.enabled !== undefined ? options.enabled : secretConfigured;

  /* If the admin has disabled Turnstile, or if no secret is configured,
     verification is not applicable — allow the request through. */
  if (!enabled || !secretConfigured) return true;

  if (!token) {
    /* No token means the widget never rendered (CSP, missing/incorrect site key,
       or a hostname that is not allowed on the Turnstile widget). Log it so the
       real cause shows up in stderr.log instead of a silent form rejection. */
    console.error('[TURNSTILE] No token submitted — the widget did not render or was blocked. Rejecting the request.', {
      enabled,
      siteKeyConfigured: (process.env.TURNSTILE_SITE_KEY || '').trim().length > 0,
      remoteIp: remoteIp || null,
    });
    return false;
  }

  try {
    const params = new URLSearchParams();
    params.append('secret', secret);
    params.append('response', token);
    if (remoteIp) params.append('remoteip', remoteIp);

    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const data = await resp.json();

    if (!data.success) {
      /* Cloudflare's error codes name the exact problem, e.g. invalid-input-secret
         (wrong secret key), invalid-input-response (expired/reused token) or a
         hostname that is not allowed on the widget. */
      console.error('[TURNSTILE] Verification rejected by Cloudflare', {
        errorCodes: data['error-codes'] || [],
        hostname: data.hostname || null,
        action: data.action || null,
        remoteIp: remoteIp || null,
      });
      return false;
    }

    return true;
  } catch (err) {
    console.error('[TURNSTILE] Verification request failed:', err.message);
    return false;
  }
}

function createMailTransport() {
  /* Only the host is mandatory: a local mail catcher (Mailpit/MailHog on
     127.0.0.1:1025) accepts mail without authentication. SMTP_PASSWORD is the
     documented name; SMTP_PASS is accepted as a legacy alias. */
  if (!process.env.SMTP_HOST) return null;
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '';
  const options = {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
    connectionTimeout: 10000,
  };
  if (user && pass) options.auth = { user, pass };
  return nodemailer.createTransport(options);
}

/* SMTP health-check helper — used by Email Settings page */
async function verifySmtpConnection() {
  const transport = createMailTransport();
  if (!transport) return { ok: false, reason: 'SMTP not configured (missing host/user/password).' };
  try {
    await transport.verify();
    return { ok: true, reason: 'SMTP connection verified successfully.' };
  } catch (err) {
    return { ok: false, reason: err.message || 'SMTP verification failed.' };
  }
}

async function sendTemplatedEmail(templateKey, to, variables = {}) {
  const transport = createMailTransport();
  if (!transport) {
    console.warn('[EMAIL] SMTP not configured; skipping email:', templateKey);
    return false;
  }
  const template = await db.EmailTemplate.findOne({ where: { key: templateKey, isActive: true } });
  if (!template) {
    console.warn('[EMAIL] Template not found or inactive:', templateKey);
    return false;
  }
  /* Every template gets the campaign URLs/mailboxes, so links are always
     absolute and point at a real page (never a bare domain). */
  const vars = mailVariables(variables);
  const replaceVars = (str) =>
    String(str || '').replace(/{{\s*(\w+)\s*}}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
  try {
    const fromAddress = (process.env.MAIL_FROM_ADDRESS || process.env.SMTP_USER || 'no-reply@localhost').trim();
    const mail = {
      from: `"${process.env.MAIL_FROM_NAME || 'Yes, Father Campaign'}" <${fromAddress}>`,
      to,
      subject: replaceVars(template.subject),
      html: replaceVars(template.htmlBody),
      text: template.plainBody ? replaceVars(template.plainBody) : undefined,
    };
    /* no-reply@ only *sends*: anything a human might answer is routed to the
       monitored campaign mailbox. */
    if (HUMAN_FACING_TEMPLATES.has(templateKey)) {
      mail.replyTo = `"Yes, Father Campaign" <${CAMPAIGN_EMAIL}>`;
    }
    await transport.sendMail(mail);
    return true;
  } catch (err) {
    console.error('[EMAIL] Send failed:', err.message);
    return false;
  }
}

/* ---------------------------------------------------------------------------
   Transactional e-mail helpers shared by the auth and events routes.
   Nigeria is GMT+1 all year, so every timestamp in an e-mail is rendered with
   the Africa/Lagos zone.
   ------------------------------------------------------------------------- */
function campaignTime(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date(date));
  } catch (_) {
    return new Date(date).toISOString();
  }
}

function mailVariables(extra = {}) {
  return {
    appUrl: APP_URL,
    loginUrl: `${APP_URL}/login`,
    registerUrl: `${APP_URL}/register`,
    accountUrl: `${APP_URL}/account`,
    resetUrl: `${APP_URL}/forgot-password`,
    aboutUrl: `${APP_URL}/about`,
    manifestoUrl: `${APP_URL}/manifesto`,
    scorecardUrl: `${APP_URL}/scorecard`,
    leadershipUrl: `${APP_URL}/leadership`,
    mediaUrl: `${APP_URL}/media`,
    contactUrl: `${APP_URL}/contact`,
    eventsUrl: `${APP_URL}/#events`,
    adminContactUrl: `${APP_URL}/admin/contact-messages`,
    campaignEmail: CAMPAIGN_EMAIL,
    /* Legacy alias — templates that still say {{supportEmail}} must never show
       the no-reply sending address, so it points at the campaign mailbox. */
    supportEmail: CAMPAIGN_EMAIL,
    ...extra,
  };
}

/* Warn at boot when a remote SMTP host has no credentials — the most common
   cause of "mail silently never arrives" after switching providers. */
function warnAboutSmtpCredentials() {
  const host = process.env.SMTP_HOST || '';
  const isLocal = /^(127\.0\.0\.1|localhost|::1)$/i.test(host);
  const hasAuth = Boolean((process.env.SMTP_USER || '').trim() && (process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '').trim());
  if (host && !isLocal && !hasAuth) {
    console.warn('[EMAIL] SMTP_HOST points at a remote server but SMTP_USER/SMTP_PASSWORD are empty — most providers (including yes-father.com:465) reject unauthenticated mail.');
  }
}

/* Announces a newly published campaign event to every active supporter. Runs in
   the background (never blocks the admin request) and is guarded so two rapid
   publishes cannot start overlapping mail runs. */
let eventAnnouncementRunning = false;
async function announceEventToUsers(event) {
  if (!event) return 0;
  if (eventAnnouncementRunning) {
    console.log('[EMAIL] Event announcement already in progress; skipping this one.');
    return 0;
  }
  eventAnnouncementRunning = true;
  try {
    const users = await db.User.findAll({
      where: { isActive: true },
      attributes: ['email', 'fullName'],
      order: [['id', 'ASC']],
      limit: 2000,
    });
    if (!users.length) return 0;
    const eventDate = `${campaignTime(event.startsAt)} (GMT+1)`;
    let sent = 0;
    for (const user of users) {
      const ok = await sendTemplatedEmail('event_published', user.email, mailVariables({
        fullName: user.fullName || 'Supporter',
        eventTitle: event.title,
        eventDate,
        eventLocation: event.location || 'Venue to be announced',
        eventDescription: event.description || '',
        eventUrl: `${APP_URL}/#events`,
      }));
      if (ok) sent += 1;
    }
    console.log(`[EMAIL] Event "${event.title}" announced to ${sent}/${users.length} supporter(s).`);
    return sent;
  } catch (err) {
    console.warn('[EMAIL] Event announcement failed:', err.message);
    return 0;
  } finally {
    eventAnnouncementRunning = false;
  }
}

async function getAdminPermissions(admin) {
  if (!admin) return new Set();
  if (admin.isSuperAdmin) {
    const all = await db.Permission.findAll();
    return new Set(all.map((p) => p.key));
  }
  const rolePerms = new Set();
  if (admin.roles && admin.roles.length > 0) {
    for (const role of admin.roles) {
      const perms = await role.getPermissions();
      perms.forEach((p) => rolePerms.add(p.key));
    }
  }
  const direct = await admin.getDirectPermissions();
  direct.forEach((p) => rolePerms.add(p.key));
  return rolePerms;
}

async function adminHasPermission(admin, permissionKey) {
  if (!admin) return false;
  if (admin.isSuperAdmin) return true;
  const perms = await getAdminPermissions(admin);
  return perms.has(permissionKey);
}

async function requireAdmin(req, res, next) {
  if (!req.session.adminId) {
    req.flash('error', 'Please sign in as an administrator.');
    return res.redirect('/admin/login');
  }
  const admin = await db.Administrator.findByPk(req.session.adminId, { include: [{ model: db.Role, as: 'roles' }] });
  if (!admin || !admin.isActive) {
    req.session.destroy(() => {});
    return res.redirect('/admin/login');
  }
  req.admin = admin;
  next();
}

function requirePermission(permissionKey) {
  return async (req, res, next) => {
    if (!req.admin) return res.redirect('/admin/login');
    const allowed = await adminHasPermission(req.admin, permissionKey);
    if (!allowed) {
      req.flash('error', 'You do not have permission to access that module.');
      return res.status(403).render('errors/500', {
        title: 'Forbidden',
        message: 'You do not have permission to access this resource.',
        error: null,
      });
    }
    next();
  };
}

async function requireUser(req, res, next) {
  if (!req.session.userId) {
    req.flash('error', 'Please sign in to continue.');
    return res.redirect('/login');
  }
  const user = await db.User.findByPk(req.session.userId);
  if (!user || !user.isActive) {
    req.session.destroy(() => {});
    return res.redirect('/login');
  }
  req.user = user;
  next();
}

/* -------- Upload configuration -------- */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let dest = MEDIA_UPLOAD_DIR;
    if (req.uploadTarget === 'scorecard') dest = SCORECARD_UPLOAD_DIR;
    if (req.uploadTarget === 'avatar') dest = AVATAR_UPLOAD_DIR;
    if (req.uploadTarget === 'assistant') dest = ASSISTANT_UPLOAD_DIR;
    if (req.uploadTarget === 'content') dest = CONTENT_UPLOAD_DIR;
    if (req.uploadTarget === 'hero') dest = HERO_UPLOAD_DIR;
    if (req.uploadTarget === 'results') dest = RESULTS_UPLOAD_DIR;
    cb(null, dest);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
    const base = slugify(path.basename(file.originalname, ext), { lower: true, strict: true }).slice(0, 60);
    cb(null, `${Date.now()}-${uuidv4().slice(0, 8)}-${base || 'file'}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: UPLOAD_MAX_SIZE_BYTES },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIMES.has(file.mimetype)) return cb(new Error('File type not allowed.'));
    cb(null, true);
  },
});

/* ---------------------------------------------------------------------------
   PROFILE-PICTURE COMPRESSION

   The avatar uploader keeps the picture **in memory** (never on disk), then
   sharp auto-rotates it (EXIF), centre-crops it to a square and re-encodes it as
   WebP with `saveCompressedAvatar()`. Only that compressed file is written to
   public/uploads/avatars, so an uncompressed camera photo can never be served —
   and the original's metadata (GPS, camera) never reaches the server either.
   ------------------------------------------------------------------------- */
const avatarMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '');
    if (!mime.startsWith('image/')) return cb(new Error('Only image files can be used as a profile photo.'));
    if (ALLOWED_MIMES.size && !ALLOWED_MIMES.has(mime)) return cb(new Error('File type not allowed.'));
    return cb(null, true);
  },
}).single('avatar');

/* Wraps the parser so an oversized or unreadable picture returns the visitor to
   the profile page with a clear message instead of a 500 error page. */
function avatarUpload(req, res, next) {
  const toAdmin = String(req.originalUrl || req.url || '').startsWith('/admin');
  return avatarMulter(req, res, (err) => {
    if (!err) return next();
    console.warn('[UPLOAD] Avatar rejected:', err.code || err.message);
    if (typeof req.flash === 'function') {
      req.flash('error', err.code === 'LIMIT_FILE_SIZE'
        ? `That picture is too large — please choose an image under ${AVATAR_MAX_UPLOAD_MB} MB.`
        : 'That picture could not be uploaded. Please choose a JPG, PNG or WebP image.');
    }
    return res.redirect(toAdmin ? '/admin/profile' : '/account');
  });
}

/* Compresses an in-memory upload and stores only the optimised WebP.
   Returns { publicPath, bytes, originalBytes, width, height }. */
async function saveCompressedAvatar(file) {
  if (!file || !file.buffer || !file.buffer.length) throw new Error('The uploaded picture is empty.');
  const compressed = await sharp(file.buffer, { failOn: 'none' })
    .rotate()
    .resize(AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION, { fit: 'cover', position: sharp.strategy.attention })
    .webp({ quality: AVATAR_WEBP_QUALITY, effort: 4 })
    .toBuffer();
  const filename = `avatar-${Date.now()}-${uuidv4().slice(0, 8)}.webp`;
  await fs.promises.writeFile(path.join(AVATAR_UPLOAD_DIR, filename), compressed);
  const saved = Math.round((compressed.length / 1024) * 10) / 10;
  const original = Math.round((file.size / 1024) * 10) / 10;
  const ratio = file.size ? Math.max(0, Math.round((1 - compressed.length / file.size) * 100)) : 0;
  console.log(`[UPLOAD] Profile picture compressed: ${original} KB → ${saved} KB (−${ratio}%), ${AVATAR_MAX_DIMENSION}×${AVATAR_MAX_DIMENSION} WebP q${AVATAR_WEBP_QUALITY}.`);
  return {
    publicPath: `/uploads/avatars/${filename}`,
    bytes: compressed.length,
    originalBytes: file.size,
    width: AVATAR_MAX_DIMENSION,
    height: AVATAR_MAX_DIMENSION,
  };
}

/* ---------------------------------------------------------------------------
   RESULT SHEETS & INCIDENT PHOTOS
   Images or PDFs stored in public/uploads/results. The field name differs per
   form (resultSheet / photo), so the parser is built from a small factory.
   ------------------------------------------------------------------------- */
const RESULT_SHEET_MAX_BYTES = 12 * 1024 * 1024;

function resultsUploader(field) {
  return multer({
    storage,
    limits: { fileSize: RESULT_SHEET_MAX_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
      const mime = String(file.mimetype || '');
      if (!mime.startsWith('image/') && mime !== 'application/pdf') {
        return cb(new Error('Upload the file as an image or PDF.'));
      }
      return cb(null, true);
    },
  }).single(field);
}

function resultSheetMiddleware(req, res, next) {
  req.uploadTarget = 'results';
  return resultsUploader('resultSheet')(req, res, (err) => (err ? next(err) : next()));
}

function incidentPhotoMiddleware(req, res, next) {
  req.uploadTarget = 'results';
  return resultsUploader('photo')(req, res, (err) => (err ? next(err) : next()));
}

function resultsUploadPath(req, field = 'resultSheet') {
  const file = req.file || (req.files && req.files[field] && req.files[field][0]);
  return file && file.filename ? `/uploads/results/${file.filename}` : null;
}

/* ---------------------------------------------------------------------------
   Image attachments for news posts, manifesto sectors, scorecard covers and
   campaign events. Images only, stored in public/uploads/content.
   ------------------------------------------------------------------------- */
const contentImageUpload = multer({
  storage,
  limits: { fileSize: UPLOAD_MAX_SIZE_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '');
    if (!mime.startsWith('image/')) return cb(new Error('Only image files can be attached here.'));
    if (ALLOWED_MIMES.size && !ALLOWED_MIMES.has(mime)) return cb(new Error('File type not allowed.'));
    return cb(null, true);
  },
}).single('imageFile');

/* Tags the upload destination, parses the multipart body; CSRF is validated
   right after it (csrfAfterUpload) because `_csrf` only exists post-parse. */
function contentImageMiddleware(req, res, next) {
  req.uploadTarget = 'content';
  return contentImageUpload(req, res, (err) => (err ? next(err) : next()));
}

/* Public URL for the uploaded attachment, or null when nothing was sent. */
function contentImagePath(req) {
  return req.file && req.file.filename ? `/uploads/content/${req.file.filename}` : null;
}

/* Deletes a previously stored content image when it is replaced/removed. */
function removeContentImage(publicPath) {
  if (!publicPath || !String(publicPath).startsWith('/uploads/content/')) return;
  const abs = path.join(UPLOAD_ROOT, 'content', path.basename(publicPath));
  try { if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch (_) { /* best effort */ }
}

/* Deletes a supporter/administrator avatar. Retries briefly because Windows can
   hold a handle for a moment after sharp has read the file. */
async function deleteAvatarFile(publicPath, attempts = 3) {
  if (!publicPath || !String(publicPath).startsWith('/uploads/avatars/')) return;
  const base = path.basename(publicPath);
  const names = [base, `thumb-${base.replace(/\.[^.]+$/, '')}.webp`];
  for (const name of names) {
    const abs = path.join(AVATAR_UPLOAD_DIR, name);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await fs.promises.unlink(abs);
        break;
      } catch (err) {
        if (err.code === 'ENOENT') break;
        if (attempt === attempts) {
          console.warn(`[UPLOAD] Could not delete the avatar file ${name}: ${err.code || err.message}`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 60 * attempt));
      }
    }
  }
}

/* ---------------------------------------------------------------------------
   Hero slideshow uploads: images or short videos (autoplay muted on the site).
   ------------------------------------------------------------------------- */
const heroMediaUpload = multer({
  storage,
  limits: { fileSize: UPLOAD_MAX_SIZE_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '');
    const ok = mime.startsWith('image/') || mime.startsWith('video/');
    if (!ok) return cb(new Error('Only images or videos can be uploaded here.'));
    if (ALLOWED_MIMES.size && !ALLOWED_MIMES.has(mime)) return cb(new Error('File type not allowed.'));
    return cb(null, true);
  },
}).single('heroMedia');

function heroMediaMiddleware(req, res, next) {
  req.uploadTarget = 'hero';
  return heroMediaUpload(req, res, (err) => (err ? next(err) : next()));
}

function heroMediaPath(req) {
  return req.file && req.file.filename ? `/uploads/hero/${req.file.filename}` : null;
}

function heroMediaType(req) {
  return req.file && String(req.file.mimetype || '').startsWith('video/') ? 'video' : 'image';
}

function removeHeroMedia(publicPath) {
  if (!publicPath || !String(publicPath).startsWith('/uploads/hero/')) return;
  const abs = path.join(HERO_UPLOAD_DIR, path.basename(publicPath));
  try { if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch (_) { /* best effort */ }
}

/* ---------------------------------------------------------------------------
   8. PUBLIC ROUTES (unchanged from Batch 1 — see full app.js above)
   ------------------------------------------------------------------------- */
/* All public routes from Batch 1 are reproduced verbatim in the delivered file. */

app.get('/', async (req, res, next) => {
  try {
    const [latestNews, upcomingEvents, featuredPublications, heroSlides, teaserProjects, manifestoSectors] = await Promise.all([
      db.NewsPost.findAll({ where: { isPublished: true }, order: [['publishedAt', 'DESC']], limit: 4 }),
      db.CampaignEvent.findAll({ where: { isPublished: true, startsAt: { [Op.gte]: new Date() } }, order: [['startsAt', 'ASC']], limit: 4 }),
      db.ScorecardPublication.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC']], limit: 3 }),
      db.HeroSlide.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']], limit: 12 }),
      /* Everything the administration ticked for the home-page teaser: projects
         first (image + caption), then publications that carry a cover image. */
      db.ScorecardPage.findAll({
        where: { isPublished: true, showOnTeaser: true, publicationId: { [Op.ne]: null } },
        include: [{ model: db.ScorecardPublication, as: 'publication', where: { isPublished: true }, required: true, attributes: ['id', 'title'] }],
        order: [['publicationId', 'ASC'], ['pageNumber', 'ASC']],
        limit: 12,
      }),
      /* The “Vision for 2027–2031” cards ARE the manifesto sectors. */
      db.ManifestoSector.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']], limit: 6 }),
    ]);

    const teaserPublications = await db.ScorecardPublication.findAll({
      where: { isPublished: true, showOnTeaser: true, coverImagePath: { [Op.ne]: null } },
      order: [['sortOrder', 'ASC']],
      limit: 6,
    });

    const scorecardTeaser = [
      ...teaserProjects.map((project) => ({
        type: 'project',
        id: project.id,
        image: project.thumbnailPath || (project.mediaType === 'image' ? project.mediaPath : null),
        video: project.mediaType === 'video' ? project.mediaPath : null,
        caption: sanitizePlainText(project.title || project.caption || 'Project milestone', 160),
        detail: sanitizePlainText(project.caption || '', 200),
        label: sanitizePlainText(project.sector || (project.publication && project.publication.title) || 'Project', 60),
        url: `/scorecard#project-${project.id}`,
      })),
      ...teaserPublications.map((pub) => ({
        type: 'publication',
        id: pub.id,
        image: pub.coverImagePath,
        video: null,
        caption: sanitizePlainText(pub.title, 160),
        detail: sanitizePlainText(pub.description || '', 200),
        label: 'Publication',
        url: '/scorecard',
      })),
    ].filter((item) => item.image || item.video).slice(0, 12);

    applySeo(res, {
      title: 'Yes, Father — Official Campaign Website of Governor Hyacinth Iormem Alia (2027–2031)',
      description:
        'Official website of the Yes, Father movement and the re-election campaign of His Excellency, Reverend Father Dr Hyacinth Iormem Alia — the best governor in Nigeria and the best governor in the history of Benue State. Read the manifesto, the 2023–2027 scorecard, campaign news and events.',
      keywords: [
        'best governor in Nigeria',
        'best governor in the history of Benue State',
        'Benue State governor 2027',
        'Alia re-election 2027',
        'Yes Father movement',
      ],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        '@id': `${APP_URL}/#webpage`,
        url: `${APP_URL}/`,
        name: `${APP_NAME} — Official Campaign Website`,
        description: SEO_DEFAULT_DESCRIPTION,
        isPartOf: { '@id': `${APP_URL}/#website` },
        about: { '@id': `${APP_URL}/#hyacinth-alia` },
        inLanguage: 'en-NG',
      }],
    });
    res.render('public/home', {
      title: `${APP_NAME} — Home`,
      latestNews,
      upcomingEvents,
      featuredPublications,
      heroSlides,
      scorecardTeaser,
      manifestoSectors,
    });
  } catch (err) { next(err); }
});
/* -------- Liveness / readiness probe --------
   Public and read-only: lets an uptime monitor (or a human) confirm within a
   second that the process is running and that MySQL is reachable. It never
   exposes credentials or configuration secrets. */
app.get('/healthz', async (req, res) => {
  const payload = {
    status: 'ok',
    app: APP_NAME,
    revision: APP_REVISION,
    env: NODE_ENV,
    pid: process.pid,
    node: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    time: new Date().toISOString(),
    database: 'unchecked',
  };

  let statusCode = 200;
  try {
    await sequelize.authenticate();
    payload.database = 'connected';
  } catch (err) {
    statusCode = 503;
    payload.status = 'degraded';
    payload.database = 'unreachable';
    console.error('[HEALTH] Database check failed:', err.message);
  }

  res.status(statusCode).type('application/json').send(`${JSON.stringify(payload, null, 2)}\n`);
});

/* ---------------------------------------------------------------------------
   SEARCH-ENGINE DISCOVERY — /robots.txt and /sitemap.xml
   The sitemap is generated from the live published content, so a new manifesto
   sector is in Google's queue as soon as it is published.
   ------------------------------------------------------------------------- */
const SEO_PUBLIC_PAGES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/about', changefreq: 'monthly', priority: '0.9' },
  { path: '/manifesto', changefreq: 'weekly', priority: '0.9' },
  { path: '/scorecard', changefreq: 'weekly', priority: '0.9' },
  { path: '/leadership', changefreq: 'weekly', priority: '0.8' },
  { path: '/media', changefreq: 'daily', priority: '0.8' },
  { path: '/live', changefreq: 'weekly', priority: '0.7' },
  { path: '/contact', changefreq: 'yearly', priority: '0.6' },
];

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

app.get('/robots.txt', (req, res) => {
  const lines = [
    '# robots.txt — Yes, Father campaign website',
    `# Sitemap: ${APP_URL}/sitemap.xml`,
    '',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /account',
    'Disallow: /login',
    'Disallow: /register',
    'Disallow: /verify-email',
    'Disallow: /forgot-password',
    'Disallow: /reset-password',
    'Disallow: /api/',
    'Disallow: /healthz',
    '',
    'User-agent: Googlebot',
    'Allow: /',
    '',
    'User-agent: Googlebot-Image',
    'Allow: /',
    '',
    'User-agent: Bingbot',
    'Allow: /',
    '',
    `Sitemap: ${APP_URL}/sitemap.xml`,
    '',
  ];
  res.set('Cache-Control', 'public, max-age=86400').type('text/plain').send(lines.join('\n'));
});

app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const [sectors, publications, newsPosts] = await Promise.all([
      db.ManifestoSector.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      db.ScorecardPublication.findAll({ where: { isPublished: true }, attributes: ['id', 'updatedAt'], order: [['updatedAt', 'DESC']], limit: 1 }),
      db.NewsPost.findAll({
        where: { isPublished: true },
        attributes: ['slug', 'updatedAt', 'featuredImagePath'],
        order: [['publishedAt', 'DESC']],
        limit: 500,
      }),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const day = (date) => {
      if (!date) return today;
      const value = date instanceof Date ? date : new Date(date);
      return Number.isNaN(value.getTime()) ? today : value.toISOString().slice(0, 10);
    };
    const contentUpdated = publications.length ? day(publications[0].updatedAt) : today;

    const entries = [];
    SEO_PUBLIC_PAGES.forEach((page) => {
      entries.push({
        loc: `${APP_URL}${page.path === '/' ? '/' : page.path}`,
        lastmod: page.path === '/scorecard' ? contentUpdated : today,
        changefreq: page.changefreq,
        priority: page.priority,
        images: [],
      });
    });
    sectors.forEach((sector) => {
      entries.push({
        loc: `${APP_URL}/manifesto/${sector.slug}`,
        lastmod: day(sector.updatedAt),
        changefreq: 'monthly',
        priority: '0.7',
        images: sector.imagePath ? [seoAbsolute(sector.imagePath)] : [],
      });
    });
    newsPosts.forEach((post) => {
      entries.push({
        loc: `${APP_URL}/news/${post.slug}`,
        lastmod: day(post.updatedAt),
        changefreq: 'monthly',
        priority: '0.6',
        images: post.featuredImagePath ? [seoAbsolute(post.featuredImagePath)] : [],
      });
    });

    const body = entries.map((entry) => {
      const parts = [
        '  <url>',
        `    <loc>${escapeXml(entry.loc)}</loc>`,
        `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`,
        `    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`,
        `    <priority>${escapeXml(entry.priority)}</priority>`,
      ];
      (entry.images || []).forEach((image) => {
        parts.push('    <image:image>', `      <image:loc>${escapeXml(image)}</image:loc>`, '    </image:image>');
      });
      parts.push('  </url>');
      return parts.join('\n');
    }).join('\n');

    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'
      + body
      + '\n</urlset>\n';
    res.set('Cache-Control', 'public, max-age=3600').type('application/xml').send(xml);
  } catch (err) { next(err); }
});



app.get('/about', async (req, res, next) => {
  try {
    const sections = await db.AboutContent.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC']] });
    applySeo(res, {
      title: 'About Governor Hyacinth Iormem Alia — Biography, Benue State',
      description:
        'The life and record of His Excellency, Reverend Father Dr Hyacinth Iormem Alia — Catholic priest, Executive Governor of Benue State and the best governor in the history of Benue State.',
      keywords: [
        'Hyacinth Alia biography',
        'Rev Fr Hyacinth Alia',
        'best governor in the history of Benue State',
        'Catholic priest governor Nigeria',
        'Governor of Benue State',
      ],
      type: 'profile',
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        url: `${APP_URL}/about`,
        name: 'About Fr. Hyacinth Iormem Alia',
        mainEntity: { '@id': `${APP_URL}/#hyacinth-alia` },
        isPartOf: { '@id': `${APP_URL}/#website` },
      }],
    });
    res.render('public/about', { title: `About Fr. Alia — ${APP_NAME}`, sections });
  } catch (err) { next(err); }
});

app.get('/manifesto', async (req, res, next) => {
  try {
    const sectors = await db.ManifestoSector.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] });
    applySeo(res, {
      title: 'Manifesto 2027–2031 — Six Sectors, One Greater Benue | Yes, Father',
      description:
        `The Yes, Father manifesto for Benue State 2027–2031${sectors.length ? `: ${sectors.map((s) => s.name).join(', ')}` : ''} — the plan behind the record that made Alia the best governor in the history of Benue State.`,
      keywords: ['Hyacinth Alia manifesto', 'Benue State manifesto 2027', 'building a greater Benue',
        ...sectors.map((s) => `${s.name} Benue`)],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${APP_URL}/manifesto`,
        name: 'Benue State Manifesto 2027–2031',
        isPartOf: { '@id': `${APP_URL}/#website` },
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: sectors.map((sector, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: sector.name,
            url: `${APP_URL}/manifesto/${sector.slug}`,
          })),
        },
      }],
    });
    res.render('public/manifesto', { title: `Manifesto 2027–2031 — ${APP_NAME}`, sectors });
  } catch (err) { next(err); }
});

/* Full content for one manifesto sector (opened from the home cards or the
   manifesto list). Unknown/unpublished slugs answer with the standard 404. */
app.get('/manifesto/:slug', async (req, res, next) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const sectors = await db.ManifestoSector.findAll({ where: { isPublished: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] });
    const index = sectors.findIndex((row) => row.slug === slug);
    if (index === -1) {
      return renderErrorSafely(res, 404, 'errors/404', {
        title: `Sector Not Found — ${APP_NAME}`,
        message: 'That manifesto sector could not be found',
      }, '404 — Manifesto sector not found.');
    }
    const sector = sectors[index];
    const sectorUrl = `${APP_URL}/manifesto/${sector.slug}`;
    applySeo(res, {
      title: `${sector.name} — Benue State Manifesto 2027–2031 | Yes, Father`,
      description: sector.summary || `${sector.name} in the Yes, Father plan for a greater Benue, 2027–2031.`,
      keywords: [sector.name, `${sector.name} Benue State`, 'Benue State manifesto 2027', 'building a greater Benue'],
      image: sector.imagePath || undefined,
      type: 'article',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: `${sector.name} — Benue State Manifesto 2027–2031`,
          description: sector.summary || undefined,
          image: sector.imagePath ? seoAbsolute(sector.imagePath) : undefined,
          mainEntityOfPage: { '@type': 'WebPage', '@id': sectorUrl },
          url: sectorUrl,
          author: { '@id': `${APP_URL}/#organisation` },
          publisher: { '@id': `${APP_URL}/#organisation` },
          dateModified: sector.updatedAt ? new Date(sector.updatedAt).toISOString() : undefined,
          inLanguage: 'en-NG',
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${APP_URL}/` },
            { '@type': 'ListItem', position: 2, name: 'Manifesto', item: `${APP_URL}/manifesto` },
            { '@type': 'ListItem', position: 3, name: sector.name, item: sectorUrl },
          ],
        },
      ],
    });
    res.render('public/manifesto-sector', {
      title: `${sector.name} — Manifesto 2027–2031 — ${APP_NAME}`,
      sector,
      sectors,
      previousSector: index > 0 ? sectors[index - 1] : null,
      nextSector: index < sectors.length - 1 ? sectors[index + 1] : null,
    });
  } catch (err) { next(err); }
});

/* Campaign leadership directory. State officials are shown by default; the page
   also filters by level, zone, LGA, ward, polling unit and free-text search, and
   every card is ordered by the hierarchy position set in the admin. */
app.get('/leadership', async (req, res, next) => {
  try {
    const LEVELS = ['state', 'zonal', 'lga', 'ward', 'polling_unit'];
    const scope = LEVELS.includes(String(req.query.scope)) ? String(req.query.scope) : 'state';
    const pick = (value, max) => String(value || '').trim().slice(0, max);
    const filters = {
      q: pick(req.query.q, 80),
      zone: pick(req.query.zone, 120),
      lga: pick(req.query.lga, 160),
      ward: pick(req.query.ward, 160),
      pollingUnit: pick(req.query.polling_unit, 160),
    };

    const all = await db.LeadershipOfficial.findAll({
      where: { isPublished: true },
      order: [['sortOrder', 'ASC'], ['id', 'ASC']],
    });

    const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
    const options = {
      zones: unique(all.map((row) => row.zone)),
      lgas: unique(all.map((row) => row.lga)),
      wards: unique(all.map((row) => row.ward)),
      pollingUnits: unique(all.map((row) => row.pollingUnit)),
    };

    const counts = { state: 0, zonal: 0, lga: 0, ward: 0, polling_unit: 0 };
    all.forEach((row) => { counts[row.scope] = (counts[row.scope] || 0) + 1; });

    const tokens = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    const officials = all.filter((row) => {
      if (row.scope !== scope) return false;
      if (filters.zone && row.zone !== filters.zone) return false;
      if (filters.lga && row.lga !== filters.lga) return false;
      if (filters.ward && row.ward !== filters.ward) return false;
      if (filters.pollingUnit && row.pollingUnit !== filters.pollingUnit) return false;
      if (!tokens.length) return true;
      const haystack = [row.fullName, row.designation, row.zone, row.lga, row.ward, row.pollingUnit, row.phone, row.email]
        .filter(Boolean).join(' ').toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });

    applySeo(res, {
      title: 'Campaign Leadership Directory — State, Zonal, LGA, Ward & Polling Agents',
      description:
        'The campaign leadership of the Yes, Father movement: state, zonal, LGA, ward and polling-unit officials across Benue State — search the full directory by level, zone, LGA, ward or polling unit.',
      keywords: ['Benue leadership directory', 'Yes Father campaign officials', 'Benue State APC officials', 'Benue campaign team'],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${APP_URL}/leadership`,
        name: 'Campaign Leadership Directory',
        isPartOf: { '@id': `${APP_URL}/#website` },
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: officials.slice(0, 25).map((official, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            item: { '@type': 'Person', name: official.fullName, jobTitle: official.designation },
          })),
        },
      }],
    });
    res.render('public/leadership', {
      title: `Campaign Leadership — ${APP_NAME}`,
      officials,
      scope,
      filters,
      options,
      counts,
      total: all.length,
    });
  } catch (err) { next(err); }
});

app.get('/scorecard', async (req, res, next) => {
  try {
    const publications = await db.ScorecardPublication.findAll({
      where: { isPublished: true },
      order: [['sortOrder', 'ASC']],
      include: [{
        model: db.ScorecardPage,
        as: 'pages',
        where: { isPublished: true },
        required: false,
        include: [{ model: db.ScorecardProjectComment, as: 'comments', where: { isHidden: false }, required: false, order: [['createdAt', 'ASC']] }],
        order: [['pageNumber', 'ASC']],
      }],
    });

    /* Flatten every published project once — the search/filter toolbar derives
       its sector and year options from this list. */
    const projects = [];
    publications.forEach((pub) => {
      (pub.pages || []).forEach((project) => {
        const plain = typeof project.toJSON === 'function' ? project.toJSON() : { ...project };
        projects.push({ ...plain, publicationTitle: pub.title, publicationId: pub.id });
      });
    });
    const sectors = [...new Set(projects.map((p) => String(p.sector || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const years = [...new Set(projects.map((p) => (p.projectDate ? String(p.projectDate).slice(0, 4) : '')).filter(Boolean))].sort().reverse();

    applySeo(res, {
      title: "Governor Alia's Scorecard 2023–2027 — Verified Projects in Benue State",
      description:
        'An interactive, verified record of the projects and milestones delivered across Benue State — the evidence behind the record that makes Alia the best governor in the history of Benue State.',
      keywords: ['Benue project scorecard', 'Benue governor achievements', 'Alia administration achievements', 'Benue development projects'],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${APP_URL}/scorecard`,
        name: 'Governor Alia Scorecard 2023–2027',
        isPartOf: { '@id': `${APP_URL}/#website` },
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: projects.slice(0, 25).map((project, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            item: {
              '@type': 'CreativeWork',
              name: project.title || 'Project milestone',
              about: project.sector || undefined,
              url: `${APP_URL}/scorecard#project-${project.id}`,
            },
          })),
        },
      }],
    });
    res.render('public/scorecard', {
      title: `Governor's Scorecard 2023–2027 — ${APP_NAME}`,
      publications,
      projects,
      sectors,
      years,
    });
  } catch (err) { next(err); }
});

/* Public conversation thread on a scorecard project. Hidden comments are never
   returned by the public page; moderators decide from /admin/scorecard. */
app.post('/scorecard/project/:id/comment', commentLimiter, async (req, res, next) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    const back = Number.isFinite(projectId) ? `/scorecard#project-${projectId}` : '/scorecard';
    const project = await db.ScorecardPage.findByPk(projectId, {
      include: [{ model: db.ScorecardPublication, as: 'publication', attributes: ['isPublished'] }],
    });
    if (!project || !project.isPublished || !project.publication || !project.publication.isPublished) {
      req.flash('error', 'This project is no longer available for comments.');
      return res.redirect('/scorecard');
    }

    const { authorName, authorEmail, body, website } = req.body;
    /* Honeypot field: real people never fill it in. */
    if (website) return res.redirect(back);

    const name = sanitizePlainText(authorName, 120);
    const text = sanitizePlainText(body, 2000);
    if (name.length < 2 || text.length < 3) {
      req.flash('error', 'Please add your name and a comment before posting.');
      return res.redirect(back);
    }

    await db.ScorecardProjectComment.create({
      projectId,
      authorName: name,
      authorEmail: validator.isEmail(String(authorEmail || '')) ? String(authorEmail).toLowerCase() : null,
      body: text,
      ipHash: hashIp(req.ip),
    });
    req.flash('success', 'Thank you — your comment has been posted.');
    res.redirect(back);
  } catch (err) { next(err); }
});

/* Media Centre: one page with three views — a curated mix of everything (the
   landing view), media files only, and published news only. */
app.get('/media', async (req, res, next) => {
  try {
    const { category, type, q, page = 1 } = req.query;
    const tab = ['media', 'news'].includes(String(req.query.tab || '')) ? String(req.query.tab) : 'all';
    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const mediaLimit = tab === 'news' ? 6 : 12;
    const mediaOffset = (currentPage - 1) * mediaLimit;

    const where = { isPublished: true };
    if (category) {
      const cat = await db.MediaCategory.findOne({ where: { slug: category } });
      if (cat) where.categoryId = cat.id;
    }
    if (type) where.mediaType = type;
    if (q) {
      where[Op.or] = [{ title: { [Op.like]: `%${q}%` } }, { description: { [Op.like]: `%${q}%` } }];
    }

    /* Published news, searched with the same box as the media files. */
    const newsWhere = { isPublished: true };
    if (q) {
      newsWhere[Op.or] = [
        { title: { [Op.like]: `%${q}%` } },
        { excerpt: { [Op.like]: `%${q}%` } },
        { contentPlain: { [Op.like]: `%${q}%` } },
      ];
    }
    const newsLimit = tab === 'news' ? 9 : 4;
    const newsOffset = tab === 'news' ? (currentPage - 1) * newsLimit : 0;

    const [mediaResult, newsResult, categories, newsCount, mediaCount] = await Promise.all([
      db.MediaItem.findAndCountAll({
        where,
        include: [{ model: db.MediaCategory, as: 'category' }],
        order: [['createdAt', 'DESC']],
        limit: mediaLimit,
        offset: mediaOffset,
      }),
      db.NewsPost.findAndCountAll({
        where: newsWhere,
        order: [['publishedAt', 'DESC'], ['id', 'DESC']],
        limit: newsLimit,
        offset: newsOffset,
      }),
      db.MediaCategory.findAll({ order: [['name', 'ASC']] }),
      db.NewsPost.count({ where: { isPublished: true } }),
      db.MediaItem.count({ where: { isPublished: true } }),
    ]);

    const totalPages = tab === 'news'
      ? Math.ceil(newsResult.count / newsLimit)
      : Math.ceil(mediaResult.count / mediaLimit);

    applySeo(res, {
      title: 'Media Centre — Campaign News, Photos, Videos & Publications | Yes, Father',
      description:
        'Official campaign news, photos, videos, speeches and press publications from the Yes, Father movement across Benue State.',
      keywords: ['Benue campaign photos', 'Benue campaign videos', 'Hyacinth Alia speeches', 'Yes Father media', 'Benue campaign news'],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${APP_URL}/media`,
        name: 'Yes, Father Media Centre',
        isPartOf: { '@id': `${APP_URL}/#website` },
      }],
    });
    res.render('public/media', {
      title: `Media Centre — ${APP_NAME}`,
      tab,
      items: mediaResult.rows,
      news: newsResult.rows,
      newsTotal: newsResult.count,
      total: mediaResult.count,
      categories,
      newsCount,
      mediaCount,
      currentPage,
      totalPages,
      query: { category: category || '', type: type || '', q: q || '', tab },
    });
  } catch (err) { next(err); }
});

/* -------- Public news article (linked from the news tab) -------- */
app.get('/news/:slug', async (req, res, next) => {
  try {
    const slug = String(req.params.slug || '').trim();
    if (!slug) return next();
    const post = await db.NewsPost.findOne({ where: { slug, isPublished: true } });
    if (!post) return next();
    const related = await db.NewsPost.findAll({
      where: { isPublished: true, id: { [Op.ne]: post.id } },
      order: [['publishedAt', 'DESC']],
      limit: 3,
    });
    applySeo(res, {
      title: `${post.title} — ${APP_NAME}`,
      description: post.excerpt || post.contentPlain || post.title,
      image: post.featuredImagePath || undefined,
      type: 'article',
      keywords: ['Benue campaign news', 'Hyacinth Alia', 'Yes Father news'],
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        headline: post.title,
        datePublished: post.publishedAt ? new Date(post.publishedAt).toISOString() : undefined,
        image: post.featuredImagePath ? seoAbsolute(post.featuredImagePath) : undefined,
        publisher: { '@type': 'Organization', name: APP_NAME, url: APP_URL },
        mainEntityOfPage: `${APP_URL}/news/${post.slug}`,
      }],
    });
    res.render('public/news-article', {
      title: `${post.title} — ${APP_NAME}`,
      post,
      related,
    });
  } catch (err) { next(err); }
});

/* -------- Public live streaming page -------- */
/* ---------------------------------------------------------------------------
   Search suggestions (JSON) — powers the live dropdown under every public
   search box. Only published content is searched: manifesto sectors, campaign
   leadership, scorecard projects, media items and biography sections.
   ------------------------------------------------------------------------- */
/* Each search box only suggests results from its own page's content type. */
const SUGGEST_SCOPES = ['manifesto', 'leadership', 'scorecard', 'media', 'about'];

function suggestionTokens(value) {
  return String(value || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
}

/* -1 = the row does not contain every token; higher = a better match. */
function suggestionScore(tokens, label, haystack) {
  const name = String(label || '').toLowerCase();
  const text = `${name} ${String(haystack || '').toLowerCase()}`;
  let score = 0;
  for (const token of tokens) {
    if (!text.includes(token)) return -1;
    if (name.startsWith(token)) score += 8;
    else if (name.includes(token)) score += 5;
    else score += 1;
  }
  return score;
}

/* Every token must appear in one of the given columns. */
function suggestionLike(tokens, columns) {
  return {
    [Op.and]: tokens.map((token) => ({
      [Op.or]: columns.map((column) => ({ [column]: { [Op.like]: `%${token}%` } })),
    })),
  };
}

app.get('/api/search/suggest', suggestLimiter, async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim().slice(0, 60);
    const scope = String(req.query.scope || '').trim().toLowerCase();
    const tokens = suggestionTokens(query);
    /* Every search box only ever sees the content type of the page it sits on. */
    if (!SUGGEST_SCOPES.includes(scope) || query.length < 2 || tokens.length === 0) {
      return res.json({ query, scope, results: [] });
    }

    const perSource = 25;
    const finders = {
      manifesto: () => db.ManifestoSector.findAll({
        where: { isPublished: true, ...suggestionLike(tokens, ['name', 'summary']) },
        attributes: ['name', 'slug', 'summary'],
        limit: perSource,
      }),
      leadership: () => db.LeadershipOfficial.findAll({
        where: { isPublished: true, ...suggestionLike(tokens, ['fullName', 'designation', 'zone', 'lga', 'ward', 'pollingUnit']) },
        attributes: ['fullName', 'designation', 'scope', 'zone', 'lga', 'ward', 'pollingUnit'],
        limit: perSource,
      }),
      scorecard: () => db.ScorecardPage.findAll({
        where: { isPublished: true, ...suggestionLike(tokens, ['title', 'caption', 'sector', 'projectLocation']) },
        attributes: ['id', 'title', 'caption', 'sector', 'projectLocation'],
        limit: perSource,
      }),
      media: () => db.MediaItem.findAll({
        where: { isPublished: true, ...suggestionLike(tokens, ['title', 'description']) },
        attributes: ['id', 'title', 'description', 'mediaType'],
        limit: perSource,
      }),
      about: () => db.AboutContent.findAll({
        where: { isPublished: true, ...suggestionLike(tokens, ['title', 'contentPlain']) },
        attributes: ['sectionKey', 'title', 'contentPlain'],
        limit: perSource,
      }),
    };

    const rows = await finders[scope]();
    const scored = [];
    const push = (type, title, meta, url, haystack) => {
      const score = suggestionScore(tokens, title, haystack);
      if (score < 0) return;
      scored.push({ type, title: String(title || ''), meta: String(meta || '').slice(0, 120), url, score });
    };

    if (scope === 'manifesto') {
      rows.forEach((row) => push('Manifesto', row.name, row.summary, `/manifesto/${row.slug}`, row.summary));
    } else if (scope === 'leadership') {
      rows.forEach((row) => {
        const area = [row.zone, row.lga, row.ward, row.pollingUnit].filter(Boolean).join(' · ');
        push(
          'Leadership', row.fullName,
          [row.designation, area].filter(Boolean).join(' — '),
          `/leadership?scope=${encodeURIComponent(row.scope)}&q=${encodeURIComponent(row.fullName)}`,
          [row.designation, area].join(' ')
        );
      });
    } else if (scope === 'scorecard') {
      rows.forEach((row) => push(
        'Scorecard', row.title,
        [row.sector, row.projectLocation].filter(Boolean).join(' — '),
        `/scorecard#project-${row.id}`,
        [row.caption, row.sector, row.projectLocation].join(' ')
      ));
    } else if (scope === 'media') {
      rows.forEach((row) => push(
        'Media', row.title,
        String(row.mediaType || '').replace(/_/g, ' '),
        `/media?q=${encodeURIComponent(row.title)}`,
        row.description
      ));
    } else if (scope === 'about') {
      rows.forEach((row) => push('About', row.title || row.sectionKey, '', `/about#section-${row.sectionKey}`, row.contentPlain));
    }

    scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    const results = [];
    const seen = new Set();
    for (const item of scored) {
      const key = `${item.type}|${item.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ type: item.type, title: item.title, meta: item.meta, url: item.url });
      if (results.length >= 8) break;
    }
    return res.json({ query, scope, results });
  } catch (err) { return next(err); }
});

app.get('/live', async (req, res, next) => {
  try {
    const requestedTab = String(req.query.tab || 'stream').toLowerCase();
    const tab = ['stream', 'results', 'past'].includes(requestedTab) ? requestedTab : 'stream';

    const [liveNow, upcoming, archived] = await Promise.all([
      db.LiveStream.findOne({ where: { status: 'live', isPublic: true } }),
      db.LiveStream.findAll({
        where: { status: 'scheduled', isPublic: true },
        order: [['scheduledAt', 'ASC']],
        limit: 6,
      }),
      db.LiveStream.findAll({
        where: { status: { [Op.in]: ['ended', 'archived'] }, isPublic: true },
        order: [['endedAt', 'DESC']],
        limit: 6,
      }),
    ]);

    const filters = electionFilterIds(req.query);
    const search = String(req.query.q || '').trim().slice(0, 80);
    let results = null;
    let states = [];
    let options = null;
    let elections = [];
    let election = null;
    if (tab !== 'stream') {
      [elections, election] = await Promise.all([
        db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
        resolveElection(req.query.election),
      ]);
      [results, states, options] = await Promise.all([
        buildElectionResults(filters, {
          mode: tab === 'past' ? 'past' : 'live',
          search,
          electionId: election ? election.id : null,
        }),
        electionStates(),
        electionFilterOptions(filters),
      ]);
    }

    const seoByTab = {
      stream: {
        title: 'Live Campaign Broadcasts & Rallies — Yes, Father Movement',
        description:
          'Watch live campaign broadcasts, rallies and community engagements from the Yes, Father movement across Benue State.',
      },
      results: {
        title: 'Live Election Results 2027 — Benue State Collation | Yes, Father',
        description:
          'Live, polling-unit-level election results from the Yes, Father situation room — turnout, party totals and the leading party by state, senatorial zone, federal constituency, LGA, state constituency, ward and polling unit.',
      },
      past: {
        title: 'Past Election Results — Benue State Archive | Yes, Father',
        description:
          'Finalised, published polling-unit results for Benue State — the same verified figures the Yes, Father situation room collated on election day.',
      },
    };
    applySeo(res, {
      title: seoByTab[tab].title,
      description: seoByTab[tab].description,
      keywords: ['Benue election results', 'live election results Benue State', 'Benue 2027 election results', 'polling unit results Benue'],
      image: results && results.rows.length ? undefined : undefined,
      jsonLd: [{
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${APP_URL}/live${tab === 'stream' ? '' : `?tab=${tab}`}`,
        name: tab === 'stream' ? 'Live Campaign Broadcasts' : (tab === 'past' ? 'Past Election Results' : 'Live Election Results'),
        isPartOf: { '@id': `${APP_URL}/#website` },
      }],
    });
    res.render('public/live', {
      title: `Live Streaming — ${APP_NAME}`,
      tab,
      liveNow,
      upcoming,
      archived,
      results,
      states,
      options,
      elections,
      election,
      filters,
      search,
      parties: ELECTION_PARTIES,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

/* Live JSON feed for the public results tab: the page polls it and refreshes
   itself the moment a new result is published. */
app.get('/api/live/results', async (req, res, next) => {
  try {
    const mode = String(req.query.tab) === 'past' ? 'past' : 'live';
    const election = await resolveElection(req.query.election);
    const results = await buildElectionResults(electionFilterIds(req.query), {
      mode,
      search: String(req.query.q || '').trim().slice(0, 80),
      electionId: election ? election.id : null,
    });
    res.set('Cache-Control', 'no-store').json({
      election: election ? { id: election.id, name: election.name } : null,
      updatedAt: results.updatedAt,
      reported: results.reported,
      scopePUs: results.scopePUs,
      progress: results.progress,
      turnout: results.turnout,
      leader: results.leader ? { party: results.leader.code, votes: results.leader.votes, share: results.leader.share } : null,
      totals: results.totals,
    });
  } catch (err) { next(err); }
});

/* Dependent-dropdown feed: children of one constituency (or the root states). */
app.get('/api/election/children', async (req, res, next) => {
  try {
    const parentId = parseInt(req.query.parentId, 10);
    let rows;
    if (Number.isFinite(parentId) && parentId > 0) {
      const parent = await db.Constituency.findByPk(parentId, { attributes: ['id', 'level'] });
      if (!parent) return res.json({ items: [] });
      const levels = ELECTION_CHILD_LEVELS[parent.level] || [];
      rows = await db.Constituency.findAll({
        where: { parentId: parent.id, level: { [Op.in]: levels }, isActive: true },
        order: [['sortOrder', 'ASC'], ['name', 'ASC']],
        attributes: ['id', 'name', 'level', 'code'],
      });
    } else {
      const level = String(req.query.level || 'state');
      rows = await db.Constituency.findAll({
        where: { level: ELECTION_LEVELS.includes(level) ? level : 'state', parentId: null, isActive: true },
        order: [['sortOrder', 'ASC'], ['name', 'ASC']],
        attributes: ['id', 'name', 'level', 'code'],
      });
    }
    const visible = await electionJurisdictionRows(req, rows);
    res.set('Cache-Control', 'no-store').json({ items: visible.map((row) => ({ id: row.id, name: row.name, level: row.level, code: row.code })) });
  } catch (err) { next(err); }
});


app.get('/contact', (req, res) => {
  applySeo(res, {
    title: 'Contact the Campaign — Makurdi, Benue State | Yes, Father',
    description:
      'Contact the Yes, Father campaign team in Makurdi, Benue State — send a message, volunteer for a ward or polling-unit role, or invite the campaign to your community.',
    keywords: ['contact Yes Father campaign', 'Benue campaign office Makurdi', 'volunteer Benue campaign', 'Benue supporters'],
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'ContactPage',
      url: `${APP_URL}/contact`,
      name: 'Contact the Yes, Father Campaign',
      isPartOf: { '@id': `${APP_URL}/#website` },
      mainEntity: {
        '@type': 'Organization',
        '@id': `${APP_URL}/#organisation`,
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: CAMPAIGN_EMAIL,
          areaServed: 'NG',
          availableLanguage: ['en'],
        },
      },
    }],
  });
  res.render('public/contact', { title: `Contact — ${APP_NAME}`, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' });
});

app.post('/contact', contactLimiter, async (req, res, next) => {
  try {
    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const { fullName, email, phone, category, subject, message, 'cf-turnstile-response': turnstileToken } = req.body;

    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) {
      req.flash('error', 'Spam verification failed. Please try again.');
      return res.redirect('/contact');
    }
    if (!validator.isEmail(email)) {
      req.flash('error', 'Please enter a valid email address.');
      return res.redirect('/contact');
    }
    const safeSubject = sanitizePlainText(subject, 220);
    const safeMessage = sanitizePlainText(message, 5000);
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const duplicate = await db.ContactMessage.findOne({ where: { email: email.toLowerCase(), subject: safeSubject, createdAt: { [Op.gte]: tenMinutesAgo } } });
    if (duplicate) {
      req.flash('info', 'A similar message was recently received. Please wait before submitting again.');
      return res.redirect('/contact');
    }
    const ipHash = hashIp(req.ip);
    const msg = await db.ContactMessage.create({
      fullName: sanitizePlainText(fullName, 160),
      email: email.toLowerCase(),
      phone: sanitizePlainText(phone, 30),
      category: sanitizePlainText(category, 80) || 'general',
      subject: safeSubject,
      message: safeMessage,
      ipHash,
      userAgent: sanitizePlainText(req.get('user-agent') || '', 500),
      turnstileVerified: turnstileOk,
    });
    const admins = await db.Administrator.findAll({ where: { isActive: true } });
    for (const admin of admins) {
      if (!(await adminHasPermission(admin, 'contact_messages.view'))) continue;
      await db.Notification.create({
        adminId: admin.id,
        module: 'contact_messages',
        type: 'new_contact_message',
        title: 'New contact message',
        body: `${msg.fullName}: ${msg.subject}`,
        link: '/admin/contact-messages',
      });
    }
    await sendTemplatedEmail('contact_acknowledgement', msg.email, { fullName: msg.fullName, subject: msg.subject });
    const contactEmailSetting = await db.SiteSetting.findOne({ where: { key: 'contact_email' } });
    if (contactEmailSetting && contactEmailSetting.value) {
      await sendTemplatedEmail('admin_new_contact', contactEmailSetting.value, {
        fullName: msg.fullName, email: msg.email, category: msg.category, subject: msg.subject, message: msg.message,
      });
    }
    req.flash('success', 'Your message has been received. Thank you for contacting the campaign.');
    res.redirect('/contact');
  } catch (err) { next(err); }
});

/* Auth routes reproduced verbatim from Batch 1 */
app.get('/register', async (req, res, next) => {
  if (req.session.userId) return res.redirect('/');
  try {
    const registrationEnabled = await getBoolSetting(req, 'registration_enabled', true);
    if (!registrationEnabled) {
      req.flash('info', 'Registration is currently closed. If you already have an account, please sign in.');
      return res.redirect('/login');
    }
    res.render('public/register', {
      title: `Create an account — ${APP_NAME}`,
      turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
    });
  } catch (err) { next(err); }
});

app.post('/register', authLimiter, async (req, res, next) => {
  try {
    const registrationEnabled = await getBoolSetting(req, 'registration_enabled', true);
    if (!registrationEnabled) {
      req.flash('info', 'Registration is currently closed.');
      return res.redirect('/login');
    }

    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const {
      firstName, middleName, surname, fullName: legacyFullName,
      email, phone, gender, nin, voterId, password, confirmPassword,
      'cf-turnstile-response': turnstileToken,
    } = req.body;

    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) {
      req.flash('error', 'Spam verification failed. Please try again.');
      return res.redirect('/register');
    }

    /* Names are collected as First / Middle / Surname and stored as one display
       name (the rest of the site — greetings, e-mails, admin lists — reads it). */
    const nameParts = [firstName, middleName, surname].map((part) => sanitizePlainText(part, 60));
    const usesSplitNames = req.body.firstName !== undefined || req.body.surname !== undefined;
    const fullName = [nameParts[0], nameParts[1], nameParts[2]].filter(Boolean).join(' ').trim()
      || sanitizePlainText(legacyFullName, 160);

    if (usesSplitNames && (!nameParts[0] || !nameParts[2])) {
      req.flash('error', 'First name and surname are required.');
      return res.redirect('/register');
    }
    if (!fullName || !email || !password) { req.flash('error', 'First name, surname, email and password are required.'); return res.redirect('/register'); }
    if (!validator.isEmail(email)) { req.flash('error', 'Please enter a valid email address.'); return res.redirect('/register'); }
    if (!isValidPassword(password)) { req.flash('error', 'Password must be between 8 and 128 characters.'); return res.redirect('/register'); }
    if (password !== confirmPassword) { req.flash('error', 'Passwords do not match.'); return res.redirect('/register'); }

    const existing = await db.User.findOne({ where: { email: email.toLowerCase() } });
    if (existing) { req.flash('error', 'An account with that email address already exists.'); return res.redirect('/register'); }

    const passwordHash = await bcrypt.hash(password, 12);
    const verificationToken = makeToken(32);
    const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    /* Accounts are active immediately — email verification is optional. The
       token is still generated and emailed so the address can be confirmed
       later, but isEmailVerified is set now so sign-in is never blocked. */
    const user = await db.User.create({
      fullName: sanitizePlainText(fullName, 160),
      email: email.toLowerCase(),
      phone: sanitizePlainText(phone, 30),
      gender: ['male', 'female'].includes(String(gender)) ? gender : null,
      ninEncrypted: nin ? encryptSensitive(sanitizePlainText(nin, 20)) : null,
      voterIdEncrypted: voterId ? encryptSensitive(sanitizePlainText(voterId, 30)) : null,
      passwordHash,
      isEmailVerified: true,
      emailVerificationToken: verificationToken,
      emailVerificationExpires: verificationExpires,
    });

    const verifyUrl = `${APP_URL}/verify-email?token=${verificationToken}&email=${encodeURIComponent(user.email)}`;
    await sendTemplatedEmail('verify_email', user.email, { fullName: user.fullName, verifyUrl });
    /* Welcome mail (signup template). */
    await sendTemplatedEmail('welcome_supporter', user.email, mailVariables({ fullName: user.fullName }));

    req.flash('success', 'Registration successful — your account is active. You can sign in now; a confirmation email is on its way.');
    res.redirect('/login');
  } catch (err) { next(err); }
});

app.get('/verify-email', async (req, res, next) => {
  try {
    const { token, email } = req.query;
    if (!token || !email) { req.flash('error', 'Invalid verification link.'); return res.redirect('/login'); }
    const user = await db.User.findOne({ where: { email: String(email).toLowerCase() } });
    if (!user || user.emailVerificationToken !== token) { req.flash('error', 'Invalid or expired verification link.'); return res.redirect('/login'); }
    if (user.emailVerificationExpires && new Date(user.emailVerificationExpires) < new Date()) { req.flash('error', 'Verification link has expired.'); return res.redirect('/login'); }
    user.isEmailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;
    await user.save();
    req.flash('success', 'Your email has been verified. You may now sign in.');
    res.redirect('/login');
  } catch (err) { next(err); }
});

app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/');
  res.render('public/login', { title: `Sign in — ${APP_NAME}`, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' });
});

app.post('/login', authLimiter, async (req, res, next) => {
  try {
    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const { email, password, 'cf-turnstile-response': turnstileToken } = req.body;

    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) { req.flash('error', 'Spam verification failed. Please try again.'); return res.redirect('/login'); }

    if (!email || !password) { req.flash('error', 'Email and password are required.'); return res.redirect('/login'); }

    const lookupEmail = String(email || '').trim().toLowerCase();
    const user = await db.User.findOne({ where: { email: lookupEmail } });
    if (!user) {
      /* Diagnose the most common mistake: an administrator email typed into the
         supporter form. Administrators live in a different table and must use
         /admin/login. */
      const adminWithEmail = await db.Administrator.findOne({ where: { email: lookupEmail }, attributes: ['id'] });
      if (adminWithEmail) {
        console.warn('[AUTH] Sign-in attempted on the SUPPORTER form with an ADMINISTRATOR email — administrators must use /admin/login.', {
          administratorId: adminWithEmail.id, email: maskEmail(lookupEmail), ipHash: hashIp(req.ip),
        });
        req.flash('error', 'That is an administrator account. Please sign in at /admin/login.');
        return res.redirect('/admin/login');
      }
      console.warn('[AUTH] Supporter sign-in failed — no account with that email address.', {
        email: maskEmail(lookupEmail), ipHash: hashIp(req.ip),
      });
      req.flash('error', 'Invalid email or password.');
      return res.redirect('/login');
    }

    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      req.flash('error', 'Account temporarily locked. Please try again later.');
      return res.redirect('/login');
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      user.loginAttempts = (user.loginAttempts || 0) + 1;
      if (user.loginAttempts >= 5) user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      await user.save();
      console.warn('[AUTH] Supporter sign-in failed — password does not match the stored hash.', {
        userId: user.id, email: maskEmail(lookupEmail), attempts: user.loginAttempts, locked: !!user.lockedUntil,
      });
      /* Failed-login security alert to the account owner. */
      await sendTemplatedEmail('failed_login_alert', user.email, mailVariables({
        fullName: user.fullName,
        loginTime: campaignTime(),
        ipAddress: req.ip,
        attempts: user.loginAttempts,
        lockNote: user.lockedUntil ? 'The account is now locked for 15 minutes.' : '',
      }));
      req.flash('error', 'Invalid email or password.');
      return res.redirect('/login');
    }

    /* Email verification is informational only — accounts are active the moment
       they are created, so sign-in is never blocked on it. The confirmation
       email is still sent and the link still works; we just note the state. */
    if (!user.isEmailVerified) {
      console.log('[AUTH] Sign-in with an unverified address (allowed; verification is informational only).', { userId: user.id });
    }

    user.loginAttempts = 0; user.lockedUntil = null; user.lastLoginAt = new Date();
    await user.save();

    /* Sign-in notice. Fire-and-forget so a slow mail server can never delay or
       block the sign-in itself (failures are logged inside sendTemplatedEmail). */
    sendTemplatedEmail('login_notice', user.email, mailVariables({
      fullName: user.fullName,
      loginTime: campaignTime(),
      ipAddress: req.ip,
    })).catch(() => {});

    req.session.userId = user.id;
    req.session.save((err) => { if (err) return next(err); res.redirect('/'); });
  } catch (err) { next(err); }
});

app.post('/logout', (req, res) => { req.session.destroy(() => { res.redirect('/'); }); });

app.get('/forgot-password', (req, res) => {
  res.render('public/forgot-password', { title: `Forgot password — ${APP_NAME}`, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' });
});

app.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const { email, 'cf-turnstile-response': turnstileToken } = req.body;
    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) { req.flash('error', 'Spam verification failed. Please try again.'); return res.redirect('/forgot-password'); }
    const user = await db.User.findOne({ where: { email: String(email || '').toLowerCase() } });
    if (user) {
      const token = makeToken(32);
      user.passwordResetToken = token;
      user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();
      const resetUrl = `${APP_URL}/reset-password?token=${token}&email=${encodeURIComponent(user.email)}`;
      await sendTemplatedEmail('reset_password', user.email, { fullName: user.fullName, resetUrl });
    }
    req.flash('info', 'If an account exists with that email, a password reset link has been sent.');
    res.redirect('/login');
  } catch (err) { next(err); }
});

app.get('/reset-password', async (req, res, next) => {
  try {
    const { token, email } = req.query;
    if (!token || !email) { req.flash('error', 'Invalid reset link.'); return res.redirect('/login'); }
    const user = await db.User.findOne({ where: { email: String(email).toLowerCase() } });
    if (!user || user.passwordResetToken !== token || (user.passwordResetExpires && new Date(user.passwordResetExpires) < new Date())) {
      req.flash('error', 'Invalid or expired reset link.'); return res.redirect('/login');
    }
    res.render('public/reset-password', { title: `Reset password — ${APP_NAME}`, token, email, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' });
  } catch (err) { next(err); }
});

app.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const { token, email, password, confirmPassword, 'cf-turnstile-response': turnstileToken } = req.body;
    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) { req.flash('error', 'Spam verification failed. Please try again.'); return res.redirect(`/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`); }
    if (!isValidPassword(password) || password !== confirmPassword) { req.flash('error', 'Passwords must match and be at least 8 characters.'); return res.redirect(`/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`); }
    const user = await db.User.findOne({ where: { email: String(email || '').toLowerCase() } });
    if (!user || user.passwordResetToken !== token || (user.passwordResetExpires && new Date(user.passwordResetExpires) < new Date())) { req.flash('error', 'Invalid or expired reset link.'); return res.redirect('/login'); }
    user.passwordHash = await bcrypt.hash(password, 12);
    user.passwordResetToken = null; user.passwordResetExpires = null; user.loginAttempts = 0; user.lockedUntil = null;
    await user.save();
    await sendTemplatedEmail('password_changed', user.email, mailVariables({ fullName: user.fullName, changeTime: campaignTime() }));
    req.flash('success', 'Your password has been reset. You may now sign in.');
    res.redirect('/login');
  } catch (err) { next(err); }
});

app.get('/account', requireUser, (req, res) => {
  res.render('public/account', { title: `My Account — ${APP_NAME}` });
});

app.post('/account/profile', requireUser, async (req, res, next) => {
  try {
    const { fullName, phone, gender } = req.body;
    req.user.fullName = sanitizePlainText(fullName, 160);
    req.user.phone = sanitizePlainText(phone, 30);
    req.user.gender = ['male', 'female', 'other', 'prefer_not_to_say'].includes(String(gender)) ? gender : null;
    await req.user.save();
    req.flash('success', 'Profile updated.');
    res.redirect('/account');
  } catch (err) { next(err); }
});

/* Profile photo — the avatar on /account is a label for this file input. The
   picture is compressed in memory first; only the WebP is ever written. */
app.post('/account/avatar', requireUser, avatarUpload, csrfAfterUpload, async (req, res, next) => {
  try {
    if (!req.file) {
      req.flash('error', 'Choose an image file to use as your profile photo.');
      return res.redirect('/account');
    }
    let saved;
    try {
      saved = await saveCompressedAvatar(req.file);
    } catch (err) {
      console.error('[UPLOAD] Profile picture could not be compressed:', err.message);
      req.flash('error', 'That picture could not be processed. Please try a JPG, PNG or WebP image.');
      return res.redirect('/account');
    }
    const previous = req.user.avatarPath;
    req.user.avatarPath = saved.publicPath;
    await req.user.save();
    if (previous && previous !== saved.publicPath) await deleteAvatarFile(previous);
    req.flash('success', 'Profile photo updated.');
    res.redirect('/account');
  } catch (err) { next(err); }
});

app.post('/account/avatar/remove', requireUser, async (req, res, next) => {
  try {
    await deleteAvatarFile(req.user.avatarPath);
    req.user.avatarPath = null;
    await req.user.save();
    req.flash('success', 'Profile photo removed.');
    res.redirect('/account');
  } catch (err) { next(err); }
});

app.post('/account/password', requireUser, async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const match = await bcrypt.compare(currentPassword, req.user.passwordHash);
    if (!match) { req.flash('error', 'Current password is incorrect.'); return res.redirect('/account'); }
    if (!isValidPassword(newPassword) || newPassword !== confirmPassword) { req.flash('error', 'New passwords must match and be at least 8 characters.'); return res.redirect('/account'); }
    req.user.passwordHash = await bcrypt.hash(newPassword, 12);
    await req.user.save();
    sendTemplatedEmail('password_changed', req.user.email, mailVariables({ fullName: req.user.fullName, changeTime: campaignTime() })).catch(() => {});
    req.flash('success', 'Password changed successfully.');
    res.redirect('/account');
  } catch (err) { next(err); }
});

/* -------- AI Assistant -------- */
/* -------------------------------------------------------------------------
   CAMPAIGN WEBSITE RETRIEVAL — always searched before the open web.

   The assistant answers from this campaign's own pages first. Retrieval runs
   over every published content type (biography, manifesto, scorecard, news,
   media library, events) plus the site-wide title index and the contact
   settings, so a question is matched against the WHOLE website before any
   external provider is contacted. Only when the site itself is thin on a
   topic does the chat handler run an external search, and the prompt then
   asks the model to compare the two versions and prefer the campaign's.
   ------------------------------------------------------------------------- */

/* --- campaign-site search helpers (pure functions; unit-tested) --- */
const SITE_SEARCH_STOPWORDS = new Set(
  ('a,about,above,after,again,against,all,almost,also,am,an,and,another,any,anyone,anything,are,around,as,at,back,be,because,' +
    'been,before,being,below,between,both,but,by,came,can,cannot,could,did,do,does,doing,done,down,during,each,either,else,' +
    'enough,even,ever,every,everything,few,find,first,for,from,further,get,gist,give,go,going,got,had,has,have,having,he,her,' +
    'here,hers,herself,him,himself,his,how,i,if,in,into,is,it,its,itself,just,know,last,least,less,let,like,list,made,make,many,' +
    'may,me,might,more,most,much,must,my,myself,need,no,nor,not,now,of,off,on,once,one,only,or,other,others,ought,our,ours,' +
    'ourselves,out,over,own,please,put,really,said,same,say,says,see,she,should,show,since,so,some,someone,something,still,such,' +
    'take,tell,than,that,the,their,theirs,them,themselves,then,there,these,they,thing,things,this,those,through,to,too,under,' +
    'until,up,upon,us,use,used,very,want,was,way,we,well,went,were,what,when,where,whether,which,while,who,whom,why,will,with,' +
    'within,without,would,yet,you,your,yours,yourself,yourselves,explain,describe').split(',')
);

/* Plural/singular variants so "roads" also matches "road" (and vice versa). */
function siteSearchVariants(term) {
  const t = String(term || '').toLowerCase().trim();
  if (!t) return [];
  const variants = [t];
  if (t.length > 4 && t.endsWith('ies')) variants.push(`${t.slice(0, -3)}y`);
  else if (t.length > 4 && t.endsWith('es')) variants.push(t.slice(0, -2));
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) variants.push(t.slice(0, -1));
  return variants;
}

/* Keywords of a question, stopwords and one-letter noise removed. */
function extractSiteSearchTerms(question, max = 8) {
  const words = String(question || '').toLowerCase().match(/[a-z0-9][a-z0-9'’\-]*/g) || [];
  const seen = new Set();
  const terms = [];
  for (const word of words) {
    const w = word.replace(/[’']s$/, '').replace(/[’']/g, '');
    if (!w) continue;
    if (/^\d+$/.test(w)) { if (w.length < 4) continue; }
    else if (w.length < 3 || SITE_SEARCH_STOPWORDS.has(w)) continue;
    if (seen.has(w)) continue;
    seen.add(w);
    terms.push(w);
    if (terms.length >= max) break;
  }
  return terms;
}

/* How many of the question's keywords an entry contains (0 = no match). */
function scoreSiteEntry(text, terms) {
  if (!text || !Array.isArray(terms) || terms.length === 0) return 0;
  const haystack = String(text).toLowerCase();
  let score = 0;
  terms.forEach((term) => {
    if (siteSearchVariants(term).some((variant) => haystack.includes(variant))) score += 1;
  });
  return score;
}

/* Every citation the assistant prints must be a complete URL, never a bare
   path such as /about — the model is told so and this helper enforces it. */
function absoluteUrl(target, baseUrl) {
  const value = String(target || '');
  if (/^https?:\/\//i.test(value)) return value;
  const base = String(baseUrl || APP_URL || '').replace(/\/+$/, '');
  if (!base) return value;
  return `${base}${value.startsWith('/') ? '' : '/'}${value}`;
}

/* How well the website answered the question — drives the web-search decision. */
function siteHitStrength(bestScore, matchCount, termCount) {
  if (!matchCount || bestScore <= 0) return 'none';
  if (bestScore >= 2 || matchCount >= 3 || termCount <= 2) return 'strong';
  return 'weak';
}
/* --- end campaign-site search helpers --- */


async function retrieveSiteContext(question, options = {}) {
  const text = String(question || '').trim();
  const baseUrl = options.baseUrl || APP_URL;
  const terms = extractSiteSearchTerms(text);
  const phrase = `%${text.slice(0, 160)}%`;

  /* One OR clause per model: every keyword (plus its plural/singular variant)
     and the untokenised phrase, in case the question is an exact title. */
  const match = (fields) => {
    const or = [];
    terms.forEach((term) => {
      siteSearchVariants(term).forEach((variant) => {
        const like = `%${variant}%`;
        fields.forEach((field) => or.push({ [field]: { [Op.like]: like } }));
      });
    });
    or.push({ [fields[0]]: { [Op.like]: phrase } });
    return { [Op.or]: or };
  };

  const nothingFound = { terms, text: '', matchCount: 0, bestScore: 0, strength: 'none' };

  let about = [];
  let manifesto = [];
  let publications = [];
  let news = [];
  let media = [];
  let events = [];
  let settings = [];
  try {
    [about, manifesto, publications, news, media, events, settings] = await Promise.all([
      db.AboutContent.findAll({ where: { isPublished: true, ...match(['title', 'contentPlain']) }, limit: 40 }),
      db.ManifestoSector.findAll({ where: { isPublished: true, ...match(['name', 'summary', 'contentPlain']) }, limit: 40 }),
      db.ScorecardPublication.findAll({ where: { isPublished: true }, include: [{ model: db.ScorecardPage, as: 'pages', where: { isPublished: true }, required: false }], limit: 20 }),
      db.NewsPost.findAll({ where: { isPublished: true, ...match(['title', 'excerpt', 'contentPlain']) }, limit: 40 }),
      db.MediaItem.findAll({ where: { isPublished: true, ...match(['title', 'description']) }, limit: 40 }),
      db.CampaignEvent.findAll({ where: { isPublished: true, ...match(['title', 'description', 'location']) }, limit: 20 }),
      db.SiteSetting.findAll({ limit: 200 }),
    ]);
  } catch (err) {
    console.warn('[AI] Campaign site retrieval failed:', err.message);
    return nothingFound;
  }
  /* Score every candidate against the question's keywords, keep the matches
     and rank them so the strongest campaign evidence reaches the model first. */
  const entries = [];
  const consider = (entry) => {
    const haystack = `${entry.title || ''} ${entry.body || ''}`;
    const score = terms.length ? scoreSiteEntry(haystack, terms) : 1;
    if (score > 0) entries.push({ ...entry, score });
  };

  about.forEach((row) => consider({
    type: 'About page',
    title: row.title || row.sectionKey,
    url: absoluteUrl(`/about#section-${row.sectionKey}`, baseUrl),
    body: row.contentPlain || '',
  }));
  manifesto.forEach((row) => consider({
    type: 'Manifesto sector',
    title: row.name,
    url: absoluteUrl(`/manifesto/${row.slug}`, baseUrl),
    body: [row.summary, row.contentPlain].filter(Boolean).join(' — '),
  }));
  publications.forEach((row) => {
    const pages = (row.pages || [])
      .slice(0, 6)
      .map((pg) => `Page ${pg.pageNumber}${pg.title ? ` (${pg.title})` : ''}: ${pg.caption || ''}`)
      .join(' ');
    consider({
      type: 'Scorecard publication',
      title: row.title,
      url: absoluteUrl('/scorecard', baseUrl),
      body: [row.description, pages].filter(Boolean).join(' '),
    });
  });
  news.forEach((row) => consider({
    type: 'News post',
    title: row.title,
    url: absoluteUrl('/media', baseUrl),
    body: [row.excerpt, row.contentPlain].filter(Boolean).join(' — '),
  }));
  media.forEach((row) => consider({
    type: 'Media library item',
    title: row.title,
    url: absoluteUrl('/media', baseUrl),
    body: [row.description, row.mediaType].filter(Boolean).join(' — '),
  }));
  events.forEach((row) => consider({
    type: 'Campaign event',
    title: row.title,
    url: absoluteUrl('/', baseUrl),
    body: [row.description, row.location].filter(Boolean).join(' — '),
  }));

  /* Contact details and slogans from the site settings answer contact
     questions from the website instead of the open web. */
  const settingLines = settings
    .filter((row) => /contact|email|phone|address|office|slogan|tagline|site_name|facebook|twitter|instagram|youtube|whatsapp|social/i.test(row.key || ''))
    /* never expose credentials or e-mail templates to the model */
    .filter((row) => !/password|secret|token|api_key|smtp|template|acknowledgement|reply/i.test(row.key || ''))
    .map((row) => ({ key: row.key, value: sanitizePlainText(row.value || '', 180) }))
    .filter((row) => row.value)
    .slice(0, 12)
    .map((row) => `${row.key}: ${row.value}`);

  entries.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)));

  const bestScore = entries.length ? entries[0].score : 0;
  const perEntry = entries.length > 8 ? 900 : 1400;
  const blocks = [];
  let used = 0;
  for (const entry of entries) {
    if (blocks.length >= 14 || used >= 9000) break;
    const bodyText = String(entry.body || '').replace(/\s+/g, ' ').trim().slice(0, perEntry);
    const block = `[${blocks.length + 1}] ${entry.type} — ${entry.title}\nSource: ${entry.url}\n${bodyText}`.trim();
    blocks.push(block);
    used += block.length;
  }
  if (settingLines.length) blocks.push(`Campaign contact details (site settings):\n${settingLines.join('\n')}`);

  return {
    terms,
    text: blocks.join('\n\n').slice(0, 10000),
    matchCount: entries.length,
    bestScore,
    strength: siteHitStrength(bestScore, entries.length, terms.length),
  };
}

/* -------------------------------------------------------------------------
   SITE INDEX — a compact catalogue of everything published on the website.
   Cached for a minute; it lets the assistant locate content whose wording
   does not match the question's keywords, and shows the full breadth of the
   campaign site before any external source is considered.
   ------------------------------------------------------------------------- */

let _siteIndexCache = { at: 0, baseUrl: '', text: '' };

async function buildSiteIndex(baseUrl) {
  const base = String(baseUrl || APP_URL || '').replace(/\/+$/, '');
  if (_siteIndexCache.text && _siteIndexCache.baseUrl === base && Date.now() - _siteIndexCache.at < 60000) return _siteIndexCache.text;
  try {
    const [aboutCount, sectors, news, mediaCount, events, publications] = await Promise.all([
      db.AboutContent.count({ where: { isPublished: true } }),
      db.ManifestoSector.findAll({ where: { isPublished: true }, attributes: ['name'], order: [['sortOrder', 'ASC']], limit: 20 }),
      db.NewsPost.findAll({ where: { isPublished: true }, attributes: ['title'], order: [['publishedAt', 'DESC']], limit: 12 }),
      db.MediaItem.count({ where: { isPublished: true } }),
      db.CampaignEvent.findAll({ where: { isPublished: true }, attributes: ['title', 'location', 'startsAt'], order: [['startsAt', 'ASC']], limit: 6 }),
      db.ScorecardPublication.findAll({ where: { isPublished: true }, attributes: ['title'], order: [['sortOrder', 'ASC']], limit: 8 }),
    ]);
    const lines = [`Public pages: ${absoluteUrl('/', base)} (home), ${absoluteUrl('/about', base)}, ${absoluteUrl('/manifesto', base)}, ${absoluteUrl('/scorecard', base)}, ${absoluteUrl('/media', base)}, ${absoluteUrl('/live', base)}, ${absoluteUrl('/contact', base)}`];
    if (aboutCount) lines.push(`About: ${aboutCount} published biography section(s) on ${absoluteUrl('/about', base)}`);
    if (sectors.length) lines.push(`Manifesto sectors on ${absoluteUrl('/manifesto', base)}: ${sectors.map((s) => s.name).join('; ')}`);
    if (publications.length) lines.push(`Scorecard publications on ${absoluteUrl('/scorecard', base)}: ${publications.map((p) => p.title).join('; ')}`);
    if (news.length) lines.push(`Latest news headlines on ${absoluteUrl('/media', base)}: ${news.map((n) => n.title).join('; ')}`);
    if (mediaCount) lines.push(`Media library: ${mediaCount} published item(s) on ${absoluteUrl('/media', base)}`);
    if (events.length) {
      const list = events.map((e) => {
        const when = e.startsAt ? new Date(e.startsAt).toISOString().slice(0, 10) : '';
        return `${e.title}${e.location ? ` (${e.location})` : ''}${when ? ` on ${when}` : ''}`;
      });
      lines.push(`Campaign events (listed on ${absoluteUrl('/', base)}): ${list.join('; ')}`);
    }
    _siteIndexCache = { at: Date.now(), baseUrl: base, text: lines.join('\n').slice(0, 3200) };
  } catch (err) {
    console.warn('[AI] Site index unavailable:', err.message);
    _siteIndexCache = { at: Date.now(), baseUrl: base, text: '' };
  }
  return _siteIndexCache.text;
}

/* Questions that explicitly ask about the outside world still deserve a web
   search even when the website has a strong match. */
const EXTERNAL_SEARCH_HINTS = /\b(latest|breaking|today|yesterday|tonight|this week|this month|currently|current|recent|recently|newest|according to|outside|external|compare|comparison|critics?|opposition|analysts?|polls?|survey|international|foreign|fact.?check|verify|other sources?|online|internet|google|trending)\b/i;

/* Internal first: the web is only consulted when the website cannot answer. */
function shouldUseExternalSearch(question, site, config) {
  if (!config || !config.webSearchEnabled) return false;
  if (!site || site.strength === 'none' || site.strength === 'weak') return true;
  return EXTERNAL_SEARCH_HINTS.test(String(question || ''));
}

/* Builds the grounded user turn: campaign content and site map first, the
   optional external results last, plus the comparison rules. */
function buildGroundedPrompt({ question, site, siteIndex, externalContext, externalAttempted, baseUrl }) {
  const sections = [];
  const exampleUrl = absoluteUrl('/about', baseUrl);
  sections.push(
    'SEARCH ORDER — follow it strictly:\n' +
      "1. CAMPAIGN WEBSITE CONTENT below was pulled from this campaign's own published pages. It is the authoritative record — answer from it first.\n" +
      '2. SITE MAP lists everything else published on the website; use it to point the user to the right page when the excerpts do not cover the question.\n' +
      '3. Only reach for EXTERNAL WEB RESULTS when the campaign content does not answer the question.\n' +
      '4. If both cover the same point, compare them: say whether they agree, prefer the campaign version, and flag any difference with its source.\n' +
      `5. You may include AT MOST TWO links in the whole answer. Pick only the page (or pages) the reader most needs and write the full URL including the scheme and domain (for example ${exampleUrl} — never a bare path such as /about). When more pages are relevant, mention them by name instead of linking every one, and never end the answer with a list of links.`
  );
  const termList = site && site.terms && site.terms.length ? site.terms.join(', ') : 'the question text';
  sections.push(`CAMPAIGN WEBSITE CONTENT (matched on: ${termList}):\n${(site && site.text) || '(No published campaign page matched these keywords.)'}`);
  if (siteIndex) sections.push(`SITE MAP (all published campaign content):\n${siteIndex}`);
  if (externalContext) {
    sections.push(`EXTERNAL WEB RESULTS (secondary, may be unverified — label them and cite the source):\n${externalContext}`);
  } else if (externalAttempted) {
    sections.push('EXTERNAL WEB RESULTS: a web search was attempted but returned nothing usable.');
  } else {
    sections.push('EXTERNAL WEB RESULTS: none requested — the campaign website content above is sufficient. Do not speculate beyond it.');
  }
  sections.push(`User question: ${question}`);
  return sections.join('\n\n');
}


/* -------------------------------------------------------------------------
   SearXNG web search adapter.
   Requires WEB_SEARCH_ENDPOINT to point at a SearXNG instance whose
   settings.yml enables the `json` format (see deploy/searxng/).
   ------------------------------------------------------------------------- */

async function searchWithSearxng(query, options = {}) {
  const endpoint = process.env.WEB_SEARCH_ENDPOINT;
  if (!endpoint) return null;

  const params = new URLSearchParams();
  params.set('q', query);
  params.set('format', 'json');
  params.set('categories', options.categories || 'general');
  params.set('language', options.language || 'en');
  params.set('safesearch', options.safeSearch || '0');
  if (options.timeRange) params.set('time_range', options.timeRange);

  /* Build the final URL, preserving any query string already in the endpoint. */
  const url = new URL(endpoint);
  url.search = params.toString();

  try {
    const headers = { Accept: 'application/json' };
    if (process.env.WEB_SEARCH_API_KEY) {
      headers.Authorization = `Bearer ${process.env.WEB_SEARCH_API_KEY}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), clampInt(options.timeoutMs, 500, 8000, AI_SEARCH_TIMEOUT_MS));

    const resp = await fetch(url.toString(), { headers, signal: controller.signal });
    clearTimeout(timeout);

    if (!resp.ok) {
      console.warn(`[SEARXNG] HTTP ${resp.status} for query "${query.slice(0, 80)}"`);
      return null;
    }

    const data = await resp.json();

    /* SearXNG returns { results: [ { title, url, content, engine, score, ... } ] } */
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) return null;

    /* Limit how much we feed the model — top 5 is plenty and keeps the
       augmented prompt inside the model's context budget. */
    const top = results.slice(0, 5);

    const lines = top.map((r, i) => {
      const title = sanitizePlainText(r.title || '(untitled)', 200);
      const snippet = sanitizePlainText(r.content || r.snippet || '', 400);
      const source = r.engine ? ` — ${sanitizePlainText(r.engine, 40)}` : '';
      const urlStr = r.url ? ` <${r.url}>` : '';
      return `[${i + 1}] ${title}${source}${urlStr}\n${snippet}`;
    });

    return (
      `SearXNG results for "${query}":\n\n` + lines.join('\n\n')
    ).slice(0, 6000);
  } catch (err) {
    if (err.name === 'AbortError') {
      console.warn('[SEARXNG] Request timed out');
    } else {
      console.warn('[SEARXNG] Request failed:', err.message);
    }
    return null;
  }
}

/* ---------------------------------------------------------------------------
   Web search for the assistant.
   Tavily is the primary provider (TAVILY_API_KEY placeholder); the SearXNG
   endpoint in WEB_SEARCH_ENDPOINT remains the fallback. Both return the same
   plain-text block, so the prompt builder is provider-agnostic.
   ------------------------------------------------------------------------- */
async function searchWithTavily(query, options = {}) {
  const apiKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), clampInt(options.timeoutMs, 500, 10000, AI_SEARCH_TIMEOUT_MS));

    const resp = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        topic: options.topic || 'general',
        search_depth: options.searchDepth || 'basic',
        max_results: Math.min(Math.max(parseInt(options.maxResults, 10) || 5, 1), 10),
        include_answer: false,
        include_raw_content: false,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!resp.ok) {
      const body = await resp.text();
      console.warn(`[TAVILY] HTTP ${resp.status} for "${query.slice(0, 80)}": ${body.slice(0, 200)}`);
      return null;
    }

    const data = await resp.json();
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) {
      console.warn('[TAVILY] No results for:', query.slice(0, 80));
      return null;
    }

    const lines = results.slice(0, 5).map((r, i) => {
      const title = sanitizePlainText(r.title || '(untitled)', 200);
      const snippet = sanitizePlainText(r.content || '', 400);
      const urlStr = r.url ? ` <${r.url}>` : '';
      return `[${i + 1}] ${title}${urlStr}\n${snippet}`;
    });

    console.log('[TAVILY] Search ok', { query: query.slice(0, 80), results: results.length });
    return (`Tavily results for "${query}":\n\n` + lines.join('\n\n')).slice(0, 6000);
  } catch (err) {
    console.warn('[TAVILY] Request failed:', err.name === 'AbortError' ? 'timeout' : err.message);
    return null;
  }
}

/* Primary provider first, then the configured fallback. */
async function externalWebSearch(query, options = {}) {
  if ((process.env.TAVILY_API_KEY || '').trim()) {
    const tavily = await searchWithTavily(query, options);
    if (tavily) return tavily;
    console.warn('[SEARCH] Tavily returned nothing — falling back to SearXNG.');
  }
  return searchWithSearxng(query, options);
}

function buildSystemPrompt(config) {
  return (config.systemInstructions || '') +
    '\n\nIMPORTANT RULES:\n- Never fabricate achievements, statistics, quotations, promises or news.\n' +
    '- Always look at the campaign website content supplied with the question BEFORE any external source: the website is the authoritative record of this campaign.\n' +
    '- Only use external or web results when the campaign website does not answer the question, or when the user explicitly asks for outside/latest information, and then compare the two.\n' +
    '- Clearly distinguish verified campaign information from external or unverified reports.\n' +
    '- LINK BUDGET: include at most TWO links in the whole answer, and only when a link genuinely helps the reader — never one link per point, never a list of links at the end, never the same link twice. When several pages are relevant, choose the single most useful one and name the others in words.\n' +
    '- Any link you do give must be a complete URL (https://host/path), never a bare path such as /about.\n' +
    '- Politely decline abusive, harassing or misinformation requests.\n' +
    '- Answer in a professional, respectful and campaign-aligned tone.';
}

/* -------------------------------------------------------------------------
   Assistant latency budget.
   The assistant must answer in under 10 seconds on a healthy connection, so
   every stage is bounded: the campaign-context lookup, the optional web
   search, each provider/model attempt and the reply as a whole. The chat
   endpoint streams tokens over SSE, so the first words paint almost
   immediately even when the model needs longer to finish.
   ------------------------------------------------------------------------- */
function clampInt(value, min, max, fallback) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const AI_REPLY_BUDGET_MS = clampInt(process.env.AI_REPLY_BUDGET_MS, 4000, 25000, 9000);
const AI_MODEL_TIMEOUT_MS = clampInt(process.env.AI_MODEL_TIMEOUT_MS, 2000, 20000, 7000);
const AI_CONTEXT_BUDGET_MS = clampInt(process.env.AI_CONTEXT_BUDGET_MS, 500, 8000, 2500);
const AI_SEARCH_TIMEOUT_MS = clampInt(process.env.AI_SEARCH_TIMEOUT_MS, 800, 8000, 3000);

/* Resolves with the promise's value, or with `fallback` when it takes too long:
   an optional, slow step must never delay the reply. */
function withDeadline(promise, ms, fallback) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(50, ms));
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* A model that answered "not found / invalid", or that never produced a token
   before its timeout, is remembered — one dead name must never cost a
   round-trip on every single message. */
const aiDeadModels = new Map();
const AI_DEAD_MODEL_TTL_MS = 30 * 60 * 1000;
const AI_SILENT_MODEL_TTL_MS = 5 * 60 * 1000;
function aiModelIsDead(provider, model) {
  const key = `${provider}:${model}`;
  const entry = aiDeadModels.get(key);
  if (!entry) return false;
  if (Date.now() - entry.at > entry.ttl) { aiDeadModels.delete(key); return false; }
  return true;
}
function aiNoteModelFailure(provider, model, err) {
  const message = String((err && err.message) || '');
  const missing = /\b(400|404)\b/.test(message) && /(not[ _-]?found|invalid|unsupported|does not exist|not exist)/i.test(message);
  const silent = /aborted|timed out|timeout/i.test(message);
  if (!missing && !silent) return;
  aiDeadModels.set(`${provider}:${model}`, {
    at: Date.now(),
    ttl: missing ? AI_DEAD_MODEL_TTL_MS : AI_SILENT_MODEL_TTL_MS,
  });
  console.warn(`[AI] ${provider} model "${model}" deprioritised (${missing ? 'unavailable' : 'silent'}):`, message.slice(0, 160));
}

/* Yields each `data:` payload of a text/event-stream body (Gemini and Groq both
   send one JSON object per event). */
async function* readSseData(response) {
  if (!response.body || typeof response.body.getReader !== 'function') return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
      let split = buffer.indexOf('\n\n');
      while (split >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        for (const line of block.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload) yield payload;
        }
        split = buffer.indexOf('\n\n');
      }
    }
  } finally {
    try { reader.releaseLock(); } catch (_) { /* already released */ }
  }
}

/* -------------------------------------------------------------------------
   Link budget.
   Answers were ending with a wall of links. The assistant may cite at most
   AI_MAX_LINKS_PER_REPLY links (2 by default): the prompt asks for it and this
   trims anything extra, keeping the words of a link but dropping the address.
   ------------------------------------------------------------------------- */
const AI_MAX_LINKS_PER_REPLY = clampInt(process.env.AI_MAX_LINKS_PER_REPLY, 0, 6, 2);

function trimLinksInText(text, budget) {
  const stash = [];
  let work = String(text).replace(/\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (match, label) => {
    if (budget.remaining > 0) {
      budget.remaining -= 1;
      stash.push(match);
      return `\u0000${stash.length - 1}\u0000`;
    }
    /* Out of budget: keep the words, drop the address. */
    return label;
  });
  work = work.replace(/https?:\/\/[^\s<>)\]]+/g, (url) => {
    if (budget.remaining > 0) { budget.remaining -= 1; return url; }
    return '';
  });
  work = work.replace(/\u0000(\d+)\u0000/g, (match, index) => stash[Number(index)]);
  /* Tidy what the removals left behind (dangling "at …" / empty brackets). */
  return work
    .replace(/\(\s*\)/g, '')
    .replace(/\b(?:at|on|via|from|visit|see)\s+(?=(?:or|and)\b|[.,;:!?]|$)/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/[ \t]+$/gm, '');
}

/* Trims a complete reply (used by the non-streaming path). */
function limitReplyLinks(text, maxLinks = AI_MAX_LINKS_PER_REPLY) {
  if (!text) return text;
  const budget = { remaining: maxLinks };
  return trimLinksInText(text, budget);
}

/* Streams text safely: it releases whole sentences/paragraphs so a URL is never
   cut in half, and applies the link budget to whatever it releases. */
function createLinkBudgeter(maxLinks = AI_MAX_LINKS_PER_REPLY) {
  const budget = { remaining: maxLinks };
  let pending = '';
  const boundary = /[.!?…](?=\s)|\n{2,}|<\/(?:p|li|h\d|div)>/;

  function release(text) {
    if (!text) return '';
    return trimLinksInText(text, budget);
  }

  return {
    push(delta) {
      pending += String(delta || '');
      let out = '';
      let match = boundary.exec(pending);
      while (match) {
        const cut = match.index + match[0].length;
        out += release(pending.slice(0, cut));
        pending = pending.slice(cut);
        match = boundary.exec(pending);
      }
      return out;
    },
    flush() {
      const rest = pending;
      pending = '';
      return release(rest);
    },
  };
}

async function callGemini(apiKey, modelId, systemPrompt, history, userMessage, options = {}) {

  const timeoutMs = options.timeoutMs || AI_MODEL_TIMEOUT_MS;
  const firstTokenTimeoutMs = options.firstTokenTimeoutMs || timeoutMs;
  const onDelta = typeof options.onDelta === 'function' ? options.onDelta : null;
  const contents = history.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] }));
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  if (!onDelta) {
    /* Non-streaming path (admin health check and the JSON fallback), bounded so
       a hung socket can never hold the endpoint open. */
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: modelId, systemInstruction: systemPrompt }, { timeout: timeoutMs });
    const result = await withDeadline(model.generateContent({ contents }), timeoutMs, null);
    if (!result) throw new Error(`Gemini ${modelId}: timed out after ${timeoutMs} ms`);
    return { text: result.response.text(), provider: 'gemini', model: modelId };
  }

  /* Streaming path: the REST endpoint emits `data:` chunks we forward as they
     arrive — that is what makes the assistant feel instant. A short leash
     applies until the first token, then the full model timeout: a model that
     never starts costs little, a model that is answering is never cut off. */
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), firstTokenTimeoutMs);
  let sawToken = false;
  /* The caller (the parallel race) can drop this attempt when another provider
     answers first. */
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}`
      + `:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.2, maxOutputTokens: 1200 },
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`Gemini ${resp.status}: ${body.slice(0, 300)}`);
    }
    let full = '';
    for await (const payload of readSseData(resp)) {
      let data = null;
      try { data = JSON.parse(payload); } catch (_) { continue; }
      const candidate = data && data.candidates && data.candidates[0];
      const parts = (candidate && candidate.content && candidate.content.parts) || [];
      const delta = parts.map((part) => part.text || '').join('');
      if (!delta) continue;
      if (!sawToken) {
        sawToken = true;
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), timeoutMs);
      }
      full += delta;
      onDelta(delta);
    }
    return { text: full.trim(), provider: 'gemini', model: modelId };
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(apiKey, modelId, systemPrompt, history, userMessage, options = {}) {
  const timeoutMs = options.timeoutMs || AI_MODEL_TIMEOUT_MS;
  const firstTokenTimeoutMs = options.firstTokenTimeoutMs || timeoutMs;
  const onDelta = typeof options.onDelta === 'function' ? options.onDelta : null;
  const messages = [{ role: 'system', content: systemPrompt }];
  history.forEach((h) => messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content }));
  messages.push({ role: 'user', content: userMessage });

  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), onDelta ? firstTokenTimeoutMs : timeoutMs);
  let sawToken = false;
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: onDelta ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify({ model: modelId, messages, temperature: 0.2, max_tokens: 1200, stream: Boolean(onDelta) }),
      signal: controller.signal,
    });
    if (!resp.ok) { const body = await resp.text(); throw new Error(`Groq ${resp.status}: ${body.slice(0, 300)}`); }
    if (!onDelta) {
      const data = await resp.json();
      const choice = data && data.choices && data.choices[0];
      return { text: (choice && choice.message && choice.message.content) || '', provider: 'groq', model: modelId };
    }
    let full = '';
    for await (const payload of readSseData(resp)) {
      if (payload === '[DONE]') break;
      let data = null;
      try { data = JSON.parse(payload); } catch (_) { continue; }
      const choice = data && data.choices && data.choices[0];
      const delta = (choice && choice.delta && choice.delta.content) || '';
      if (!delta) continue;
      if (!sawToken) {
        sawToken = true;
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), timeoutMs);
      }
      full += delta;
      onDelta(delta);
    }
    return { text: full.trim(), provider: 'groq', model: modelId };
  } finally {
    clearTimeout(timer);
  }
}

/* The configuration row changes rarely; a short cache keeps a database
   round-trip off every message (invalidated when the admin saves the form). */
let _aiConfigCache = { at: 0, value: null };
async function getAiConfigCached() {
  if (_aiConfigCache.value && Date.now() - _aiConfigCache.at < 10000) return _aiConfigCache.value;
  const value = await db.AiConfiguration.findOne();
  _aiConfigCache = { at: Date.now(), value };
  return value;
}
function invalidateAiConfigCache() { _aiConfigCache = { at: 0, value: null }; }

function recordAiConversation(fields) {
  db.AiConversation.create(fields).catch((err) => console.warn('[AI] Could not store conversation:', err.message));
}

/* Campaign content, the site map and (only when needed) the web — gathered
   together and capped, so a slow source can never delay the answer. */
async function buildAssistantContext({ question, config, baseUrl, deadline }) {
  const budget = Math.max(500, Math.min(AI_CONTEXT_BUDGET_MS, deadline - Date.now()));
  const sitePromise = retrieveSiteContext(question, { baseUrl });
  const indexPromise = buildSiteIndex(baseUrl).catch(() => '');
  /* A question about the outside world starts searching immediately, in
     parallel with the campaign lookup, instead of after it. */
  const earlySearch = (config.webSearchEnabled && EXTERNAL_SEARCH_HINTS.test(question))
    ? externalWebSearch(question, { timeoutMs: Math.min(AI_SEARCH_TIMEOUT_MS, budget) }).catch(() => null)
    : null;

  const site = await withDeadline(sitePromise, budget, {
    terms: [], text: '', matchCount: 0, bestScore: 0, strength: 'none',
  });
  const siteIndex = await withDeadline(indexPromise, budget, '');
  const searchWeb = shouldUseExternalSearch(question, site, config);
  let externalContext = '';
  if (searchWeb) {
    const remaining = Math.max(900, Math.min(AI_SEARCH_TIMEOUT_MS, deadline - Date.now()));
    externalContext = (earlySearch
      ? await earlySearch
      : await externalWebSearch(question, { timeoutMs: remaining }).catch(() => null)) || '';
  }
  return { site, siteIndex, externalContext, externalAttempted: searchWeb };
}

/* Models for one provider, fastest-looking first: the models the key actually
   lists, small/"lite" variants ahead of the heavy ones, dead names skipped. */
async function aiCandidatesFor(provider, config, apiKey, deadline) {
  const configuredRaw = provider === 'gemini'
    ? [config.geminiPrimaryModel || DEFAULT_GEMINI_MODEL, ...(config.geminiFallbackModels || '').split(',')]
    : (config.groqModels || process.env.GROQ_MODELS || '').split(',');
  const configured = configuredRaw.map((name) => String(name || '').trim()).filter(Boolean);
  const cache = provider === 'gemini' ? geminiModelCache : groqModelCache;
  let discovered = cache.models;
  if (!discovered.length && deadline - Date.now() > 2500) {
    discovered = await withDeadline(
      provider === 'gemini' ? listGeminiModels(apiKey) : listGroqModels(apiKey),
      2500,
      []
    );
  }
  const ordered = [...configured.filter((name) => discovered.includes(name)), ...discovered];
  /* Discovery unavailable (network hiccup): trust the configuration. */
  if (!discovered.length) ordered.push(...configured);
  const unique = [...new Set(ordered)];
  /* Small/„lite" models start answering much sooner; they go first so the
     assistant's first words arrive inside the budget. */
  const small = unique.filter((name) => /lite|mini|small|instant|oss-20b/i.test(name));
  const rest = unique.filter((name) => !small.includes(name));
  return [...small, ...rest].filter((name) => !aiModelIsDead(provider, name)).slice(0, 4);
}

/* Answers from the fastest provider: the first model of each provider is raced
   in parallel and the rest are walked sequentially if nothing streams in time.
   That keeps a slow, overloaded or broken provider from delaying the reply. */
async function generateAssistantReply({ config, systemPrompt, history, userMessage, onDelta, deadline }) {
  const providerOrder = config.primaryProvider === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];
  const apiKeys = { gemini: process.env.GEMINI_API_KEY, groq: process.env.GROQ_API_KEY };
  const plan = [];
  for (const provider of providerOrder) {
    if (!apiKeys[provider]) continue;
    const models = await aiCandidatesFor(provider, config, apiKeys[provider], deadline);
    if (models.length) plan.push({ provider, models, apiKey: apiKeys[provider] });
  }
  if (!plan.length) return { text: '', provider: null, model: null, error: new Error('No AI provider is configured.') };

  let lastError = null;
  let winnerLane = null;
  let winnerText = '';
  const controllers = [];
  const abortOtherLanes = (keep) => {
    controllers.forEach((entry) => {
      if (entry.lane !== keep) { try { entry.controller.abort(); } catch (_) { /* already aborted */ } }
    });
  };
  const callFor = (provider) => (provider === 'gemini' ? callGemini : callGroq);

  const lanes = plan.map((entry) => ({ provider: entry.provider, model: entry.models[0] }));
  const raceTimeoutMs = Math.max(1500, Math.min(AI_MODEL_TIMEOUT_MS, deadline - Date.now() - 500));
  const outcomes = await Promise.all(lanes.map((lane) => {
    const controller = new AbortController();
    controllers.push({ lane, controller });
    return callFor(lane.provider)(apiKeys[lane.provider], lane.model, systemPrompt, history, userMessage, {
      timeoutMs: raceTimeoutMs,
      /* Short leash until the first token: the loser must not linger. */
      firstTokenTimeoutMs: Math.max(1200, Math.min(2200, Math.round(raceTimeoutMs * 0.4))),
      signal: controller.signal,
      onDelta: (delta) => {
        if (winnerLane && winnerLane !== lane) return;
        if (!winnerLane) { winnerLane = lane; abortOtherLanes(lane); }
        winnerText += delta;
        if (onDelta) onDelta(delta);
      },
    }).then((reply) => ({ lane, reply })).catch((error) => ({ lane, error }));
  }));

  if (winnerLane) {
    const win = outcomes.find((outcome) => outcome.lane === winnerLane);
    if (win && win.reply && win.reply.text) return win.reply;
    if (winnerText.trim()) return { text: winnerText.trim(), provider: winnerLane.provider, model: winnerLane.model };
  }
  /* Non-streaming callers (JSON fallback, admin health check) have no deltas. */
  const settled = outcomes.find((outcome) => outcome.reply && outcome.reply.text);
  if (!onDelta && settled) return settled.reply;

  outcomes.forEach((outcome) => {
    if (!outcome.error) return;
    lastError = outcome.error;
    aiNoteModelFailure(outcome.lane.provider, outcome.lane.model, outcome.error);
    console.warn(`[AI] ${outcome.lane.provider} ${outcome.lane.model} failed:`, outcome.error.message);
  });

  /* Nothing streamed: work through the remaining models inside the budget. */
  for (const entry of plan) {
    for (const model of entry.models.slice(1)) {
      if (Date.now() >= deadline) break;
      if (aiModelIsDead(entry.provider, model)) continue;
      const remaining = deadline - Date.now();
      const timeoutMs = Math.max(1500, Math.min(AI_MODEL_TIMEOUT_MS, remaining - 500));
      try {
        let streamed = '';
        const reply = await callFor(entry.provider)(entry.apiKey, model, systemPrompt, history, userMessage, {
          timeoutMs,
          firstTokenTimeoutMs: Math.max(1200, Math.min(2000, Math.round(timeoutMs * 0.4))),
          onDelta: onDelta ? (delta) => { streamed += delta; onDelta(delta); } : null,
        });
        if (reply && reply.text) return reply;
        if (streamed.trim()) return { text: streamed.trim(), provider: entry.provider, model };
        lastError = new Error(`${entry.provider} ${model}: empty reply`);
      } catch (err) {
        lastError = err;
        aiNoteModelFailure(entry.provider, model, err);
        console.warn(`[AI] ${entry.provider} ${model} failed:`, err.message);
      }
    }
  }
  return { text: '', provider: null, model: null, error: lastError };
}

app.post('/api/ai/chat', aiLimiter, async (req, res, next) => {
  try {
    const { message, history } = req.body;
    if (!message || typeof message !== 'string' || message.trim().length < 1) return res.status(400).json({ error: 'Message is required.' });
    const wantsStream = /\btext\/event-stream\b/i.test(String(req.get('accept') || ''));
    const config = await getAiConfigCached();
    if (!config || !config.isEnabled) return res.status(503).json({ error: 'The assistant is currently unavailable.' });

    const systemPrompt = buildSystemPrompt(config);
    const question = message.trim();
    const baseUrl = String(APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const deadline = Date.now() + AI_REPLY_BUDGET_MS;
    const safeHistory = Array.isArray(history)
      ? history.filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string').slice(-8)
      : [];

    /* Open the stream before the slower work starts, so the browser can paint
       the answer bubble at once. `no-transform` keeps compression from
       buffering the event stream. */
    let streaming = false;
    let clientGone = false;
    let ping = null;
    const writeEvent = (payload) => {
      if (!streaming || clientGone || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      if (typeof res.flush === 'function') res.flush();
    };
    const stopPing = () => { if (ping) clearInterval(ping); ping = null; };
    if (wantsStream) {
      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      res.write(': connected\n\n');
      if (typeof res.flush === 'function') res.flush();
      streaming = true;
      req.on('close', () => { clientGone = true; });
      ping = setInterval(() => {
        if (clientGone || res.writableEnded) return;
        res.write(': ping\n\n');
        if (typeof res.flush === 'function') res.flush();
      }, 4000);
      if (typeof ping.unref === 'function') ping.unref();
    }

    try {
      const context = await buildAssistantContext({ question, config, baseUrl, deadline });
      const augmentedUserMessage = buildGroundedPrompt({ question, ...context, baseUrl });
      console.log(`[AI] Context for "${question.slice(0, 60)}": site=${context.site.strength} (${context.site.matchCount} item(s)/${context.site.bestScore} term(s)), web=${context.externalAttempted ? (context.externalContext ? 'used' : 'empty') : 'skipped'}`);

      let streamedText = '';
      const budgeter = streaming ? createLinkBudgeter(AI_MAX_LINKS_PER_REPLY) : null;
      const reply = await generateAssistantReply({
        config,
        systemPrompt,
        history: safeHistory,
        userMessage: augmentedUserMessage,
        deadline,
        onDelta: streaming
          ? (delta) => {
              streamedText += delta;
              const ready = budgeter.push(delta);
              if (ready) writeEvent({ delta: ready });
            }
          : null,
      });
      stopPing();
      if (streaming) {
        const tail = budgeter.flush();
        if (tail) writeEvent({ delta: tail });
      }

      const rawText = ((reply && reply.text) || streamedText || '').trim();
      /* The non-streaming path applies the same link budget to the full reply. */
      const text = (streaming ? rawText : limitReplyLinks(rawText)).trim();
      const sessionKey = hashIp(req.sessionID || req.ip);
      const ipHash = hashIp(req.ip);
      if (!text) {
        const reason = (reply && reply.error && reply.error.message) || 'All providers failed';
        recordAiConversation({
          sessionKey,
          userMessage: question.slice(0, 4000),
          assistantReply: null,
          error: String(reason).slice(0, 1000),
          ipHash,
        });
        const failure = 'The assistant is temporarily unavailable. Please try again shortly.';
        if (streaming) {
          writeEvent({ error: failure });
          res.write('data: [DONE]\n\n');
          if (!res.writableEnded) res.end();
          return;
        }
        return res.status(503).json({ error: failure });
      }

      recordAiConversation({
        sessionKey,
        userMessage: question.slice(0, 4000),
        assistantReply: text.slice(0, 10000),
        provider: reply.provider,
        modelUsed: reply.model,
        ipHash,
      });

      if (streaming) {
        writeEvent({ done: true, provider: reply.provider, model: reply.model });
        res.write('data: [DONE]\n\n');
        if (!res.writableEnded) res.end();
        return;
      }
      return res.json({ reply: text, provider: reply.provider, model: reply.model });
    } catch (err) {
      stopPing();
      if (streaming && !res.writableEnded) {
        writeEvent({ error: 'The assistant hit an error. Please try again.' });
        try { res.write('data: [DONE]\n\n'); res.end(); } catch (_) { /* socket already gone */ }
        return;
      }
      throw err;
    } finally {
      stopPing();
    }
  } catch (err) { next(err); }
});


/* ---------------------------------------------------------------------------
   MEDIAMTX INTEGRATION
   Two webhooks consumed by the MediaMTX server (see deploy/mediamtx/mediamtx.yml).

   /api/mediamtx/auth  — called for every publish/read/playback attempt.
                         MediaMTX expects HTTP 2xx to accept, anything else to deny.
   /api/mediamtx/hook  — called on runOnReady / runOnNotReady.
                         Flips LiveStream.status between 'live' and 'ended'.
   ------------------------------------------------------------------------- */

/* MediaMTX does not go through the browser, so we bypass CSRF for these two
   routes. They are protected by a shared secret header instead. */
const mediamtxRaw = express.raw({ type: 'application/json' });

app.post('/api/mediamtx/auth', mediamtxRaw, async (req, res) => {
  try {
    let payload = {};
    try {
      payload = req.body && req.body.length ? JSON.parse(req.body.toString('utf8')) : {};
    } catch (_) { /* malformed body — treat as unauthenticated */ }

    const { action, path: streamPath, token, query } = payload;

    /* Only publishing needs authentication. Reads and playback are public. */
    if (action !== 'publish') return res.status(200).json({ ok: true });

    /* MediaMTX passes the ?token=... as part of `query`; extract it. */
    let streamToken = token || '';
    if (!streamToken && query) {
      try {
        const qs = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
        streamToken = qs.get('token') || '';
      } catch (_) { /* ignore */ }
    }

    /* The path is /live/<streamKey>; extract the key. */
    const match = /^\/?live\/([A-Za-z0-9_-]+)$/.exec(streamPath || '');
    if (!match) return res.status(403).json({ error: 'Invalid stream path.' });
    const streamKey = match[1];

    const stream = await db.LiveStream.findOne({ where: { streamKey } });
    if (!stream) return res.status(403).json({ error: 'Unknown stream key.' });

    /* The token must match what the app generated for this stream. */
    if (!streamToken || streamToken !== stream.streamKey) {
      return res.status(403).json({ error: 'Invalid stream token.' });
    }

    /* Also require the stream to be in a publishable state. */
    if (!['scheduled', 'live'].includes(stream.status)) {
      return res.status(403).json({ error: 'Stream is not accepting publishes.' });
    }

    /* Optionally: lock the stream to the IP of the studio. Enable this if you
       know the studio's public IP; leave MEDIAMTX_PUBLISH_IP_UNSET to allow any. */
    const allowedIp = process.env.MEDIAMTX_PUBLISH_IP;
    if (allowedIp && payload.ip && payload.ip !== allowedIp) {
      return res.status(403).json({ error: 'Publish not allowed from this IP.' });
    }

    /* Authentication succeeded — record the transition to live. */
    if (stream.status !== 'live') {
      stream.status = 'live';
      stream.startedAt = new Date();
      await stream.save();
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[MEDIAMTX] Auth webhook error:', err.message);
    return res.status(500).json({ error: 'Auth error.' });
  }
});

app.post('/api/mediamtx/hook', mediamtxRaw, async (req, res) => {
  try {
    /* Shared-secret check. MediaMTX sends this on every hook call. */
    const secret = process.env.MEDIAMTX_WEBHOOK_SECRET;
    if (secret && req.get('X-MTX-Secret') !== secret) {
      return res.status(403).json({ error: 'Invalid webhook secret.' });
    }

    let payload = {};
    try {
      payload = req.body && req.body.length ? JSON.parse(req.body.toString('utf8')) : {};
    } catch (_) { /* malformed */ }

    const { event, path: streamPath } = payload;
    const match = /^\/?live\/([A-Za-z0-9_-]+)$/.exec(streamPath || '');
    if (!match) return res.status(200).json({ ok: true, note: 'ignored' });
    const streamKey = match[1];

    const stream = await db.LiveStream.findOne({ where: { streamKey } });
    if (!stream) return res.status(200).json({ ok: true, note: 'unknown stream' });

    if (event === 'ready') {
      stream.status = 'live';
      if (!stream.startedAt) stream.startedAt = new Date();
      await stream.save();
      await db.ActivityLog.create({
        actorType: 'system', action: 'stream.ready', module: 'live',
        targetType: 'live_stream', targetId: String(stream.id),
        metaJson: JSON.stringify({ streamKey }),
      });
    } else if (event === 'notready') {
      stream.status = 'ended';
      stream.endedAt = new Date();
      await stream.save();
      await db.ActivityLog.create({
        actorType: 'system', action: 'stream.ended', module: 'live',
        targetType: 'live_stream', targetId: String(stream.id),
        metaJson: JSON.stringify({ streamKey }),
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[MEDIAMTX] Hook error:', err.message);
    return res.status(500).json({ error: 'Hook error.' });
  }
});

/* ---------------------------------------------------------------------------
   9. ADMIN AUTHENTICATION
   ------------------------------------------------------------------------- */

app.get('/admin/login', (req, res) => {
  if (req.session.adminId) return res.redirect('/admin');
  res.render('admin/login', { title: `Administrator Sign In — ${APP_NAME}`, layout: false, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '' });
});

app.post('/admin/login', authLimiter, async (req, res, next) => {
  try {
    const turnstileEnabled = await getBoolSetting(req, 'turnstile_enabled', true);
    const { email, password, 'cf-turnstile-response': turnstileToken } = req.body;

    const turnstileOk = await verifyTurnstile(turnstileToken, req.ip, { enabled: turnstileEnabled });
    if (!turnstileOk) { req.flash('error', 'Spam verification failed. Please try again.'); return res.redirect('/admin/login'); }

    const lookupEmail = String(email || '').trim().toLowerCase();
    const admin = await db.Administrator.findOne({ where: { email: lookupEmail } });
    if (!admin) {
      console.warn('[AUTH] Admin sign-in failed — no administrator with that email address.', {
        email: maskEmail(lookupEmail), ipHash: hashIp(req.ip),
      });
      req.flash('error', 'Invalid credentials.');
      return res.redirect('/admin/login');
    }

    if (!admin.isActive) {
      console.warn('[AUTH] Admin sign-in blocked — the administrator account is disabled.', {
        adminId: admin.id, email: maskEmail(lookupEmail),
      });
      req.flash('error', 'This administrator account is disabled.');
      return res.redirect('/admin/login');
    }

    if (admin.lockedUntil && new Date(admin.lockedUntil) > new Date()) {
      req.flash('error', 'Account locked. Try again later.');
      return res.redirect('/admin/login');
    }

    const match = await bcrypt.compare(password, admin.passwordHash);
    if (!match) {
      admin.loginAttempts = (admin.loginAttempts || 0) + 1;
      if (admin.loginAttempts >= 5) admin.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      await admin.save();
      console.warn('[AUTH] Admin sign-in failed — password does not match the stored hash.', {
        adminId: admin.id,
        email: maskEmail(lookupEmail),
        attempts: admin.loginAttempts,
        locked: !!admin.lockedUntil,
        fix: 'Set SUPER_ADMIN_RESET_PASSWORD=true in .env and restart once to reset it from SUPER_ADMIN_PASSWORD.',
      });
      await sendTemplatedEmail('failed_login_alert', admin.email, mailVariables({
        fullName: admin.fullName,
        loginTime: campaignTime(),
        ipAddress: req.ip,
        attempts: admin.loginAttempts,
        lockNote: admin.lockedUntil ? 'The account is now locked for 15 minutes.' : '',
      }));
      req.flash('error', 'Invalid credentials.');
      return res.redirect('/admin/login');
    }

    admin.loginAttempts = 0; admin.lockedUntil = null; admin.lastLoginAt = new Date();
    await admin.save();

    req.session.adminId = admin.id;
    await db.ActivityLog.create({
      actorType: 'admin', actorId: admin.id, action: 'admin.login', module: 'auth',
      ipHash: hashIp(req.ip), userAgent: sanitizePlainText(req.get('user-agent') || '', 500),
    });

    req.session.save((err) => { if (err) return next(err); res.redirect('/admin'); });
  } catch (err) { next(err); }
});

app.post('/admin/logout', (req, res) => { req.session.destroy(() => { res.redirect('/admin/login'); }); });

/* ---------------------------------------------------------------------------
   10. ADMIN DASHBOARD & EXISTING MODULES (reproduced from Batch 1)
   ------------------------------------------------------------------------- */

app.get('/admin', requireAdmin, requirePermission('dashboard.view'), async (req, res, next) => {
  try {
    const adminId = req.admin.id;
    const [unreadMessages, unreadNotifications, totalUsers, totalAdmins, totalMedia, totalPublications, recentMessages, recentNotifications] = await Promise.all([
      db.ContactMessage.count({ where: { isRead: false } }),
      db.Notification.count({ where: { adminId, isRead: false } }),
      db.User.count(),
      db.Administrator.count(),
      db.MediaItem.count(),
      db.ScorecardPublication.count(),
      db.ContactMessage.findAll({ order: [['createdAt', 'DESC']], limit: 5 }),
      db.Notification.findAll({ where: { adminId }, order: [['createdAt', 'DESC']], limit: 5 }),
    ]);
    res.render('admin/dashboard', {
      title: `Dashboard — ${APP_NAME}`, layout: false,
      stats: { unreadMessages, unreadNotifications, totalUsers, totalAdmins, totalMedia, totalPublications },
      recentMessages, recentNotifications, activeModule: 'dashboard',
    });
  } catch (err) { next(err); }
});

app.get('/admin/api/badge-counts', requireAdmin, async (req, res, next) => {
  try {
    const adminId = req.admin.id;
    const [unreadMessages, unreadNotifications] = await Promise.all([
      db.ContactMessage.count({ where: { isRead: false } }),
      db.Notification.count({ where: { adminId, isRead: false } }),
    ]);
    res.json({ contact_messages: unreadMessages, notifications: unreadNotifications });
  } catch (err) { next(err); }
});

app.post('/admin/api/mark-module-read', requireAdmin, async (req, res, next) => {
  try {
    const { module } = req.body;
    if (!module) return res.status(400).json({ error: 'Module required.' });
    await db.ModuleReadState.upsert({ adminId: req.admin.id, module, lastViewedAt: new Date() });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* Contact messages */
app.get('/admin/contact-messages', requireAdmin, requirePermission('contact_messages.view'), async (req, res, next) => {
  try {
    const messages = await db.ContactMessage.findAll({ order: [['createdAt', 'DESC']], limit: 200 });
    await db.ContactMessage.update({ isRead: true, readAt: new Date(), readByAdminId: req.admin.id }, { where: { isRead: false } });
    res.render('admin/contact-messages', { title: `Contact Messages — ${APP_NAME}`, layout: false, messages, activeModule: 'contact_messages' });
  } catch (err) { next(err); }
});

app.post('/admin/contact-messages/:id/reply', requireAdmin, requirePermission('contact_messages.edit'), async (req, res, next) => {
  try {
    const { replyMessage } = req.body;
    const msg = await db.ContactMessage.findByPk(req.params.id);
    if (!msg) { req.flash('error', 'Message not found.'); return res.redirect('/admin/contact-messages'); }
    if (!replyMessage || replyMessage.trim().length < 2) { req.flash('error', 'Reply message is required.'); return res.redirect('/admin/contact-messages'); }
    msg.replyMessage = sanitizePlainText(replyMessage, 5000);
    msg.repliedAt = new Date();
    await msg.save();
    await sendTemplatedEmail('contact_reply', msg.email, { fullName: msg.fullName, subject: msg.subject, replyMessage: msg.replyMessage, originalMessage: msg.message });
    req.flash('success', 'Reply sent and recorded.');
    res.redirect('/admin/contact-messages');
  } catch (err) { next(err); }
});

/* Users */
app.get('/admin/users', requireAdmin, requirePermission('users.view'), async (req, res, next) => {
  try {
    const [users, roles, admins, options] = await Promise.all([
      db.User.findAll({
        attributes: { exclude: ['passwordHash', 'ninEncrypted', 'emailVerificationToken', 'passwordResetToken'] },
        order: [['createdAt', 'DESC']], limit: 500,
      }),
      db.Role.findAll({ order: [['name', 'ASC']] }),
      db.Administrator.findAll({
        include: [{ model: db.Role, as: 'roles' }],
        attributes: ['id', 'fullName', 'email', 'isSuperAdmin', 'isActive'],
      }),
      electionFilterOptions({}),
    ]);
    const links = admins.length
      ? await db.ConstituencyAgent.findAll({ where: { administratorId: { [Op.in]: admins.map((admin) => admin.id) } } })
      : [];
    const names = await constituencyNames(links.map((link) => link.constituencyId));
    const chains = new Map();
    for (const link of links) {
      if (!chains.has(link.constituencyId)) {
        const chain = await constituencyChain(link.constituencyId);
        chains.set(link.constituencyId, Object.fromEntries(
          Object.entries(chain)
            .filter(([, row]) => row)
            .map(([level, row]) => [level, { id: row.id, name: row.name }])
        ));
      }
    }
    const adminByEmail = new Map();
    admins.forEach((admin) => {
      const assignment = links.find((link) => link.administratorId === admin.id);
      adminByEmail.set(String(admin.email).toLowerCase(), {
        id: admin.id,
        isSuperAdmin: !!admin.isSuperAdmin,
        isActive: !!admin.isActive,
        roleIds: (admin.roles || []).map((role) => role.id),
        roleNames: (admin.roles || []).map((role) => role.name),
        assignedId: assignment ? assignment.constituencyId : null,
        assignedName: assignment ? (names.get(assignment.constituencyId) || '') : '',
        chain: assignment ? (chains.get(assignment.constituencyId) || {}) : {},
      });
    });
    res.render('admin/users', {
      title: `Users — ${APP_NAME}`,
      layout: false,
      users,
      roles,
      adminByEmail,
      activeModule: 'users',
      options,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
      electoralAgentRole: roles.find((role) => role.slug === 'electoral-agent') || null,
      canAssignRoles: await adminHasPermission(req.admin, 'administrators.edit'),
      canDelete: await adminHasPermission(req.admin, 'users.delete'),
    });
  } catch (err) { next(err); }
});

/* Edit a supporter: profile fields plus the optional admin-dashboard roles. */
app.post('/admin/users/:id', requireAdmin, requirePermission('users.edit'), async (req, res, next) => {
  try {
    const user = await db.User.findByPk(req.params.id);
    if (!user) { req.flash('error', 'User not found.'); return res.redirect('/admin/users'); }
    const fullName = sanitizePlainText(req.body.fullName, 160);
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      req.flash('error', 'A full name and a valid email address are required.');
      return res.redirect('/admin/users');
    }
    const clash = await db.User.findOne({ where: { email, id: { [Op.ne]: user.id } } });
    if (clash) { req.flash('error', 'Another user already uses that email address.'); return res.redirect('/admin/users'); }

    const previousEmail = user.email;
    user.fullName = fullName;
    user.email = email;
    user.phone = sanitizePlainText(req.body.phone, 40) || null;
    user.gender = ['male', 'female'].includes(String(req.body.gender || '')) ? req.body.gender : null;
    user.isActive = String(req.body.isActive) === 'true' || req.body.isActive === true;
    await user.save();

    const canAssign = await adminHasPermission(req.admin, 'administrators.edit');
    let message = 'User updated.';
    if (canAssign) {
      const roleIds = formList(req.body.roleIds);
      const chosenRoles = roleIds.length
        ? await db.Role.findAll({ where: { id: { [Op.in]: roleIds.map((id) => parseInt(id, 10)).filter(Number.isFinite) } } })
        : [];
      const areaId = parseInt(
        req.body.polling_unit || req.body.ward || req.body.state_constituency
          || req.body.lga || req.body.federal || req.body.zone || req.body.state,
        10
      );
      const wantsAgent = chosenRoles.some((role) => role.slug === 'electoral-agent');
      if (wantsAgent && !Number.isFinite(areaId)) {
        req.flash('error', 'An Electoral Agent must be assigned to a specific area — choose the state, LGA, ward or polling unit they cover, then save again.');
        return res.redirect('/admin/users');
      }
      const previousAdmin = await db.Administrator.findOne({ where: { email: previousEmail.toLowerCase() } });
      const result = await syncUserAdministrator(
        user,
        chosenRoles.map((role) => role.id),
        Number.isFinite(areaId) ? areaId : null
      );
      if (previousAdmin && previousEmail.toLowerCase() !== email && !previousAdmin.isSuperAdmin) {
        previousAdmin.email = email; /* keep the linked admin sign-in in sync */
        await previousAdmin.save();
      }
      if (result.roles.length) {
        message = `User updated. Admin dashboard access: ${result.roles.map((role) => role.name).join(', ')}.`;
      } else if (result.admin === null && previousAdmin && !previousAdmin.isSuperAdmin) {
        message = 'User updated. Admin dashboard access removed.';
      }
    }

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'user.update',
      module: 'users', targetType: 'user', targetId: String(user.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', message);
    res.redirect('/admin/users');
  } catch (err) { next(err); }
});

app.post('/admin/users/:id/delete', requireAdmin, requirePermission('users.delete'), async (req, res, next) => {
  try {
    const user = await db.User.findByPk(req.params.id);
    if (!user) { req.flash('error', 'User not found.'); return res.redirect('/admin/users'); }
    const admin = await db.Administrator.findOne({ where: { email: String(user.email).toLowerCase() } });
    if (admin && !admin.isSuperAdmin) {
      await db.ConstituencyAgent.destroy({ where: { administratorId: admin.id } });
      await admin.setRoles([]);
      await admin.destroy();
    }
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'user.delete',
      module: 'users', targetType: 'user', targetId: String(user.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    await user.destroy();
    req.flash('success', `${user.fullName} deleted.`);
    res.redirect('/admin/users');
  } catch (err) { next(err); }
});

app.post('/admin/users/:id/toggle-active', requireAdmin, requirePermission('users.edit'), async (req, res, next) => {
  try {
    const user = await db.User.findByPk(req.params.id);
    if (!user) { req.flash('error', 'User not found.'); return res.redirect('/admin/users'); }
    user.isActive = !user.isActive;
    await user.save();
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: user.isActive ? 'user.activate' : 'user.deactivate',
      module: 'users', targetType: 'user', targetId: String(user.id), ipHash: hashIp(req.ip),
    });
    req.flash('success', `User ${user.isActive ? 'activated' : 'deactivated'}.`);
    res.redirect('/admin/users');
  } catch (err) { next(err); }
});

/* Administrators */
app.get('/admin/administrators', requireAdmin, requirePermission('administrators.view'), async (req, res, next) => {
  try {
    const admins = await db.Administrator.findAll({
      attributes: { exclude: ['passwordHash'] },
      include: [{ model: db.Role, as: 'roles' }],
      order: [['createdAt', 'DESC']],
    });
    const roles = await db.Role.findAll({ order: [['name', 'ASC']] });
    res.render('admin/administrators', { title: `Administrators — ${APP_NAME}`, layout: false, admins, roles, activeModule: 'administrators' });
  } catch (err) { next(err); }
});

app.post('/admin/administrators', requireAdmin, requirePermission('administrators.create'), async (req, res, next) => {
  try {
    const { fullName, email, password, roleIds } = req.body;
    if (!fullName || !email || !isValidPassword(password)) { req.flash('error', 'Full name, email and a valid password are required.'); return res.redirect('/admin/administrators'); }
    const existing = await db.Administrator.findOne({ where: { email: String(email).toLowerCase() } });
    if (existing) { req.flash('error', 'An administrator with that email already exists.'); return res.redirect('/admin/administrators'); }
    const admin = await db.Administrator.create({
      fullName: sanitizePlainText(fullName, 160), email: String(email).toLowerCase(),
      passwordHash: await bcrypt.hash(password, 12), isSuperAdmin: false, isActive: true,
    });
    const ids = formList(roleIds);
    if (ids.length > 0) { const roles = await db.Role.findAll({ where: { id: { [Op.in]: ids } } }); await admin.setRoles(roles); }
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'administrator.create', module: 'administrators', targetType: 'administrator', targetId: String(admin.id), ipHash: hashIp(req.ip) });
    req.flash('success', 'Administrator created.');
    res.redirect('/admin/administrators');
  } catch (err) { next(err); }
});

app.post('/admin/administrators/:id/roles', requireAdmin, requirePermission('administrators.edit'), async (req, res, next) => {
  try {
    const admin = await db.Administrator.findByPk(req.params.id);
    if (!admin) { req.flash('error', 'Administrator not found.'); return res.redirect('/admin/administrators'); }
    const roleIds = formList(req.body.roleIds);
    const roles = await db.Role.findAll({ where: { id: { [Op.in]: roleIds.filter((id) => Number.isFinite(parseInt(id, 10))) } } });
    await admin.setRoles(roles);
    req.flash('success', 'Roles updated.');
    res.redirect('/admin/administrators');
  } catch (err) { next(err); }
});

/* Roles & permissions */
app.get('/admin/roles', requireAdmin, requirePermission('roles.view'), async (req, res, next) => {
  try {
    const roles = await db.Role.findAll({ include: [{ model: db.Permission, as: 'permissions' }], order: [['name', 'ASC']] });
    const permissions = await db.Permission.findAll({ order: [['module', 'ASC'], ['action', 'ASC']] });
    const grouped = permissions.reduce((acc, p) => { acc[p.module] = acc[p.module] || []; acc[p.module].push(p); return acc; }, {});
    const links = await db.AdministratorRole.findAll({ attributes: ['roleId'] });
    const usage = links.reduce((acc, link) => { acc[link.roleId] = (acc[link.roleId] || 0) + 1; return acc; }, {});
    res.render('admin/roles', {
      title: `Roles & Permissions — ${APP_NAME}`,
      layout: false,
      roles,
      groupedPermissions: grouped,
      usage,
      activeModule: 'roles',
      canCreate: await adminHasPermission(req.admin, 'roles.create'),
      canDelete: await adminHasPermission(req.admin, 'roles.delete'),
    });
  } catch (err) { next(err); }
});

/* "Add Role" — permitted administrators create a fresh role, then tick its
   permissions in the list below. */
app.post('/admin/roles', requireAdmin, requirePermission('roles.create'), async (req, res, next) => {
  try {
    const name = sanitizePlainText(req.body.name, 80);
    if (!name) { req.flash('error', 'Give the role a name.'); return res.redirect('/admin/roles'); }
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || `role-${Date.now()}`;
    const existing = await db.Role.findOne({ where: { slug } });
    if (existing) { req.flash('error', 'A role with a similar name already exists.'); return res.redirect('/admin/roles'); }
    const role = await db.Role.create({
      name,
      slug,
      description: sanitizePlainText(req.body.description, 300) || null,
      isSystem: false,
    });
    const ids = formList(req.body.permissionIds);
    if (ids.length) {
      const perms = await db.Permission.findAll({ where: { id: { [Op.in]: ids.map((id) => parseInt(id, 10)).filter(Number.isFinite) } } });
      await role.setPermissions(perms);
    }
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'role.create',
      module: 'roles', targetType: 'role', targetId: String(role.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', `Role “${role.name}” created.`);
    res.redirect('/admin/roles');
  } catch (err) { next(err); }
});

app.post('/admin/roles/:id', requireAdmin, requirePermission('roles.edit'), async (req, res, next) => {
  try {
    const role = await db.Role.findByPk(req.params.id);
    if (!role) { req.flash('error', 'Role not found.'); return res.redirect('/admin/roles'); }
    if (role.slug === 'super-admin') { req.flash('error', 'The Super Admin role cannot be modified.'); return res.redirect('/admin/roles'); }
    const name = sanitizePlainText(req.body.name, 80);
    if (!name) { req.flash('error', 'Give the role a name.'); return res.redirect('/admin/roles'); }
    role.name = name;
    role.description = sanitizePlainText(req.body.description, 300) || null;
    await role.save();
    req.flash('success', 'Role updated.');
    res.redirect('/admin/roles');
  } catch (err) { next(err); }
});

app.post('/admin/roles/:id/delete', requireAdmin, requirePermission('roles.delete'), async (req, res, next) => {
  try {
    const role = await db.Role.findByPk(req.params.id);
    if (!role) { req.flash('error', 'Role not found.'); return res.redirect('/admin/roles'); }
    if (role.isSystem || role.slug === 'super-admin') {
      req.flash('error', 'System roles cannot be deleted.');
      return res.redirect('/admin/roles');
    }
    const inUse = await db.AdministratorRole.count({ where: { roleId: role.id } });
    if (inUse > 0) {
      req.flash('error', `“${role.name}” is assigned to ${inUse} administrator(s) — reassign them before deleting it.`);
      return res.redirect('/admin/roles');
    }
    await role.setPermissions([]);
    await role.destroy();
    req.flash('success', 'Role deleted.');
    res.redirect('/admin/roles');
  } catch (err) { next(err); }
});

app.post('/admin/roles/:id/permissions', requireAdmin, requirePermission('roles.edit'), async (req, res, next) => {
  try {
    const role = await db.Role.findByPk(req.params.id);
    if (!role) { req.flash('error', 'Role not found.'); return res.redirect('/admin/roles'); }
    if (role.slug === 'super-admin') { req.flash('error', 'Super Admin permissions cannot be modified.'); return res.redirect('/admin/roles'); }
    const ids = formList(req.body.permissionIds);
    const perms = await db.Permission.findAll({ where: { id: { [Op.in]: ids.map((id) => parseInt(id, 10)).filter(Number.isFinite) } } });
    await role.setPermissions(perms);
    req.flash('success', 'Permissions updated.');
    res.redirect('/admin/roles');
  } catch (err) { next(err); }
});

/* About */
app.get('/admin/about', requireAdmin, requirePermission('about.view'), async (req, res, next) => {
  try {
    const sections = await db.AboutContent.findAll({ order: [['sortOrder', 'ASC']] });
    res.render('admin/about-manager', { title: `About Fr. Alia — ${APP_NAME}`, layout: false, sections, activeModule: 'about' });
  } catch (err) { next(err); }
});

app.post('/admin/about', requireAdmin, requirePermission('about.edit'), async (req, res, next) => {
  try {
    const { sectionKey, title, contentHtml, sortOrder, isPublished } = req.body;
    if (!sectionKey) { req.flash('error', 'Section key is required.'); return res.redirect('/admin/about'); }
    const plain = sanitizePlainText(contentHtml, 50000);
    const [row] = await db.AboutContent.findOrCreate({ where: { sectionKey: sanitizePlainText(sectionKey, 100) }, defaults: { sectionKey: sanitizePlainText(sectionKey, 100) } });
    row.title = sanitizePlainText(title, 200);
    row.contentHtml = sanitizeHtmlBasic(contentHtml);
    row.contentPlain = plain;
    row.sortOrder = parseInt(sortOrder, 10) || 0;
    row.isPublished = String(isPublished) === 'true' || isPublished === true;
    await row.save();
    req.flash('success', 'About section saved.');
    res.redirect('/admin/about');
  } catch (err) { next(err); }
});

/* Manifesto */
app.get('/admin/manifesto', requireAdmin, requirePermission('manifesto.view'), async (req, res, next) => {
  try {
    const sectors = await db.ManifestoSector.findAll({ order: [['sortOrder', 'ASC']] });
    res.render('admin/manifesto-manager', { title: `Manifesto — ${APP_NAME}`, layout: false, sectors, activeModule: 'manifesto' });
  } catch (err) { next(err); }
});

app.post('/admin/manifesto', requireAdmin, requirePermission('manifesto.create'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const { name, summary, contentHtml, icon, sortOrder, isPublished } = req.body;
    if (!name) { req.flash('error', 'Sector name is required.'); return res.redirect('/admin/manifesto'); }
    const slug = slugify(name, { lower: true, strict: true });
    await db.ManifestoSector.create({
      name: sanitizePlainText(name, 160), slug, summary: sanitizePlainText(summary, 2000),
      contentHtml: sanitizeHtmlBasic(contentHtml), contentPlain: sanitizePlainText(contentHtml, 50000),
      icon: sanitizePlainText(icon, 80), imagePath: contentImagePath(req),
      sortOrder: parseInt(sortOrder, 10) || 0,
      isPublished: String(isPublished) === 'true' || isPublished === true,
    });
    req.flash('success', 'Manifesto sector created.');
    res.redirect('/admin/manifesto');
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') { req.flash('error', 'A sector with that name already exists.'); return res.redirect('/admin/manifesto'); }
    next(err);
  }
});

app.post('/admin/manifesto/:id', requireAdmin, requirePermission('manifesto.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const sector = await db.ManifestoSector.findByPk(req.params.id);
    if (!sector) { req.flash('error', 'Sector not found.'); return res.redirect('/admin/manifesto'); }
    sector.name = sanitizePlainText(req.body.name, 160) || sector.name;
    sector.summary = sanitizePlainText(req.body.summary, 2000);
    sector.contentHtml = sanitizeHtmlBasic(req.body.contentHtml);
    sector.contentPlain = sanitizePlainText(req.body.contentHtml, 50000);
    sector.icon = sanitizePlainText(req.body.icon, 80);
    sector.sortOrder = parseInt(req.body.sortOrder, 10) || 0;
    sector.isPublished = String(req.body.isPublished) === 'true' || req.body.isPublished === true;
    const newImage = contentImagePath(req);
    if (newImage) { removeContentImage(sector.imagePath); sector.imagePath = newImage; }
    if (String(req.body.removeImage) === 'true' && !newImage) { removeContentImage(sector.imagePath); sector.imagePath = null; }
    await sector.save();
    req.flash('success', 'Manifesto sector updated.');
    res.redirect('/admin/manifesto');
  } catch (err) { next(err); }
});

app.post('/admin/manifesto/:id/delete', requireAdmin, requirePermission('manifesto.delete'), async (req, res, next) => {
  try {
    await db.ManifestoSector.destroy({ where: { id: req.params.id } });
    req.flash('success', 'Manifesto sector deleted.');
    res.redirect('/admin/manifesto');
  } catch (err) { next(err); }
});

/* Leadership directory (state → zonal → LGA → ward → polling unit).
   Every route is permission-guarded: only administrators holding
   leadership.view / .create / .edit / .delete / .publish can manage officials. */
function readOfficialForm(body = {}) {
  const LEVELS = ['state', 'zonal', 'lga', 'ward', 'polling_unit'];
  const values = {
    fullName: sanitizePlainText(body.fullName, 160),
    designation: sanitizePlainText(body.designation, 160),
    scope: LEVELS.includes(String(body.scope)) ? String(body.scope) : 'state',
    zone: sanitizePlainText(body.zone, 120) || null,
    lga: sanitizePlainText(body.lga, 160) || null,
    ward: sanitizePlainText(body.ward, 160) || null,
    pollingUnit: sanitizePlainText(body.pollingUnit, 160) || null,
    phone: sanitizePlainText(body.phone, 40) || null,
    email: null,
    sortOrder: parseInt(body.sortOrder, 10) || 0,
    isPublished: String(body.isPublished) === 'true' || body.isPublished === true,
  };
  if (!values.fullName) return { error: 'Full name is required.' };
  if (!values.designation) return { error: 'Designation is required.' };
  const rawEmail = String(body.email || '').trim();
  if (rawEmail && !validator.isEmail(rawEmail)) return { error: 'Please enter a valid email address.' };
  values.email = rawEmail ? rawEmail.toLowerCase() : null;
  return { values };
}

app.get('/admin/leadership', requireAdmin, requirePermission('leadership.view'), async (req, res, next) => {
  try {
    const officials = await db.LeadershipOfficial.findAll({ order: [['sortOrder', 'ASC'], ['id', 'ASC']] });
    res.render('admin/leadership-manager', { title: `Leadership — ${APP_NAME}`, layout: false, officials, activeModule: 'leadership' });
  } catch (err) { next(err); }
});

app.post('/admin/leadership', requireAdmin, requirePermission('leadership.create'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const { values, error } = readOfficialForm(req.body);
    if (error) { req.flash('error', error); return res.redirect('/admin/leadership'); }
    const official = await db.LeadershipOfficial.create({ ...values, imagePath: contentImagePath(req) });
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'leadership.create', module: 'leadership', targetId: String(official.id), ipHash: hashIp(req.ip) });
    req.flash('success', `${official.fullName} added to the leadership directory.`);
    res.redirect('/admin/leadership');
  } catch (err) { next(err); }
});

app.post('/admin/leadership/:id', requireAdmin, requirePermission('leadership.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const official = await db.LeadershipOfficial.findByPk(req.params.id);
    if (!official) { req.flash('error', 'Official not found.'); return res.redirect('/admin/leadership'); }
    const { values, error } = readOfficialForm(req.body);
    if (error) { req.flash('error', error); return res.redirect('/admin/leadership'); }
    Object.assign(official, values);
    const newImage = contentImagePath(req);
    if (newImage) { removeContentImage(official.imagePath); official.imagePath = newImage; }
    if (String(req.body.removeImage) === 'true' && !newImage) { removeContentImage(official.imagePath); official.imagePath = null; }
    await official.save();
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'leadership.edit', module: 'leadership', targetId: String(official.id), ipHash: hashIp(req.ip) });
    req.flash('success', 'Official updated.');
    res.redirect('/admin/leadership');
  } catch (err) { next(err); }
});

app.post('/admin/leadership/:id/toggle-publish', requireAdmin, requirePermission('leadership.publish'), async (req, res, next) => {
  try {
    const official = await db.LeadershipOfficial.findByPk(req.params.id);
    if (!official) { req.flash('error', 'Official not found.'); return res.redirect('/admin/leadership'); }
    official.isPublished = !official.isPublished;
    await official.save();
    req.flash('success', `${official.fullName} is now ${official.isPublished ? 'visible' : 'hidden'} on the public leadership page.`);
    res.redirect('/admin/leadership');
  } catch (err) { next(err); }
});

app.post('/admin/leadership/:id/delete', requireAdmin, requirePermission('leadership.delete'), async (req, res, next) => {
  try {
    const official = await db.LeadershipOfficial.findByPk(req.params.id);
    if (!official) { req.flash('error', 'Official not found.'); return res.redirect('/admin/leadership'); }
    removeContentImage(official.imagePath);
    await official.destroy();
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'leadership.delete', module: 'leadership', targetId: String(req.params.id), ipHash: hashIp(req.ip) });
    req.flash('success', 'Official removed from the leadership directory.');
    res.redirect('/admin/leadership');
  } catch (err) { next(err); }
});

/* Scorecard */
/* A project's media file (image/video/document) plus its generated thumbnail. */
async function storeProjectMedia(file) {
  if (!file || !file.filename) return null;
  const mediaPath = `/uploads/scorecard/${file.filename}`;
  let thumbnailPath = null;
  if (String(file.mimetype || '').startsWith('image/')) {
    const thumbName = `thumb-${file.filename.replace(/\.[^.]+$/, '')}.webp`;
    await sharp(file.path).resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(path.join(SCORECARD_UPLOAD_DIR, thumbName));
    thumbnailPath = `/uploads/scorecard/${thumbName}`;
  }
  const mime = String(file.mimetype || '');
  const mediaType = mime.startsWith('video/') ? 'video' : mime.startsWith('image/') ? 'image' : 'document';
  return { mediaPath, thumbnailPath, mediaType };
}

/* Deletes a replaced project file (and its thumbnail) from /uploads/scorecard. */
function removeScorecardFile(publicPath) {
  if (!publicPath || !String(publicPath).startsWith('/uploads/scorecard/')) return;
  const abs = path.join(SCORECARD_UPLOAD_DIR, path.basename(publicPath));
  try { if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch (_) { /* best effort */ }
}

/* ---------------------------------------------------------------------------
   ELECTION ADMINISTRATION
   Dashboard, constituency settings, agents, results/publishing, agent uploads
   and the situation room. Everything is guarded by `election.*` permissions;
   uploads additionally honour each agent's assigned jurisdiction.
   ------------------------------------------------------------------------- */

/* Shared filter builder for the admin result lists. */
function adminResultWhere(source = {}) {
  const where = {};
  const ids = electionFilterIds(source);
  Object.entries(ids).forEach(([level, id]) => {
    const column = ELECTION_LEVEL_COLUMNS[level];
    if (column) where[column] = id;
  });
  const status = String(source.status || '');
  if (['submitted', 'verified', 'published', 'rejected'].includes(status)) where.status = status;
  if (String(source.published) === '1') where.isPublished = true;
  if (String(source.published) === '0') where.isPublished = false;
  const election = parseInt(source.election, 10);
  if (Number.isFinite(election) && election > 0) where.electionId = election;
  return where;
}

/* Party totals + turnout from result rows (dashboard and JSON feed). */
function aggregateElectionRows(rows) {
  const totals = { registered: 0, accredited: 0, valid: 0, rejected: 0, cast: 0, parties: {} };
  rows.forEach((row) => {
    totals.registered += row.registeredVoters || 0;
    totals.accredited += row.accreditedVoters || 0;
    totals.valid += row.validVotes || 0;
    totals.rejected += row.rejectedVotes || 0;
    totals.cast += row.totalVotesCast || 0;
    electionPartyVotes(row.partyVotes).forEach((vote) => {
      totals.parties[vote.party] = (totals.parties[vote.party] || 0) + vote.votes;
    });
  });
  const parties = ELECTION_PARTIES
    .map((party) => ({ ...party, votes: totals.parties[party.code] || 0 }))
    .sort((a, b) => b.votes - a.votes);
  const totalPartyVotes = parties.reduce((sum, party) => sum + party.votes, 0);
  parties.forEach((party) => {
    party.share = totalPartyVotes ? Math.round((party.votes / totalPartyVotes) * 1000) / 10 : 0;
  });
  return {
    totals,
    parties,
    totalPartyVotes,
    leader: parties[0] && parties[0].votes > 0 ? parties[0] : null,
    turnout: totals.registered ? Math.round((totals.accredited / totals.registered) * 1000) / 10 : 0,
  };
}

/* Dashboard + JSON summary share one query set. */
async function electionSummary(electionId = null) {
  const [puCount, results, incidents, zones] = await Promise.all([
    db.Constituency.count({ where: { level: 'polling_unit' } }),
    db.ElectionResult.findAll({
      where: electionId ? { electionId } : {},
      attributes: ['id', 'status', 'isPublished', 'zoneId', 'partyVotes', 'registeredVoters', 'accreditedVoters', 'validVotes', 'rejectedVotes', 'totalVotesCast'],
      limit: 5000,
    }),
    db.ElectionIncident.findAll({ attributes: ['id', 'status', 'severity'], limit: 2000 }),
    db.Constituency.findAll({ where: { level: 'zone' }, attributes: ['id', 'name'], order: [['name', 'ASC']] }),
  ]);
  const byStatus = { submitted: 0, verified: 0, published: 0, rejected: 0 };
  results.forEach((row) => { byStatus[row.status] = (byStatus[row.status] || 0) + 1; });
  const incidentStatus = { open: 0, acknowledged: 0, resolved: 0 };
  const incidentSeverity = { low: 0, medium: 0, high: 0, critical: 0 };
  incidents.forEach((row) => {
    incidentStatus[row.status] = (incidentStatus[row.status] || 0) + 1;
    if (row.status !== 'resolved') incidentSeverity[row.severity] = (incidentSeverity[row.severity] || 0) + 1;
  });
  const publishedRows = results.filter((row) => row.isPublished);
  const published = aggregateElectionRows(publishedRows);
  const perZone = zones.map((zone) => {
    const zoneRows = results.filter((row) => row.zoneId === zone.id);
    const agg = aggregateElectionRows(zoneRows.filter((row) => row.isPublished));
    return {
      id: zone.id,
      name: zone.name,
      reported: zoneRows.filter((row) => row.isPublished).length,
      uploaded: zoneRows.length,
      leader: agg.leader ? agg.leader.code : '—',
      leaderShare: agg.leader ? agg.leader.share : 0,
    };
  }).filter((zone) => zone.uploaded > 0);
  return {
    puCount,
    resultsTotal: results.length,
    byStatus,
    publishedTotals: published.totals,
    turnout: published.turnout,
    leader: published.leader ? { party: published.leader.code, votes: published.leader.votes, share: published.leader.share } : null,
    parties: published.parties.filter((party) => party.votes > 0),
    incidents: { total: incidents.length, status: incidentStatus, severity: incidentSeverity },
    perZone,
    progress: puCount ? Math.min(100, Math.round((results.length / puCount) * 1000) / 10) : 0,
    updatedAt: new Date().toISOString(),
  };
}

/* id → name lookup for the admin lists. */
async function constituencyNames(ids = []) {
  const unique = [...new Set(ids.filter((id) => Number.isFinite(Number(id)) && Number(id) > 0).map(Number))];
  if (!unique.length) return new Map();
  const rows = await db.Constituency.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'name'] });
  return new Map(rows.map((row) => [row.id, row.name]));
}

app.get('/admin/election', requireAdmin, requirePermission('election.view'), async (req, res, next) => {
  try {
    const [elections, election] = await Promise.all([
      db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      resolveElection(req.query.election),
    ]);
    const [summary, recentResults, recentIncidents] = await Promise.all([
      electionSummary(election ? election.id : null),
      db.ElectionResult.findAll({
        where: election ? { electionId: election.id } : {},
        order: [['id', 'DESC']],
        limit: 8,
      }),
      db.ElectionIncident.findAll({
        where: { status: { [Op.ne]: 'resolved' } },
        order: [['id', 'DESC']],
        limit: 6,
      }),
    ]);
    const names = await constituencyNames([
      ...recentResults.flatMap((row) => [row.pollingUnitId, row.wardId, row.lgaId, row.zoneId]),
      ...recentIncidents.map((row) => row.constituencyId),
    ]);
    const nameOf = (id) => names.get(id) || '—';
    res.render('admin/election-dashboard', {
      title: `Election Dashboard — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      summary,
      recentResults: recentResults.map((row) => ({
        id: row.id,
        status: row.status,
        isPublished: row.isPublished,
        pollingUnit: nameOf(row.pollingUnitId),
        ward: nameOf(row.wardId),
        lga: nameOf(row.lgaId),
        total: electionPartyVotes(row.partyVotes).reduce((sum, vote) => sum + vote.votes, 0),
        leading: (electionPartyVotes(row.partyVotes).sort((a, b) => b.votes - a.votes)[0] || {}).party || '—',
        createdAt: row.createdAt,
      })),
      recentIncidents: recentIncidents.map((row) => ({ ...row.toJSON(), place: nameOf(row.constituencyId) })),
      parties: electionParties(election),
      elections,
      election,
    });
  } catch (err) { next(err); }
});

app.get('/admin/api/election/summary', requireAdmin, requirePermission('election.view'), async (req, res, next) => {
  try {
    const election = await resolveElection(req.query.election);
    res.set('Cache-Control', 'no-store').json({
      election: election ? { id: election.id, name: election.name } : null,
      ...(await electionSummary(election ? election.id : null)),
    });
  } catch (err) { next(err); }
});

/* -------- Constituency settings -------- */
app.get('/admin/election/constituencies', requireAdmin, requirePermission('election.constituencies'), async (req, res, next) => {
  try {
    const level = ELECTION_LEVELS.includes(String(req.query.level)) ? String(req.query.level) : 'state';
    const parentRaw = parseInt(req.query.parentId, 10);
    const parentId = Number.isFinite(parentRaw) && parentRaw > 0 ? parentRaw : null;
    const where = { level };
    if (parentId) where.parentId = parentId;
    const [rows, counts, states, parents] = await Promise.all([
      db.Constituency.findAll({ where, order: [['sortOrder', 'ASC'], ['name', 'ASC']], limit: 300 }),
      db.Constituency.findAll({
        attributes: ['level', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['level'],
        raw: true,
      }),
      electionStates(),
      db.Constituency.findAll({
        where: { level: { [Op.in]: [...new Set(Object.values(ELECTION_PARENT_LEVEL).filter(Boolean))] } },
        order: [['level', 'ASC'], ['name', 'ASC']],
        attributes: ['id', 'name', 'level'],
        limit: 5000,
      }),
    ]);
    res.render('admin/election-constituencies', {
      title: `Constituency Settings — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      level,
      parentId,
      rows,
      counts: Object.fromEntries(counts.map((row) => [row.level, Number(row.count)])),
      states,
      parents,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
      childLevels: ELECTION_CHILD_LEVELS,
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/constituencies', requireAdmin, requirePermission('election.constituencies'), async (req, res, next) => {
  try {
    const level = String(req.body.level || '');
    if (!ELECTION_LEVELS.includes(level)) {
      req.flash('error', 'Choose a valid constituency level.');
      return res.redirect('/admin/election/constituencies');
    }
    const name = sanitizePlainText(req.body.name, 160);
    if (!name) {
      req.flash('error', 'A name is required.');
      return res.redirect(`/admin/election/constituencies?level=${level}`);
    }
    const parentLevel = ELECTION_PARENT_LEVEL[level];
    let parentId = null;
    if (parentLevel) {
      const candidate = parseInt(req.body.parentId, 10);
      const parent = Number.isFinite(candidate) ? await db.Constituency.findByPk(candidate) : null;
      if (!parent || parent.level !== parentLevel) {
        req.flash('error', `Select the ${electionLevelLabel(parentLevel)} this ${electionLevelLabel(level)} belongs to.`);
        return res.redirect(`/admin/election/constituencies?level=${level}`);
      }
      parentId = parent.id;
    }
    await db.Constituency.create({
      level,
      parentId,
      name,
      code: sanitizePlainText(req.body.code, 60) || null,
      sortOrder: electionNumber(req.body.sortOrder, 9999),
      registeredVoters: level === 'polling_unit' ? electionNumber(req.body.registeredVoters) : 0,
      isActive: true,
    });
    req.flash('success', `${electionLevelLabel(level)} “${name}” added.`);
    res.redirect(`/admin/election/constituencies?level=${level}${parentId ? `&parentId=${parentId}` : ''}`);
  } catch (err) { next(err); }
});

app.post('/admin/election/constituencies/:id', requireAdmin, requirePermission('election.constituencies'), async (req, res, next) => {
  try {
    const row = await db.Constituency.findByPk(req.params.id);
    if (!row) { req.flash('error', 'Constituency not found.'); return res.redirect('/admin/election/constituencies'); }
    const name = sanitizePlainText(req.body.name, 160);
    if (name) row.name = name;
    row.code = sanitizePlainText(req.body.code, 60) || null;
    row.sortOrder = electionNumber(req.body.sortOrder, 9999);
    if (row.level === 'polling_unit') row.registeredVoters = electionNumber(req.body.registeredVoters);
    row.isActive = String(req.body.isActive) === 'true' || req.body.isActive === true;
    await row.save();
    req.flash('success', 'Constituency updated.');
    res.redirect(`/admin/election/constituencies?level=${row.level}`);
  } catch (err) { next(err); }
});

app.post('/admin/election/constituencies/:id/delete', requireAdmin, requirePermission('election.constituencies'), async (req, res, next) => {
  try {
    const row = await db.Constituency.findByPk(req.params.id);
    if (!row) { req.flash('error', 'Constituency not found.'); return res.redirect('/admin/election/constituencies'); }
    const [children, results, incidents] = await Promise.all([
      db.Constituency.count({ where: { parentId: row.id } }),
      row.level === 'polling_unit' ? db.ElectionResult.count({ where: { pollingUnitId: row.id } }) : 0,
      db.ElectionIncident.count({ where: { constituencyId: row.id } }),
    ]);
    if (children > 0) {
      req.flash('error', `“${row.name}” still has ${children} child constituent${children === 1 ? 'y' : 'ies'} — remove those first.`);
    } else if (results > 0 || incidents > 0) {
      req.flash('error', `“${row.name}” already has election records and cannot be deleted.`);
    } else {
      await db.ConstituencyAgent.destroy({ where: { constituencyId: row.id } });
      await row.destroy();
      req.flash('success', `“${row.name}” deleted.`);
    }
    res.redirect(`/admin/election/constituencies?level=${row.level}`);
  } catch (err) { next(err); }
});

/* Checkbox groups arrive either as an array or as one comma-joined string
   (URLSearchParams joins repeated keys when a test posts an array). */
function formList(value) {
  if (Array.isArray(value)) return value.flatMap((item) => String(item).split(',')).map((item) => item.trim()).filter(Boolean);
  if (value === undefined || value === null) return [];
  return String(value).split(',').map((item) => item.trim()).filter(Boolean);
}

/* -------- Political parties register -------- */
app.get('/admin/election/parties', requireAdmin, requirePermission('election.parties'), async (req, res, next) => {
  try {
    const parties = await loadPoliticalParties({ force: true });
    const elections = await db.Election.findAll({ attributes: ['id', 'name', 'parties'] });
    const counts = {};
    elections.forEach((election) => {
      electionParties(election).forEach((party) => {
        counts[party.code] = (counts[party.code] || 0) + 1;
      });
    });
    res.render('admin/election-parties', {
      title: `Political Parties — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      parties,
      counts,
    });
  } catch (err) { next(err); }
});

function partyFormValues(body) {
  const name = sanitizePlainText(body.name, 160);
  const code = sanitizePlainText(body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const color = /^#[0-9a-f]{6}$/i.test(String(body.color || '')) ? String(body.color) : '#78909c';
  return {
    name,
    code,
    color,
    sortOrder: electionNumber(body.sortOrder, 999),
    isActive: String(body.isActive) === 'true' || body.isActive === true,
  };
}

app.post('/admin/election/parties', requireAdmin, requirePermission('election.parties'), async (req, res, next) => {
  try {
    const values = partyFormValues(req.body);
    if (!values.name || !values.code) {
      req.flash('error', 'A party name and an abbreviation are required.');
      return res.redirect('/admin/election/parties');
    }
    const clash = await db.PoliticalParty.findOne({ where: { code: values.code } });
    if (clash) {
      req.flash('error', `A party with the abbreviation ${values.code} already exists.`);
      return res.redirect('/admin/election/parties');
    }
    const party = await db.PoliticalParty.create(values);
    await loadPoliticalParties({ force: true });
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'party.create',
      module: 'election', targetType: 'political_party', targetId: String(party.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', `${party.name} (${party.code}) added to the register.`);
    res.redirect('/admin/election/parties');
  } catch (err) { next(err); }
});

app.post('/admin/election/parties/:id', requireAdmin, requirePermission('election.parties'), async (req, res, next) => {
  try {
    const party = await db.PoliticalParty.findByPk(req.params.id);
    if (!party) { req.flash('error', 'Party not found.'); return res.redirect('/admin/election/parties'); }
    const values = partyFormValues(req.body);
    if (!values.name || !values.code) {
      req.flash('error', 'A party name and an abbreviation are required.');
      return res.redirect('/admin/election/parties');
    }
    const clash = await db.PoliticalParty.findOne({ where: { code: values.code } });
    if (clash && clash.id !== party.id) {
      req.flash('error', `Another party already uses ${values.code}.`);
      return res.redirect('/admin/election/parties');
    }
    const previousCode = party.code;
    Object.assign(party, values);
    await party.save();
    /* Keep every election pointing at the party when its abbreviation changes. */
    if (previousCode !== party.code) {
      const elections = await db.Election.findAll();
      for (const election of elections) {
        let stored = [];
        try { stored = JSON.parse(election.parties || '[]'); } catch (_) { stored = []; }
        const codes = stored.map((entry) => (typeof entry === 'string' ? entry : entry && entry.code)).filter(Boolean);
        if (codes.map((code) => String(code).toUpperCase()).includes(String(previousCode).toUpperCase())) {
          const updated = codes.map((code) => ({ code: String(code).toUpperCase() === String(previousCode).toUpperCase() ? party.code : code }));
          await election.update({ parties: JSON.stringify(updated) });
        }
      }
    }
    await loadPoliticalParties({ force: true });
    req.flash('success', 'Party updated.');
    res.redirect('/admin/election/parties');
  } catch (err) { next(err); }
});

app.post('/admin/election/parties/:id/delete', requireAdmin, requirePermission('election.parties'), async (req, res, next) => {
  try {
    const party = await db.PoliticalParty.findByPk(req.params.id);
    if (!party) { req.flash('error', 'Party not found.'); return res.redirect('/admin/election/parties'); }
    const elections = await db.Election.findAll();
    const inUse = elections.filter((election) => electionParties(election).some((entry) => entry.code === party.code));
    if (inUse.length) {
      req.flash('error', `${party.name} contests ${inUse.length} election(s) (${inUse.map((row) => row.name).join(', ')}) — remove it from those elections first.`);
      return res.redirect('/admin/election/parties');
    }
    await party.destroy();
    await loadPoliticalParties({ force: true });
    req.flash('success', `${party.name} deleted.`);
    res.redirect('/admin/election/parties');
  } catch (err) { next(err); }
});

/* Elections store only party codes; names and colours come from the register so
   an edit there is reflected on every page. */
function electionPartiesFromForm(values) {
  const known = new Set(allElectionParties({ includeInactive: true }).map((party) => party.code));
  const codes = formList(values)
    .map((value) => String(value).toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((code) => known.has(code));
  const unique = [...new Set(codes)];
  const chosen = unique.length ? unique : allElectionParties().map((party) => party.code);
  return chosen.map((code) => ({ code }));
}

app.get('/admin/election/settings', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const filters = electionFilterIds(req.query);
    const [elections, options, resultCounts] = await Promise.all([
      db.Election.findAll({ order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      electionFilterOptions(filters),
      db.ElectionResult.findAll({
        attributes: ['electionId', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['electionId'],
        raw: true,
      }),
    ]);
    const wherePu = { level: 'polling_unit' };
    if (filters.ward) wherePu.parentId = filters.ward;
    const pollingUnits = await db.Constituency.findAll({
      where: wherePu,
      order: [['name', 'ASC']],
      attributes: ['id', 'name', 'code', 'registeredVoters', 'parentId'],
      limit: 200,
    });
    const wardNames = filters.ward ? await constituencyNames([filters.ward]) : new Map();
    await loadPoliticalParties();
    res.render('admin/election-settings', {
      title: `Election Settings — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      elections,
      counts: Object.fromEntries(resultCounts.map((row) => [String(row.electionId), Number(row.count)])),
      parties: allElectionParties({ includeInactive: true }),
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
      options,
      filters,
      pollingUnits,
      wardName: filters.ward ? (wardNames.get(filters.ward) || 'ward') : '',
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/settings', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const name = sanitizePlainText(req.body.name, 160);
    if (!name) { req.flash('error', 'Give the election a name.'); return res.redirect('/admin/election/settings'); }
    const election = await db.Election.create({
      name,
      description: sanitizePlainText(req.body.description, 500) || null,
      electionDate: /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.electionDate || '')) ? req.body.electionDate : null,
      parties: JSON.stringify(electionPartiesFromForm(req.body.parties)),
      isActive: String(req.body.isActive) === 'true',
      sortOrder: electionNumber(req.body.sortOrder, 999),
    });
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'election.settings.create',
      module: 'election', targetId: String(election.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', `Election “${election.name}” created with ${electionParties(election).length} contested parties.`);
    res.redirect('/admin/election/settings');
  } catch (err) { next(err); }
});

app.post('/admin/election/settings/voters', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const entries = Object.entries(req.body || {}).filter(([key]) => /^voters_\d+$/.test(key));
    let updated = 0;
    for (const [key, value] of entries) {
      const id = parseInt(key.replace('voters_', ''), 10);
      if (!Number.isFinite(id)) continue;
      const [count] = await db.Constituency.update(
        { registeredVoters: electionNumber(value) },
        { where: { id, level: 'polling_unit' } }
      );
      if (count) updated += 1;
    }
    req.flash('success', `Registered voters saved for ${updated} polling unit${updated === 1 ? '' : 's'}.`);
    const ward = parseInt(req.body.returnWard, 10);
    res.redirect(`/admin/election/settings${Number.isFinite(ward) && ward > 0 ? `?ward=${ward}` : ''}`);
  } catch (err) { next(err); }
});

app.post('/admin/election/settings/:id', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const election = await db.Election.findByPk(req.params.id);
    if (!election) { req.flash('error', 'Election not found.'); return res.redirect('/admin/election/settings'); }
    const name = sanitizePlainText(req.body.name, 160);
    if (name) election.name = name;
    election.description = sanitizePlainText(req.body.description, 500) || null;
    election.electionDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.electionDate || '')) ? req.body.electionDate : null;
    election.parties = JSON.stringify(electionPartiesFromForm(req.body.parties));
    election.isActive = String(req.body.isActive) === 'true' || req.body.isActive === true;
    election.sortOrder = electionNumber(req.body.sortOrder, 999);
    await election.save();
    req.flash('success', 'Election updated.');
    res.redirect('/admin/election/settings');
  } catch (err) { next(err); }
});

app.post('/admin/election/settings/:id/toggle', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const election = await db.Election.findByPk(req.params.id);
    if (!election) { req.flash('error', 'Election not found.'); return res.redirect('/admin/election/settings'); }
    election.isActive = !election.isActive;
    await election.save();
    req.flash('success', `“${election.name}” is now ${election.isActive ? 'active' : 'inactive'} — inactive elections are hidden from the public page.`);
    res.redirect('/admin/election/settings');
  } catch (err) { next(err); }
});

app.post('/admin/election/settings/:id/delete', requireAdmin, requirePermission('election.settings'), async (req, res, next) => {
  try {
    const election = await db.Election.findByPk(req.params.id);
    if (!election) { req.flash('error', 'Election not found.'); return res.redirect('/admin/election/settings'); }
    const used = await db.ElectionResult.count({ where: { electionId: election.id } });
    if (used > 0) {
      req.flash('error', `“${election.name}” already has ${used} result(s) and cannot be deleted.`);
    } else {
      await db.ElectionResultSubmission.destroy({ where: { electionId: election.id } });
      await election.destroy();
      req.flash('success', 'Election deleted.');
    }
    res.redirect('/admin/election/settings');
  } catch (err) { next(err); }
});

/* -------- Agents & assignments -------- */
app.get('/admin/election/agents', requireAdmin, requirePermission('election.agents'), async (req, res, next) => {
  try {
    const [assignments, admins] = await Promise.all([
      db.ConstituencyAgent.findAll({ order: [['id', 'DESC']], limit: 500 }),
      db.Administrator.findAll({
        where: { isActive: true },
        attributes: ['id', 'fullName', 'email', 'isSuperAdmin'],
        order: [['fullName', 'ASC']],
      }),
    ]);
    const [nameMap, adminMap] = await Promise.all([
      constituencyNames(assignments.map((row) => row.constituencyId)),
      Promise.resolve(new Map(admins.map((admin) => [admin.id, admin]))),
    ]);
    const rows = assignments.map((row) => ({
      id: row.id,
      administratorId: row.administratorId,
      adminName: adminMap.get(row.administratorId) ? adminMap.get(row.administratorId).fullName : `Admin #${row.administratorId}`,
      adminEmail: adminMap.get(row.administratorId) ? adminMap.get(row.administratorId).email : '',
      constituencyId: row.constituencyId,
      place: nameMap.get(row.constituencyId) || `Constituency #${row.constituencyId}`,
    }));
    res.render('admin/election-agents', {
      title: `Agents & Assignments — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      rows,
      admins,
      options: await electionFilterOptions({}),
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/agents', requireAdmin, requirePermission('election.agents'), async (req, res, next) => {
  try {
    const administratorId = parseInt(req.body.administratorId, 10);
    const admin = Number.isFinite(administratorId)
      ? await db.Administrator.findByPk(administratorId, { attributes: ['id', 'fullName'] })
      : null;
    if (!admin) {
      req.flash('error', 'Choose the administrator who becomes the agent.');
      return res.redirect('/admin/election/agents');
    }
    const ids = electionFilterIds(req.body);
    const deepest = ELECTION_LEVELS.slice().reverse().find((level) => ids[level]);
    const constituency = deepest ? await db.Constituency.findByPk(ids[deepest]) : null;
    if (!constituency) {
      req.flash('error', 'Choose the constituency the agent will cover.');
      return res.redirect('/admin/election/agents');
    }
    const [, created] = await db.ConstituencyAgent.findOrCreate({
      where: { constituencyId: constituency.id, administratorId: admin.id },
      defaults: { constituencyId: constituency.id, administratorId: admin.id },
    });
    req.flash(created ? 'success' : 'info', created
      ? `${admin.fullName} is now an agent for ${constituency.name} (${electionLevelLabel(constituency.level)}).`
      : `${admin.fullName} already covers ${constituency.name}.`);
    res.redirect('/admin/election/agents');
  } catch (err) { next(err); }
});

app.post('/admin/election/agents/:id/delete', requireAdmin, requirePermission('election.agents'), async (req, res, next) => {
  try {
    await db.ConstituencyAgent.destroy({ where: { id: req.params.id } });
    req.flash('success', 'Agent assignment removed.');
    res.redirect('/admin/election/agents');
  } catch (err) { next(err); }
});

/* -------- Results review, verification and publishing -------- */
app.get('/admin/election/results', requireAdmin, requirePermission('election.verify'), async (req, res, next) => {
  try {
    const where = adminResultWhere(req.query);
    const [rows, counts] = await Promise.all([
      db.ElectionResult.findAll({ where, order: [['id', 'DESC']], limit: 100 }),
      db.ElectionResult.findAll({
        attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['status'],
        raw: true,
      }),
    ]);
    const names = await constituencyNames(rows.flatMap((row) => [row.pollingUnitId, row.wardId, row.lgaId, row.stateConstituencyId, row.zoneId]));
    const adminIds = [...new Set(rows.map((row) => row.uploadedBy).filter(Boolean))];
    const admins = adminIds.length
      ? await db.Administrator.findAll({ where: { id: { [Op.in]: adminIds } }, attributes: ['id', 'fullName'] })
      : [];
    const adminMap = new Map(admins.map((admin) => [admin.id, admin.fullName]));
    const canPublish = await adminHasPermission(req.admin, 'election.publish');
    const [elections, allElections, election] = await Promise.all([
      db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      db.Election.findAll({ attributes: ['id', 'name', 'isActive'] }),
      resolveElection(req.query.election),
    ]);
    const electionNames = new Map(allElections.map((item) => [item.id, item.name]));
    res.render('admin/election-results', {
      title: `Results & Publishing — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      rows: rows.map((row) => {
        const votes = electionPartyVotes(row.partyVotes);
        const total = votes.reduce((sum, vote) => sum + vote.votes, 0);
        const leading = votes.slice().sort((a, b) => b.votes - a.votes)[0];
        return {
          id: row.id,
          election: electionNames.get(row.electionId) || '—',
          pollingUnit: names.get(row.pollingUnitId) || '—',
          ward: names.get(row.wardId) || '—',
          lga: names.get(row.lgaId) || '—',
          zone: names.get(row.zoneId) || '—',
          registeredVoters: row.registeredVoters,
          accreditedVoters: row.accreditedVoters,
          validVotes: row.validVotes,
          rejectedVotes: row.rejectedVotes,
          totalVotesCast: row.totalVotesCast,
          votes,
          total,
          leading: leading && leading.votes > 0 ? leading.party : '—',
          status: row.status,
          isPublished: row.isPublished,
          isFinal: row.isFinal,
          resultSheetPath: row.resultSheetPath,
          comment: row.comment,
          uploadedBy: adminMap.get(row.uploadedBy) || '—',
          createdAt: row.createdAt,
        };
      }),
      counts: Object.fromEntries(counts.map((row) => [row.status, Number(row.count)])),
      canPublish,
      elections,
      election,
      filters: electionFilterIds(req.query),
      options: await electionFilterOptions(electionFilterIds(req.query)),
      statusFilter: String(req.query.status || ''),
      parties: electionParties(election),
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

/* -------- Cross-level comparison: diff submissions made by different agents -------- */
app.get('/admin/election/results/compare', requireAdmin, requirePermission('election.verify'), async (req, res, next) => {
  try {
    const election = await resolveElection(req.query.election);
    const filters = electionFilterIds(req.query);
    const where = {};
    Object.entries(filters).forEach(([level, id]) => {
      const column = ELECTION_LEVEL_COLUMNS[level];
      if (column) where[column] = id;
    });
    if (election) where.electionId = election.id;
    const submissions = await db.ElectionResultSubmission.findAll({
      where,
      order: [['polling_unit_id', 'ASC'], ['id', 'ASC']],
      limit: 2000,
    });

    const agentIds = [...new Set(submissions.map((row) => row.agentId).filter(Boolean))];
    const agents = agentIds.length
      ? await db.Administrator.findAll({ where: { id: { [Op.in]: agentIds } }, attributes: ['id', 'fullName'] })
      : [];
    const agentMap = new Map(agents.map((admin) => [admin.id, admin.fullName]));
    const names = await constituencyNames(submissions.flatMap((row) => [row.pollingUnitId, row.wardId, row.lgaId]));

    const groups = new Map();
    submissions.forEach((row) => {
      const key = String(row.pollingUnitId);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({
        id: row.id,
        level: row.level || 'admin',
        levelLabel: electionLevelLabel(row.level === 'admin' ? 'state' : row.level) === 'State'
          ? 'Administrator' : electionLevelLabel(row.level),
        agent: agentMap.get(row.agentId) || '—',
        registeredVoters: row.registeredVoters || 0,
        accreditedVoters: row.accreditedVoters || 0,
        validVotes: row.validVotes || 0,
        rejectedVotes: row.rejectedVotes || 0,
        totalVotesCast: row.totalVotesCast || 0,
        votes: electionPartyVotes(row.partyVotes),
        resultSheetPath: row.resultSheetPath,
        createdAt: row.createdAt,
      });
    });

    const partyCodes = [...new Set(submissions.flatMap((row) => electionPartyVotes(row.partyVotes).map((vote) => vote.party)))];
    const comparisons = [];
    groups.forEach((entries, pollingUnitId) => {
      /* Only the latest submission of each level/agent matters. */
      const latestBySource = new Map();
      entries.forEach((entry) => {
        const key = `${entry.level}:${entry.agent}`;
        const current = latestBySource.get(key);
        if (!current || new Date(entry.createdAt) >= new Date(current.createdAt)) latestBySource.set(key, entry);
      });
      const latest = [...latestBySource.values()];
      if (latest.length < 2) return;
      const figures = latest.map((entry) => ({
        label: `${entry.levelLabel} · ${entry.agent}`,
        registeredVoters: entry.registeredVoters,
        accreditedVoters: entry.accreditedVoters,
        validVotes: entry.validVotes,
        rejectedVotes: entry.rejectedVotes,
        totalVotesCast: entry.totalVotesCast,
        votes: entry.votes,
        createdAt: entry.createdAt,
      }));
      const diffs = [];
      ['registeredVoters', 'accreditedVoters', 'validVotes', 'rejectedVotes', 'totalVotesCast'].forEach((field) => {
        const values = figures.map((figure) => figure[field]);
        const min = Math.min(...values);
        const max = Math.max(...values);
        if (max !== min) diffs.push({ field, min, max, spread: max - min });
      });
      partyCodes.forEach((code) => {
        const values = figures.map((figure) => (figure.votes.find((vote) => vote.party === code) || { votes: 0 }).votes);
        const min = Math.min(...values);
        const max = Math.max(...values);
        if (max !== min) diffs.push({ field: `party ${code}`, min, max, spread: max - min });
      });
      const row = submissions.find((item) => String(item.pollingUnitId) === pollingUnitId);
      comparisons.push({
        pollingUnitId: Number(pollingUnitId),
        pollingUnit: names.get(Number(pollingUnitId)) || '—',
        ward: names.get(row.wardId) || '—',
        lga: names.get(row.lgaId) || '—',
        figures,
        diffs,
        hasDiscrepancy: diffs.length > 0,
        rows: latest.length,
      });
    });
    comparisons.sort((a, b) => (b.hasDiscrepancy - a.hasDiscrepancy) || (b.diffs.length - a.diffs.length));

    const [elections, options] = await Promise.all([
      db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      electionFilterOptions(filters),
    ]);
    res.render('admin/election-compare', {
      title: `Compare Submissions — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      election,
      elections,
      parties: partyCodes,
      comparisons,
      discrepancies: comparisons.filter((item) => item.hasDiscrepancy).length,
      multiLevel: comparisons.length,
      filters,
      options,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/results/:id/status', requireAdmin, requirePermission('election.verify'), async (req, res, next) => {
  try {
    const row = await db.ElectionResult.findByPk(req.params.id);
    if (!row) { req.flash('error', 'Result not found.'); return res.redirect('/admin/election/results'); }
    const action = String(req.body.action || '');
    if (['publish', 'unpublish', 'final', 'unfinal'].includes(action)) {
      const allowed = await adminHasPermission(req.admin, 'election.publish');
      if (!allowed) { req.flash('error', 'You do not have permission to publish results.'); return res.redirect('/admin/election/results'); }
    }
    if (action === 'publish') {
      row.isPublished = true;
      row.status = 'published';
      row.publishedBy = req.admin.id;
      row.publishedAt = new Date();
    } else if (action === 'unpublish') {
      row.isPublished = false;
      row.status = row.verifiedAt ? 'verified' : 'submitted';
      row.publishedAt = null;
    } else if (action === 'verify') {
      row.status = row.isPublished ? 'published' : 'verified';
      row.verifiedBy = req.admin.id;
      row.verifiedAt = new Date();
    } else if (action === 'reject') {
      row.status = 'rejected';
      row.isPublished = false;
      row.isFinal = false;
    } else if (action === 'final') {
      row.isFinal = true;
    } else if (action === 'unfinal') {
      row.isFinal = false;
    } else {
      req.flash('error', 'Unknown action.');
      return res.redirect('/admin/election/results');
    }
    await row.save();
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: `election.result.${action}`,
      module: 'election', targetId: String(row.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', `Result #${row.id} → ${row.status}${row.isFinal ? ' (final)' : ''}.`);
    res.redirect(req.body.returnTo === 'dashboard' ? '/admin/election' : '/admin/election/results');
  } catch (err) { next(err); }
});

app.post('/admin/election/results/bulk', requireAdmin, requirePermission('election.publish'), async (req, res, next) => {
  try {
    const action = String(req.body.action || '');
    const where = adminResultWhere(req.body);
    const patch = {};
    if (action === 'publish') {
      Object.assign(patch, { isPublished: true, status: 'published', publishedBy: req.admin.id, publishedAt: new Date() });
    } else if (action === 'unpublish') {
      Object.assign(patch, { isPublished: false, status: 'verified', publishedAt: null });
    } else if (action === 'final') {
      Object.assign(patch, { isFinal: true });
    } else if (action === 'unfinal') {
      Object.assign(patch, { isFinal: false });
    } else {
      req.flash('error', 'Unknown bulk action.');
      return res.redirect('/admin/election/results');
    }
    const [count] = await db.ElectionResult.update(patch, { where });
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: `election.result.bulk_${action}`,
      module: 'election', targetId: `${count} row(s)`, ipHash: hashIp(req.ip),
    }).catch(() => {});
    req.flash('success', `${count} result${count === 1 ? '' : 's'} updated (${action}).`);
    res.redirect('/admin/election/results');
  } catch (err) { next(err); }
});

app.get('/admin/election/results/export.csv', requireAdmin, requirePermission('election.verify'), async (req, res, next) => {
  try {
    const rows = await db.ElectionResult.findAll({ where: adminResultWhere(req.query), order: [['id', 'ASC']], limit: 20000 });
    const names = await constituencyNames(rows.flatMap((row) => [row.pollingUnitId, row.wardId, row.lgaId, row.stateConstituencyId, row.zoneId]));
    const header = ['id', 'polling_unit', 'ward', 'lga', 'state_constituency', 'zone', 'registered', 'accredited', 'valid', 'rejected', 'total_cast', ...ELECTION_PARTY_CODES, 'leading', 'status', 'published', 'final'];
    const lines = [header.join(',')];
    rows.forEach((row) => {
      const votes = electionPartyVotes(row.partyVotes);
      const total = votes.reduce((sum, vote) => sum + vote.votes, 0);
      const leading = votes.slice().sort((a, b) => b.votes - a.votes)[0];
      const cells = [
        row.id,
        names.get(row.pollingUnitId) || '',
        names.get(row.wardId) || '',
        names.get(row.lgaId) || '',
        names.get(row.stateConstituencyId) || '',
        names.get(row.zoneId) || '',
        row.registeredVoters, row.accreditedVoters, row.validVotes, row.rejectedVotes, row.totalVotesCast,
        ...votes.map((vote) => vote.votes),
        total && leading ? leading.party : '',
        row.status, row.isPublished ? 'yes' : 'no', row.isFinal ? 'yes' : 'no',
      ];
      lines.push(cells.map((cell) => `"${String(cell == null ? '' : cell).replace(/"/g, '""')}"`).join(','));
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="yes-father-election-results.csv"');
    res.send(lines.join('\n'));
  } catch (err) { next(err); }
});

/* Cascades opened by an election agent only offer their own jurisdiction. */
async function electionJurisdictionRows(req, rows) {
  if (String(req.query.scope || '') !== 'jurisdiction' || !req.session || !req.session.adminId) return rows;
  const admin = await db.Administrator.findByPk(req.session.adminId, { include: [{ model: db.Role, as: 'roles' }] });
  if (!admin) return [];
  if (await adminHasPermission(admin, 'election.publish')) return rows;
  const allowed = await agentConstituencyIds(admin.id);
  return rows.filter((row) => allowed.has(row.id));
}

/* -------- Agent result upload -------- */
app.get('/admin/election/upload', requireAdmin, requirePermission('election.upload'), async (req, res, next) => {
  try {
    const unrestricted = await adminHasPermission(req.admin, 'election.publish');
    const assignment = unrestricted ? null : await agentPrimaryAssignment(req.admin.id);
    const [elections, election] = await Promise.all([
      db.Election.findAll({ where: { isActive: true }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
      resolveElection(req.query.election),
    ]);
    const recent = await db.ElectionResult.findAll({ where: { uploadedBy: req.admin.id }, order: [['id', 'DESC']], limit: 8 });
    const names = await constituencyNames(recent.flatMap((row) => [row.pollingUnitId, row.wardId, row.lgaId]));
    const electionNames = new Map((await db.Election.findAll({ attributes: ['id', 'name'] })).map((row) => [row.id, row.name]));
    /* Agents only ever see the polling units of their own area. */
    const puOptions = assignment ? await pollingUnitsWithin(assignment.constituency) : null;
    res.render('admin/election-upload', {
      title: `Upload Result — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      unrestricted,
      jurisdictionSize: assignment ? assignment.count : null,
      assignment,
      assignedPlace: assignment ? assignment.constituency.name : '',
      assignedLevelLabel: assignment ? electionLevelLabel(assignment.level) : '',
      elections,
      election,
      parties: electionParties(election),
      puOptions,
      options: await electionFilterOptions({}),
      recent: recent.map((row) => ({
        id: row.id,
        election: electionNames.get(row.electionId) || '—',
        pollingUnit: names.get(row.pollingUnitId) || '—',
        ward: names.get(row.wardId) || '—',
        lga: names.get(row.lgaId) || '—',
        status: row.status,
        isPublished: row.isPublished,
        total: electionPartyVotes(row.partyVotes).reduce((sum, vote) => sum + vote.votes, 0),
        createdAt: row.createdAt,
      })),
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/upload', requireAdmin, requirePermission('election.upload'), resultSheetMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const unrestricted = await adminHasPermission(req.admin, 'election.publish');
    const assignment = unrestricted ? null : await agentPrimaryAssignment(req.admin.id);
    const election = await resolveElection(req.body.election);
    if (!election) {
      req.flash('error', 'No election is configured yet — the administration must add one in Election Settings.');
      return res.redirect('/admin/election/upload');
    }
    const ids = electionFilterIds(req.body);
    /* Agents never have to pick their place: their assignment fills it in. */
    const pollingUnitId = ids.polling_unit
      || (assignment && assignment.level === 'polling_unit' ? assignment.constituency.id : null);
    if (!pollingUnitId) {
      req.flash('error', 'Choose the polling unit this result belongs to.');
      return res.redirect(`/admin/election/upload?election=${election.id}`);
    }
    const chain = await constituencyChain(pollingUnitId);
    if (!chain.polling_unit) {
      req.flash('error', 'That polling unit could not be found.');
      return res.redirect(`/admin/election/upload?election=${election.id}`);
    }
    if (!unrestricted) {
      const allowed = await agentConstituencyIds(req.admin.id);
      if (!chainWithinJurisdiction(chain, allowed)) {
        req.flash('error', 'You can only submit results for the jurisdiction you are assigned to.');
        return res.redirect(`/admin/election/upload?election=${election.id}`);
      }
    }

    const parties = electionParties(election);
    const votes = parties.map((party) => ({
      party: party.code,
      votes: electionNumber(req.body[`party_${party.code}`]),
    }));
    const registered = electionNumber(req.body.registeredVoters) || (chain.polling_unit.registeredVoters || 0);
    const accredited = electionNumber(req.body.accreditedVoters);
    const partyTotal = votes.reduce((sum, vote) => sum + vote.votes, 0);
    const valid = electionNumber(req.body.validVotes) || partyTotal;
    const rejected = electionNumber(req.body.rejectedVotes);
    const cast = electionNumber(req.body.totalVotesCast) || (valid + rejected);

    if (registered && accredited > registered) {
      req.flash('error', 'Accredited voters cannot exceed registered voters.');
      return res.redirect(`/admin/election/upload?election=${election.id}`);
    }
    if (!partyTotal && !valid) {
      req.flash('error', 'Enter the votes recorded for at least one party.');
      return res.redirect(`/admin/election/upload?election=${election.id}`);
    }

    const sheet = resultsUploadPath(req);
    const chainIds = electionChainIds(chain);
    const existing = await db.ElectionResult.findOne({ where: { electionId: election.id, pollingUnitId } });
    const payload = {
      electionId: election.id,
      ...chainIds,
      registeredVoters: registered,
      accreditedVoters: accredited,
      validVotes: valid,
      rejectedVotes: rejected,
      totalVotesCast: cast,
      partyVotes: JSON.stringify(votes),
      comment: sanitizePlainText(req.body.comment, 1000) || null,
      status: 'submitted',
      isPublished: false,
      isFinal: false,
      uploadedBy: req.admin.id,
      verifiedBy: null,
      verifiedAt: null,
      publishedBy: null,
      publishedAt: null,
    };
    if (sheet) payload.resultSheetPath = sheet;

    if (existing) {
      if (!sheet) payload.resultSheetPath = existing.resultSheetPath;
      await existing.update(payload);
    } else {
      await db.ElectionResult.create({ pollingUnitId, ...payload });
    }

    /* Immutable copy of every submission so the comparison view can diff what
       agents at different levels reported for the same polling unit. */
    await db.ElectionResultSubmission.create({
      electionId: election.id,
      pollingUnitId,
      ...chainIds,
      level: assignment ? assignment.level : 'admin',
      agentId: req.admin.id,
      registeredVoters: registered,
      accreditedVoters: accredited,
      validVotes: valid,
      rejectedVotes: rejected,
      totalVotesCast: cast,
      partyVotes: JSON.stringify(votes),
      resultSheetPath: sheet || (existing ? existing.resultSheetPath : null),
      comment: payload.comment,
    });

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'election.result.upload',
      module: 'election', targetId: String(pollingUnitId), ipHash: hashIp(req.ip),
    }).catch(() => {});

    req.flash('success', `${election.name}: result for ${chain.polling_unit.name} saved and sent for verification.`);
    res.redirect(`/admin/election/upload?election=${election.id}`);
  } catch (err) { next(err); }
});

/* -------- Situation room (incidents) -------- */
/* Active administrators who may act on election matters (permission `election.view`). */
async function electionAlertRecipients() {
  const permission = await db.Permission.findOne({ where: { key: 'election.view' } });
  if (!permission) return [];
  const roleLinks = await db.RolePermission.findAll({ where: { permissionId: permission.id }, attributes: ['roleId'] });
  const directLinks = await db.AdministratorPermission.findAll({ where: { permissionId: permission.id }, attributes: ['administratorId'] });
  const adminLinks = roleLinks.length
    ? await db.AdministratorRole.findAll({ where: { roleId: { [Op.in]: roleLinks.map((row) => row.roleId) } }, attributes: ['administratorId'] })
    : [];
  const ids = [...new Set([...adminLinks, ...directLinks].map((row) => row.administratorId))];
  const admins = await db.Administrator.findAll({
    where: {
      isActive: true,
      ...(ids.length ? { [Op.or]: [{ id: { [Op.in]: ids } }, { isSuperAdmin: true }] } : { isSuperAdmin: true }),
    },
    attributes: ['email', 'fullName'],
  });
  return admins;
}

/* Fire-and-forget alert to the situation room. */
async function alertSituationRoom(incident, place) {
  try {
    const recipients = await electionAlertRecipients();
    if (!recipients.length) return 0;
    let sent = 0;
    for (const admin of recipients) {
      const ok = await sendTemplatedEmail('election_incident_alert', admin.email, mailVariables({
        fullName: admin.fullName || 'Situation Room',
        incidentTitle: incident.title,
        incidentSeverity: String(incident.severity).toUpperCase(),
        incidentCategory: String(incident.category).replace(/_/g, ' '),
        incidentPlace: place,
        incidentDescription: incident.description || '(no description supplied)',
        incidentUrl: `${APP_URL}/admin/election/incidents`,
      }));
      if (ok) sent += 1;
    }
    console.log(`[ELECTION] Incident #${incident.id} alert sent to ${sent}/${recipients.length} administrator(s).`);
    return sent;
  } catch (err) {
    console.warn('[ELECTION] Incident alert failed:', err.message);
    return 0;
  }
}

app.get('/admin/election/incidents', requireAdmin, requirePermission('election.incidents'), async (req, res, next) => {
  try {
    const where = {};
    const status = String(req.query.status || '');
    if (['open', 'acknowledged', 'resolved'].includes(status)) where.status = status;
    const severity = String(req.query.severity || '');
    if (ELECTION_SEVERITIES.includes(severity)) where.severity = severity;
    Object.entries(electionFilterIds(req.query)).forEach(([level, id]) => {
      const column = ELECTION_LEVEL_COLUMNS[level];
      if (column) where[column] = id;
    });
    const rows = await db.ElectionIncident.findAll({ where, order: [['id', 'DESC']], limit: 100 });
    const names = await constituencyNames(rows.map((row) => row.constituencyId));
    const reporters = [...new Set(rows.map((row) => row.reportedBy).filter(Boolean))];
    const admins = reporters.length ? await db.Administrator.findAll({ where: { id: { [Op.in]: reporters } }, attributes: ['id', 'fullName'] }) : [];
    const adminMap = new Map(admins.map((admin) => [admin.id, admin.fullName]));
    const counts = rows.reduce((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      return acc;
    }, { open: 0, acknowledged: 0, resolved: 0 });
    res.render('admin/election-incidents', {
      title: `Situation Room — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      rows: rows.map((row) => ({
        ...row.toJSON(),
        place: names.get(row.constituencyId) || `Constituency #${row.constituencyId}`,
        reporter: adminMap.get(row.reportedBy) || '—',
      })),
      counts,
      status,
      severity,
      options: await electionFilterOptions(electionFilterIds(req.query)),
      categories: ELECTION_INCIDENT_CATEGORIES,
      severities: ELECTION_SEVERITIES,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

app.get('/admin/election/incidents/new', requireAdmin, requirePermission('election.upload'), async (req, res, next) => {
  try {
    const unrestricted = await adminHasPermission(req.admin, 'election.publish');
    const allowed = unrestricted ? null : await agentConstituencyIds(req.admin.id);
    res.render('admin/election-incident-new', {
      title: `File Incident Report — ${APP_NAME}`,
      layout: false,
      activeModule: 'election',
      unrestricted,
      jurisdictionSize: allowed ? allowed.size : null,
      categories: ELECTION_INCIDENT_CATEGORIES,
      severities: ELECTION_SEVERITIES,
      levels: ELECTION_LEVELS,
      levelLabels: ELECTION_LEVEL_LABELS,
      parentLevel: ELECTION_PARENT_LEVEL,
    });
  } catch (err) { next(err); }
});

app.post('/admin/election/incidents', requireAdmin, requirePermission('election.upload'), incidentPhotoMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const ids = electionFilterIds(req.body);
    const deepest = ELECTION_LEVELS.slice().reverse().find((level) => ids[level]);
    const constituency = deepest ? await db.Constituency.findByPk(ids[deepest]) : null;
    if (!constituency) {
      req.flash('error', 'Choose the constituency where the incident happened.');
      return res.redirect('/admin/election/incidents/new');
    }
    const unrestricted = await adminHasPermission(req.admin, 'election.publish');
    if (!unrestricted) {
      const allowed = await agentConstituencyIds(req.admin.id);
      if (!allowed.has(constituency.id)) {
        req.flash('error', 'You can only report incidents inside your assigned jurisdiction.');
        return res.redirect('/admin/election/incidents/new');
      }
    }
    const title = sanitizePlainText(req.body.title, 200);
    if (!title) {
      req.flash('error', 'Give the incident a short title.');
      return res.redirect('/admin/election/incidents/new');
    }
    const chain = await constituencyChain(constituency.id);
    const incident = await db.ElectionIncident.create({
      constituencyId: constituency.id,
      level: constituency.level,
      ...electionChainIds(chain),
      category: ELECTION_INCIDENT_CATEGORIES.includes(String(req.body.category)) ? String(req.body.category) : 'other',
      severity: ELECTION_SEVERITIES.includes(String(req.body.severity)) ? String(req.body.severity) : 'medium',
      title,
      description: sanitizePlainText(req.body.description, 2000) || null,
      photoPath: resultsUploadPath(req, 'photo'),
      status: 'open',
      reportedBy: req.admin.id,
    });
    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'election.incident.report',
      module: 'election', targetId: String(incident.id), ipHash: hashIp(req.ip),
    }).catch(() => {});
    await alertSituationRoom(incident, `${constituency.name} (${electionLevelLabel(constituency.level)})`);
    req.flash('success', 'Incident reported — the situation room has been alerted.');
    res.redirect(unrestricted ? '/admin/election/incidents' : '/admin/election/upload');
  } catch (err) { next(err); }
});

app.post('/admin/election/incidents/:id/status', requireAdmin, requirePermission('election.incidents'), async (req, res, next) => {
  try {
    const incident = await db.ElectionIncident.findByPk(req.params.id);
    if (!incident) { req.flash('error', 'Incident not found.'); return res.redirect('/admin/election/incidents'); }
    const action = String(req.body.action || '');
    if (action === 'acknowledge') {
      incident.status = 'acknowledged';
      incident.acknowledgedBy = req.admin.id;
    } else if (action === 'resolve') {
      incident.status = 'resolved';
      incident.resolvedBy = req.admin.id;
      incident.resolvedAt = new Date();
    } else if (action === 'reopen') {
      incident.status = 'open';
      incident.resolvedBy = null;
      incident.resolvedAt = null;
    } else {
      req.flash('error', 'Unknown action.');
      return res.redirect('/admin/election/incidents');
    }
    await incident.save();
    req.flash('success', `Incident #${incident.id} is now ${incident.status}.`);
    res.redirect('/admin/election/incidents');
  } catch (err) { next(err); }
});

app.get('/admin/scorecard', requireAdmin, requirePermission('scorecard.view'), async (req, res, next) => {
  try {
    const publications = await db.ScorecardPublication.findAll({
      order: [['sortOrder', 'ASC'], ['id', 'ASC']],
      include: [{
        model: db.ScorecardPage,
        as: 'pages',
        required: false,
        include: [{ model: db.ScorecardProjectComment, as: 'comments', required: false, order: [['createdAt', 'DESC']] }],
        order: [['pageNumber', 'ASC']],
      }],
    });
    res.render('admin/scorecard-manager', { title: `Scorecard Manager — ${APP_NAME}`, layout: false, publications, activeModule: 'scorecard' });
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication', requireAdmin, requirePermission('scorecard.create'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const { title, description, sortOrder, isPublished, showOnTeaser } = req.body;
    if (!title) { req.flash('error', 'Publication title is required.'); return res.redirect('/admin/scorecard'); }
    const slug = slugify(title, { lower: true, strict: true }) + '-' + Date.now().toString(36);
    await db.ScorecardPublication.create({
      title: sanitizePlainText(title, 220), slug,
      description: sanitizePlainText(description, 2000), sortOrder: parseInt(sortOrder, 10) || 0,
      coverImagePath: contentImagePath(req),
      isPublished: String(isPublished) === 'true' || isPublished === true,
      showOnTeaser: String(showOnTeaser) === 'true' || showOnTeaser === true,
    });
    req.flash('success', 'Scorecard publication created.');
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication/:id/edit', requireAdmin, requirePermission('scorecard.edit'), async (req, res, next) => {
  try {
    const pub = await db.ScorecardPublication.findByPk(req.params.id);
    if (!pub) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    const { title, description, sortOrder, showOnTeaser } = req.body;
    if (!title) { req.flash('error', 'Publication title is required.'); return res.redirect('/admin/scorecard'); }
    pub.title = sanitizePlainText(title, 220);
    pub.description = sanitizePlainText(description, 2000);
    pub.sortOrder = parseInt(sortOrder, 10) || 0;
    pub.showOnTeaser = String(showOnTeaser) === 'true' || showOnTeaser === true;
    await pub.save();
    req.flash('success', 'Publication updated.');
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication/:id/delete', requireAdmin, requirePermission('scorecard.delete'), async (req, res, next) => {
  try {
    const pub = await db.ScorecardPublication.findByPk(req.params.id);
    if (!pub) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    const projects = await db.ScorecardPage.findAll({ where: { publicationId: pub.id } });
    await db.ScorecardProjectComment.destroy({ where: { projectId: { [Op.in]: projects.map((p) => p.id).concat([0]) } } });
    projects.forEach((project) => { removeScorecardFile(project.mediaPath); removeScorecardFile(project.thumbnailPath); });
    await db.ScorecardPage.destroy({ where: { publicationId: pub.id } });
    removeContentImage(pub.coverImagePath);
    await pub.destroy();
    req.flash('success', `Publication "${pub.title}" and its ${projects.length} project(s) were deleted.`);
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication/:id/toggle-teaser', requireAdmin, requirePermission('scorecard.edit'), async (req, res, next) => {
  try {
    const pub = await db.ScorecardPublication.findByPk(req.params.id);
    if (!pub) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    pub.showOnTeaser = !pub.showOnTeaser;
    await pub.save();
    req.flash('success', pub.showOnTeaser ? 'Publication will appear in the home teaser.' : 'Publication removed from the home teaser.');
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/:id/page', requireAdmin, requirePermission('scorecard.create'), (req, res, next) => {
  req.uploadTarget = 'scorecard';
  upload.single('mediaFile')(req, res, next);
}, csrfAfterUpload, async (req, res, next) => {
  try {
    const publication = await db.ScorecardPublication.findByPk(req.params.id);
    if (!publication) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    const maxPage = (await db.ScorecardPage.max('pageNumber', { where: { publicationId: publication.id } })) || 0;
    const pageNumber = parseInt(req.body.pageNumber, 10) || maxPage + 1;
    const media = await storeProjectMedia(req.file);
    await db.ScorecardPage.create({
      publicationId: publication.id, pageNumber,
      title: sanitizePlainText(req.body.title, 220), caption: sanitizePlainText(req.body.caption, 1000),
      descriptionHtml: sanitizeHtmlBasic(req.body.descriptionHtml),
      sector: sanitizePlainText(req.body.sector, 160), projectLocation: sanitizePlainText(req.body.projectLocation, 200),
      projectDate: req.body.projectDate || null,
      mediaType: media ? media.mediaType : 'none',
      mediaPath: media ? media.mediaPath : null,
      thumbnailPath: media ? media.thumbnailPath : null,
      isPublished: String(req.body.isPublished) === 'true' || req.body.isPublished === true,
      showOnTeaser: String(req.body.showOnTeaser) === 'true' || req.body.showOnTeaser === true,
    });
    req.flash('success', 'Project added to the publication.');
    res.redirect(`/admin/scorecard#pub-${publication.id}`);
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/page/:pageId/edit', requireAdmin, requirePermission('scorecard.edit'), (req, res, next) => {
  req.uploadTarget = 'scorecard';
  upload.single('mediaFile')(req, res, next);
}, csrfAfterUpload, async (req, res, next) => {
  try {
    const project = await db.ScorecardPage.findByPk(req.params.pageId);
    if (!project) { req.flash('error', 'Project not found.'); return res.redirect('/admin/scorecard'); }
    project.title = sanitizePlainText(req.body.title, 220);
    project.caption = sanitizePlainText(req.body.caption, 1000);
    project.descriptionHtml = sanitizeHtmlBasic(req.body.descriptionHtml);
    project.sector = sanitizePlainText(req.body.sector, 160);
    project.projectLocation = sanitizePlainText(req.body.projectLocation, 200);
    project.projectDate = req.body.projectDate || null;
    const order = parseInt(req.body.pageNumber, 10);
    if (Number.isFinite(order) && order > 0) project.pageNumber = order;
    project.isPublished = String(req.body.isPublished) === 'true' || req.body.isPublished === true;
    project.showOnTeaser = String(req.body.showOnTeaser) === 'true' || req.body.showOnTeaser === true;
    if (req.file) {
      const media = await storeProjectMedia(req.file);
      if (media) {
        removeScorecardFile(project.mediaPath);
        removeScorecardFile(project.thumbnailPath);
        project.mediaPath = media.mediaPath;
        project.thumbnailPath = media.thumbnailPath;
        project.mediaType = media.mediaType;
      }
    }
    await project.save();
    req.flash('success', 'Project updated.');
    res.redirect(`/admin/scorecard#project-${project.id}`);
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/page/:pageId/delete', requireAdmin, requirePermission('scorecard.delete'), async (req, res, next) => {
  try {
    const project = await db.ScorecardPage.findByPk(req.params.pageId);
    if (!project) { req.flash('error', 'Project not found.'); return res.redirect('/admin/scorecard'); }
    await db.ScorecardProjectComment.destroy({ where: { projectId: project.id } });
    removeScorecardFile(project.mediaPath);
    removeScorecardFile(project.thumbnailPath);
    await project.destroy();
    req.flash('success', 'Project deleted.');
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/page/:pageId/toggle-teaser', requireAdmin, requirePermission('scorecard.edit'), async (req, res, next) => {
  try {
    const project = await db.ScorecardPage.findByPk(req.params.pageId);
    if (!project) { req.flash('error', 'Project not found.'); return res.redirect('/admin/scorecard'); }
    project.showOnTeaser = !project.showOnTeaser;
    await project.save();
    req.flash('success', project.showOnTeaser ? 'Project will appear in the home teaser.' : 'Project removed from the home teaser.');
    res.redirect(`/admin/scorecard#project-${project.id}`);
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/page/:pageId/toggle-publish', requireAdmin, requirePermission('scorecard.publish'), async (req, res, next) => {
  try {
    const project = await db.ScorecardPage.findByPk(req.params.pageId);
    if (!project) { req.flash('error', 'Project not found.'); return res.redirect('/admin/scorecard'); }
    project.isPublished = !project.isPublished;
    await project.save();
    req.flash('success', `Project ${project.isPublished ? 'published' : 'unpublished'}.`);
    res.redirect(`/admin/scorecard#project-${project.id}`);
  } catch (err) { next(err); }
});

/* Comment moderation — hiding keeps the row (and the audit trail), delete is final. */
app.post('/admin/scorecard/comment/:commentId/hide', requireAdmin, requirePermission('scorecard.edit'), async (req, res, next) => {
  try {
    const comment = await db.ScorecardProjectComment.findByPk(req.params.commentId);
    if (!comment) { req.flash('error', 'Comment not found.'); return res.redirect('/admin/scorecard'); }
    comment.isHidden = String(req.body.hidden) !== 'false';
    await comment.save();
    req.flash('success', comment.isHidden ? 'Comment hidden from the public scorecard.' : 'Comment visible again.');
    res.redirect(`/admin/scorecard#project-${comment.projectId}`);
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/comment/:commentId/delete', requireAdmin, requirePermission('scorecard.delete'), async (req, res, next) => {
  try {
    const comment = await db.ScorecardProjectComment.findByPk(req.params.commentId);
    if (!comment) { req.flash('error', 'Comment not found.'); return res.redirect('/admin/scorecard'); }
    const projectId = comment.projectId;
    await comment.destroy();
    req.flash('success', 'Comment deleted.');
    res.redirect(`/admin/scorecard#project-${projectId}`);
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication/:id/toggle-publish', requireAdmin, requirePermission('scorecard.publish'), async (req, res, next) => {
  try {
    const pub = await db.ScorecardPublication.findByPk(req.params.id);
    if (!pub) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    pub.isPublished = !pub.isPublished;
    await pub.save();
    req.flash('success', `Publication ${pub.isPublished ? 'published' : 'unpublished'}.`);
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

/* Media */
app.get('/admin/media', requireAdmin, requirePermission('media.view'), async (req, res, next) => {
  try {
    const items = await db.MediaItem.findAll({ include: [{ model: db.MediaCategory, as: 'category' }], order: [['createdAt', 'DESC']], limit: 200 });
    const categories = await db.MediaCategory.findAll({ order: [['name', 'ASC']] });
    res.render('admin/media-manager', { title: `Media Library — ${APP_NAME}`, layout: false, items, categories, activeModule: 'media' });
  } catch (err) { next(err); }
});

app.post('/admin/media', requireAdmin, requirePermission('media.create'), (req, res, next) => {
  req.uploadTarget = 'media';
  upload.single('mediaFile')(req, res, next);
}, csrfAfterUpload, async (req, res, next) => {
  try {
    const { title, description, mediaType, categoryId, externalUrl, downloadable, isPublished } = req.body;
    if (!title) { req.flash('error', 'Media title is required.'); return res.redirect('/admin/media'); }
    let filePath = null; let thumbnailPath = null; let mimeType = null; let fileSize = null;
    if (req.file) {
      filePath = `/uploads/media/${req.file.filename}`;
      mimeType = req.file.mimetype;
      fileSize = req.file.size;
      if (req.file.mimetype.startsWith('image/')) {
        const thumbName = `thumb-${req.file.filename.replace(/\.[^.]+$/, '')}.webp`;
        await sharp(req.file.path).resize(600, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(path.join(MEDIA_UPLOAD_DIR, thumbName));
        thumbnailPath = `/uploads/media/${thumbName}`;
      }
    }
    await db.MediaItem.create({
      title: sanitizePlainText(title, 220), description: sanitizePlainText(description, 2000),
      mediaType: ['image', 'video', 'audio', 'document', 'press_release', 'speech', 'interview'].includes(mediaType) ? mediaType : 'image',
      categoryId: categoryId ? parseInt(categoryId, 10) : null,
      filePath, thumbnailPath, externalUrl: externalUrl ? sanitizePlainText(externalUrl, 1000) : null,
      mimeType, fileSize,
      downloadable: String(downloadable) === 'true' || downloadable === true,
      isPublished: String(isPublished) === 'true' || isPublished === true,
      publishedAt: String(isPublished) === 'true' || isPublished === true ? new Date() : null,
    });
    req.flash('success', 'Media item uploaded.');
    res.redirect('/admin/media');
  } catch (err) { next(err); }
});

app.post('/admin/media/:id/toggle-publish', requireAdmin, requirePermission('media.publish'), async (req, res, next) => {
  try {
    const item = await db.MediaItem.findByPk(req.params.id);
    if (!item) { req.flash('error', 'Media item not found.'); return res.redirect('/admin/media'); }
    item.isPublished = !item.isPublished;
    item.publishedAt = item.isPublished ? new Date() : null;
    await item.save();
    req.flash('success', `Media item ${item.isPublished ? 'published' : 'unpublished'}.`);
    res.redirect('/admin/media');
  } catch (err) { next(err); }
});

app.post('/admin/media/:id/delete', requireAdmin, requirePermission('media.delete'), async (req, res, next) => {
  try {
    const item = await db.MediaItem.findByPk(req.params.id);
    if (item && item.filePath) { const abs = path.join(__dirname, 'public', item.filePath.replace(/^\//, '')); if (fs.existsSync(abs)) fs.unlinkSync(abs); }
    if (item && item.thumbnailPath) { const thumbAbs = path.join(__dirname, 'public', item.thumbnailPath.replace(/^\//, '')); if (fs.existsSync(thumbAbs)) fs.unlinkSync(thumbAbs); }
    await db.MediaItem.destroy({ where: { id: req.params.id } });
    req.flash('success', 'Media item deleted.');
    res.redirect('/admin/media');
  } catch (err) { next(err); }
});

/* Live streams */
/* -------- Admin: list live streams -------- */
app.get('/admin/live', requireAdmin, requirePermission('live.view'), async (req, res, next) => {
  try {
    const streams = await db.LiveStream.findAll({ order: [['createdAt', 'DESC']] });
    res.render('admin/live-manager', {
      title: `Live Streams — ${APP_NAME}`,
      layout: false,
      streams,
      activeModule: 'live',
    });
  } catch (err) { next(err); }
});

/* -------- Admin: create a live stream -------- */

/* Accepts a bare 11-character YouTube ID or any of the common YouTube URL
   shapes (watch?v=ID, youtu.be/ID, /embed/ID, /live/ID, /shorts/ID) and
   returns the bare ID, or null when no valid ID can be extracted. */
function normalizeYoutubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  let candidate = raw;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    const youtubeHosts = new Set([
      'youtube.com', 'm.youtube.com', 'music.youtube.com', 'studio.youtube.com',
      'youtube-nocookie.com', 'gaming.youtube.com',
    ]);
    if (host === 'youtu.be') {
      candidate = url.pathname.slice(1).split('/')[0];
    } else if (youtubeHosts.has(host)) {
      /* /watch?v=ID, /live/ID, /embed/ID, /shorts/ID, and YouTube Studio's
         /video/ID/edit. */
      const v = url.searchParams.get('v');
      const m = /\/(?:embed|live|shorts|v|video)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(url.pathname);
      if (v) candidate = v;
      else if (m) candidate = m[1];
    }
  } catch (_) { /* not a URL — the plain-ID test below will reject it */ }

  return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
}

app.post('/admin/live', requireAdmin, requirePermission('live.create'), async (req, res, next) => {
  try {
    const { title, description, scheduledAt, youtubeVideoId, isPublic } = req.body;

    if (!title || title.trim().length === 0) {
      req.flash('error', 'Stream title is required.');
      return res.redirect('/admin/live');
    }

    /* YouTube video IDs are exactly 11 characters, composed of
       A-Z, a-z, 0-9, hyphen and underscore. A full YouTube URL is accepted and
       reduced to its ID. Validate before saving so a mistyped ID fails loudly
       in the admin, not silently on the public page. */
    let cleanVideoId = null;
    if (youtubeVideoId && youtubeVideoId.trim().length > 0) {
      cleanVideoId = normalizeYoutubeVideoId(youtubeVideoId);
      if (!cleanVideoId) {
        req.flash('error', 'The YouTube video ID must be exactly 11 characters (letters, digits, hyphens, underscores), or a full YouTube link containing one.');
        return res.redirect('/admin/live');
      }
    }

    const stream = await db.LiveStream.create({
      title: sanitizePlainText(title, 220),
      description: sanitizePlainText(description, 2000) || null,
      status: 'scheduled',
      scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
      youtubeVideoId: cleanVideoId,
      isPublic: String(isPublic) === 'true' || isPublic === true,
    });

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'live.create', module: 'live',
      targetType: 'live_stream', targetId: String(stream.id),
      ipHash: hashIp(req.ip),
      metaJson: JSON.stringify({ youtubeVideoId: cleanVideoId }),
    });

    req.flash('success', 'Live stream record created. When the broadcast goes live on YouTube, set its status to “live” here.');
    res.redirect('/admin/live');
  } catch (err) { next(err); }
});

/* -------- Admin: set / replace the YouTube video ID of a stream -------- */
app.post('/admin/live/:id/video', requireAdmin, requirePermission('live.edit'), async (req, res, next) => {
  try {
    const stream = await db.LiveStream.findByPk(req.params.id);
    if (!stream) { req.flash('error', 'Stream not found.'); return res.redirect('/admin/live'); }

    const raw = typeof req.body.youtubeVideoId === 'string' ? req.body.youtubeVideoId : '';
    let cleanVideoId = null;
    if (raw.trim().length > 0) {
      cleanVideoId = normalizeYoutubeVideoId(raw);
      if (!cleanVideoId) {
        req.flash('error', 'That is not a valid YouTube video ID or link. The ID is the 11 characters after v= or youtu.be/.');
        return res.redirect('/admin/live');
      }
    }

    stream.youtubeVideoId = cleanVideoId;
    await stream.save();

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'live.video.update', module: 'live',
      targetType: 'live_stream', targetId: String(stream.id), ipHash: hashIp(req.ip),
      metaJson: JSON.stringify({ youtubeVideoId: cleanVideoId }),
    });

    req.flash('success', cleanVideoId
      ? `YouTube video ID saved (${cleanVideoId}). Set the status to “live” when the broadcast starts.`
      : 'YouTube video ID cleared for this stream.');
    res.redirect('/admin/live');
  } catch (err) { next(err); }
});

app.post('/admin/live/:id/status', requireAdmin, requirePermission('live.manage'), async (req, res, next) => {
  try {
    const { status } = req.body;
    const stream = await db.LiveStream.findByPk(req.params.id);
    if (!stream) { req.flash('error', 'Stream not found.'); return res.redirect('/admin/live'); }
    if (!['scheduled', 'live', 'ended', 'archived'].includes(status)) {
      req.flash('error', 'Invalid status.');
      return res.redirect('/admin/live');
    }

    stream.status = status;
    if (status === 'live') stream.startedAt = new Date();
    if (status === 'ended' || status === 'archived') stream.endedAt = new Date();
    await stream.save();

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: `live.status.${status}`, module: 'live',
      targetType: 'live_stream', targetId: String(stream.id), ipHash: hashIp(req.ip),
    });

    req.flash('success', `Stream status changed to ${status}.`);
    res.redirect('/admin/live');
  } catch (err) { next(err); }
});

/* `googleapis` is only needed by the optional YouTube OAuth helper. Require it
   lazily so a missing package cannot crash the whole site at boot time — the
   rest of the app does not depend on it. */
let _googleApis;
function loadGoogleApis() {
  if (_googleApis !== undefined) return _googleApis;
  try {
    _googleApis = require('googleapis').google;
  } catch (err) {
    console.warn('[YOUTUBE] Package "googleapis" is not installed — YouTube OAuth is disabled. Run: npm install googleapis');
    _googleApis = null;
  }
  return _googleApis;
}

function getOAuthClient() {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) return null;
  const google = loadGoogleApis();
  if (!google) return null;
  return new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI
  );
}

app.get('/admin/youtube/oauth2callback', requireAdmin, async (req, res, next) => {
  try {
    const client = getOAuthClient();
    if (!client) { req.flash('error', 'YouTube OAuth is not configured: set YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET in .env and install the "googleapis" package.'); return res.redirect('/admin/live'); }
    const { code } = req.query;
    if (!code) { req.flash('error', 'No authorization code returned.'); return res.redirect('/admin/live'); }

    const { tokens } = await client.getToken(code);
    req.flash(
      'success',
      `OAuth tokens received. Add this refresh_token to .env as YOUTUBE_REFRESH_TOKEN and restart the app: ${tokens.refresh_token || '(none returned — revoke and retry with prompt=consent)'}`
    );
    res.redirect('/admin/live');
  } catch (err) { next(err); }
});

/* News */
app.get('/admin/news', requireAdmin, requirePermission('news.view'), async (req, res, next) => {
  try {
    const posts = await db.NewsPost.findAll({ order: [['createdAt', 'DESC']], limit: 200 });
    res.render('admin/news-manager', { title: `News & Announcements — ${APP_NAME}`, layout: false, posts, activeModule: 'news' });
  } catch (err) { next(err); }
});

app.post('/admin/news', requireAdmin, requirePermission('news.create'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const { title, excerpt, contentHtml, isPublished } = req.body;
    if (!title) { req.flash('error', 'Title is required.'); return res.redirect('/admin/news'); }
    const slug = slugify(title, { lower: true, strict: true }) + '-' + Date.now().toString(36);
    await db.NewsPost.create({
      title: sanitizePlainText(title, 240), slug, excerpt: sanitizePlainText(excerpt, 500),
      contentHtml: sanitizeHtmlBasic(contentHtml), contentPlain: sanitizePlainText(contentHtml, 50000),
      featuredImagePath: contentImagePath(req),
      authorAdminId: req.admin.id, isPublished: String(isPublished) === 'true' || isPublished === true,
      publishedAt: String(isPublished) === 'true' || isPublished === true ? new Date() : null,
    });
    req.flash('success', 'News post created.');
    res.redirect('/admin/news');
  } catch (err) { next(err); }
});

app.post('/admin/news/:id/toggle-publish', requireAdmin, requirePermission('news.publish'), async (req, res, next) => {
  try {
    const post = await db.NewsPost.findByPk(req.params.id);
    if (!post) { req.flash('error', 'Post not found.'); return res.redirect('/admin/news'); }
    post.isPublished = !post.isPublished;
    post.publishedAt = post.isPublished ? new Date() : null;
    await post.save();
    req.flash('success', `News post ${post.isPublished ? 'published' : 'unpublished'}.`);
    res.redirect('/admin/news');
  } catch (err) { next(err); }
});

/* -------- AI provider connection test (admin) -------- */
app.post('/admin/ai-config/test', requireAdmin, requirePermission('ai.edit'), async (req, res, next) => {
  try {
    const config = await db.AiConfiguration.findOne();
    const lines = [];

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      lines.push('Gemini: no GEMINI_API_KEY configured');
    } else {
      const primary = sanitizeModelName(config && config.geminiPrimaryModel, DEFAULT_GEMINI_MODEL);
      const discovered = await listGeminiModels(geminiKey);
      const candidates = [...new Set([primary, ...discovered])].slice(0, 3);
      if (candidates.length === 0) lines.push('Gemini: no usable model found');
      for (const modelId of candidates) {
        try {
          const out = await callGemini(geminiKey, modelId, 'You are a health check.', [], 'Reply with the single word OK.');
          lines.push(`Gemini ${modelId}: OK ("${String(out.text).trim().slice(0, 20)}")`);
          break;
        } catch (err) {
          lines.push(`Gemini ${modelId}: FAILED — ${err.message.slice(0, 120)}`);
        }
      }
    }

    const groqKey = process.env.GROQ_API_KEY;
    if (!groqKey) {
      lines.push('Groq: no GROQ_API_KEY configured');
    } else {
      const configuredGroq = ((config && config.groqModels) || '').split(',').map((s) => s.trim()).filter(Boolean);
      const discoveredGroq = await listGroqModels(groqKey);
      const candidates = [...new Set([...configuredGroq, ...discoveredGroq])].slice(0, 3);
      if (candidates.length === 0) lines.push('Groq: no usable model found');
      for (const model of candidates) {
        try {
          const out = await callGroq(groqKey, model, 'You are a health check.', [], 'Reply with the single word OK.');
          lines.push(`Groq ${model}: OK ("${String(out.text).trim().slice(0, 20)}")`);
          break;
        } catch (err) {
          lines.push(`Groq ${model}: FAILED — ${err.message.slice(0, 120)}`);
        }
      }
    }

    const ok = lines.some((line) => line.includes(': OK'));
    console.log('[AI] Provider test', { ok, lines });
    req.flash(ok ? 'success' : 'error', `AI provider test — ${lines.join(' | ')}`);
    res.redirect('/admin/ai-config');
  } catch (err) { next(err); }
});

/* AI config */
app.get('/admin/ai-config', requireAdmin, requirePermission('ai.view'), async (req, res, next) => {
  try {
    let config = await db.AiConfiguration.findOne();
    if (!config) config = await db.AiConfiguration.create({});
    res.render('admin/ai-config', { title: `AI Assistant Configuration — ${APP_NAME}`, layout: false, config, activeModule: 'ai' });
  } catch (err) { next(err); }
});

app.post('/admin/ai-config', requireAdmin, requirePermission('ai.edit'), (req, res, next) => {
  req.uploadTarget = 'assistant';
  upload.single('assistantIcon')(req, res, next);
}, csrfAfterUpload, async (req, res, next) => {
  try {
    const config = await db.AiConfiguration.findOne();
    if (!config) { req.flash('error', 'AI configuration not initialised.'); return res.redirect('/admin/ai-config'); }
    config.assistantName = sanitizePlainText(req.body.assistantName, 120) || 'Yes Fada';
    config.welcomeMessage = sanitizePlainText(req.body.welcomeMessage, 2000);
    config.systemInstructions = sanitizePlainText(req.body.systemInstructions, 10000);
    config.primaryProvider = req.body.primaryProvider === 'groq' ? 'groq' : 'gemini';
    config.geminiPrimaryModel = sanitizePlainText(req.body.geminiPrimaryModel, 120) || PREFERRED_GEMINI_MODEL;
    config.geminiFallbackModels = sanitizePlainText(req.body.geminiFallbackModels, 500);
    config.groqModels = sanitizePlainText(req.body.groqModels, 500);
    config.webSearchEnabled = String(req.body.webSearchEnabled) === 'true' || req.body.webSearchEnabled === true;
    config.isEnabled = String(req.body.isEnabled) === 'true' || req.body.isEnabled === true;
    if (req.file) config.assistantIconPath = `/uploads/assistant/${req.file.filename}`;
    await config.save();
    invalidateAiConfigCache();
    req.flash('success', 'AI configuration updated.');
    res.redirect('/admin/ai-config');
  } catch (err) { next(err); }
});

/* -------- Attach / replace the image on an existing content item -------- */
app.post('/admin/news/:id/image', requireAdmin, requirePermission('news.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const post = await db.NewsPost.findByPk(req.params.id);
    if (!post) { req.flash('error', 'News post not found.'); return res.redirect('/admin/news'); }
    const image = contentImagePath(req);
    if (!image) { req.flash('error', 'Choose an image file first.'); return res.redirect('/admin/news'); }
    removeContentImage(post.featuredImagePath);
    post.featuredImagePath = image;
    await post.save();
    req.flash('success', 'News image updated.');
    res.redirect('/admin/news');
  } catch (err) { next(err); }
});

app.post('/admin/events/:id/image', requireAdmin, requirePermission('events.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const ev = await db.CampaignEvent.findByPk(req.params.id);
    if (!ev) { req.flash('error', 'Event not found.'); return res.redirect('/admin/events'); }
    const image = contentImagePath(req);
    if (!image) { req.flash('error', 'Choose an image file first.'); return res.redirect('/admin/events'); }
    removeContentImage(ev.imagePath);
    ev.imagePath = image;
    await ev.save();
    req.flash('success', 'Event image updated.');
    res.redirect('/admin/events');
  } catch (err) { next(err); }
});

app.post('/admin/scorecard/publication/:id/image', requireAdmin, requirePermission('scorecard.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const pub = await db.ScorecardPublication.findByPk(req.params.id);
    if (!pub) { req.flash('error', 'Publication not found.'); return res.redirect('/admin/scorecard'); }
    const image = contentImagePath(req);
    if (!image) { req.flash('error', 'Choose an image file first.'); return res.redirect('/admin/scorecard'); }
    removeContentImage(pub.coverImagePath);
    pub.coverImagePath = image;
    await pub.save();
    req.flash('success', 'Scorecard cover updated.');
    res.redirect('/admin/scorecard');
  } catch (err) { next(err); }
});

/* Site config */
app.get('/admin/site-config', requireAdmin, requirePermission('site_config.view'), async (req, res, next) => {
  try {
    const [settings, heroSlides] = await Promise.all([
      db.SiteSetting.findAll({ order: [['group', 'ASC'], ['key', 'ASC']] }),
      db.HeroSlide.findAll({ order: [['sortOrder', 'ASC'], ['id', 'ASC']] }),
    ]);
    res.render('admin/site-config', { title: `Website Configuration — ${APP_NAME}`, layout: false, settings, heroSlides, activeModule: 'site_config' });
  } catch (err) { next(err); }
});

app.post('/admin/site-config', requireAdmin, requirePermission('site_config.edit'), async (req, res, next) => {
  try {
    const updates = req.body.settings || {};
    let changed = 0;

    for (const [key, value] of Object.entries(updates)) {
      if (!/^[a-z0-9_]{1,120}$/i.test(key)) continue; // ignore junk field names
      const clean = sanitizePlainText(String(value), 5000);
      const [setting, created] = await db.SiteSetting.findOrCreate({
        where: { key },
        defaults: { key, value: clean, group: SITE_SETTING_GROUPS[key] || 'general' },
      });
      if (!created && setting.value !== clean) {
        setting.value = clean;
        await setting.save();
        changed += 1;
      }
    }

    /* Make the new values visible immediately (the public templates read `site`
       through a short-lived cache). */
    invalidateSiteSettings();

    await db.ActivityLog.create({
      actorType: 'admin', actorId: req.admin.id, action: 'site_config.update', module: 'site_config',
      ipHash: hashIp(req.ip), metaJson: JSON.stringify({ changedKeys: changed }),
    }).catch(() => {});

    console.log('[SETTINGS] Website settings saved', { adminId: req.admin.id, changed });
    req.flash('success', 'Website settings saved — the public site now shows the new values.');
    res.redirect('/admin/site-config');
  } catch (err) { next(err); }
});

/* -------- Website Configuration: hero slideshow -------- */
app.post('/admin/site-config/hero', requireAdmin, requirePermission('site_config.edit'), heroMediaMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const mediaPath = heroMediaPath(req);
    if (!mediaPath) { req.flash('error', 'Choose an image or video first.'); return res.redirect('/admin/site-config'); }
    await db.HeroSlide.create({
      mediaType: heroMediaType(req),
      mediaPath,
      caption: sanitizePlainText(req.body.caption, 160) || null,
      description: sanitizePlainText(req.body.description, 500) || null,
      sortOrder: parseInt(req.body.sortOrder, 10) || 0,
      isActive: true,
    });
    req.flash('success', 'Hero slide added — the public hero slideshow now includes it.');
    res.redirect('/admin/site-config');
  } catch (err) { next(err); }
});

app.post('/admin/site-config/hero/:id', requireAdmin, requirePermission('site_config.edit'), async (req, res, next) => {
  try {
    const slide = await db.HeroSlide.findByPk(req.params.id);
    if (!slide) { req.flash('error', 'Slide not found.'); return res.redirect('/admin/site-config'); }
    slide.caption = sanitizePlainText(req.body.caption, 160) || null;
    slide.description = sanitizePlainText(req.body.description, 500) || null;
    slide.sortOrder = parseInt(req.body.sortOrder, 10) || 0;
    slide.isActive = String(req.body.isActive) === 'true' || req.body.isActive === true;
    await slide.save();
    req.flash('success', 'Hero slide updated.');
    res.redirect('/admin/site-config');
  } catch (err) { next(err); }
});

app.post('/admin/site-config/hero/:id/delete', requireAdmin, requirePermission('site_config.edit'), async (req, res, next) => {
  try {
    const slide = await db.HeroSlide.findByPk(req.params.id);
    if (slide) { removeHeroMedia(slide.mediaPath); await slide.destroy(); }
    req.flash('success', 'Hero slide removed.');
    res.redirect('/admin/site-config');
  } catch (err) { next(err); }
});

/* -------- Website Configuration: hero portrait upload -------- */
app.post('/admin/site-config/portrait', requireAdmin, requirePermission('site_config.edit'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const image = contentImagePath(req);
    if (!image) { req.flash('error', 'Choose an image file first.'); return res.redirect('/admin/site-config'); }
    const [setting] = await db.SiteSetting.findOrCreate({
      where: { key: 'hero_portrait' },
      defaults: { key: 'hero_portrait', value: '', group: 'appearance' },
    });
    removeContentImage(setting.value);
    setting.value = image;
    await setting.save();
    invalidateSiteSettings();
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'site_config.hero_portrait', module: 'site_config', ipHash: hashIp(req.ip) }).catch(() => {});
    console.log('[SETTINGS] Hero portrait updated', { adminId: req.admin.id, image });
    req.flash('success', 'Hero portrait updated — it is live on the home page.');
    res.redirect('/admin/site-config');
  } catch (err) { next(err); }
});

/* Activity logs */
app.get('/admin/activity-logs', requireAdmin, requirePermission('logs.view'), async (req, res, next) => {
  try {
    const logs = await db.ActivityLog.findAll({ order: [['createdAt', 'DESC']], limit: 300 });
    res.render('admin/activity-logs', { title: `Activity Logs — ${APP_NAME}`, layout: false, logs, activeModule: 'logs' });
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   11. NEW IN BATCH 3.5 — EVENTS
   ------------------------------------------------------------------------- */

app.get('/admin/events', requireAdmin, requirePermission('events.view'), async (req, res, next) => {
  try {
    const events = await db.CampaignEvent.findAll({ order: [['startsAt', 'DESC']] });
    res.render('admin/events-manager', { title: `Campaign Events — ${APP_NAME}`, layout: false, events, activeModule: 'events' });
  } catch (err) { next(err); }
});

app.post('/admin/events', requireAdmin, requirePermission('events.create'), contentImageMiddleware, csrfAfterUpload, async (req, res, next) => {
  try {
    const { title, description, location, startsAt, endsAt, isPublished } = req.body;
    if (!title || !startsAt) { req.flash('error', 'Title and start time are required.'); return res.redirect('/admin/events'); }
    const event = await db.CampaignEvent.create({
      title: sanitizePlainText(title, 240), description: sanitizePlainText(description, 2000),
      location: sanitizePlainText(location, 300), imagePath: contentImagePath(req),
      startsAt: new Date(startsAt), endsAt: endsAt ? new Date(endsAt) : null,
      isPublished: String(isPublished) === 'true' || isPublished === true,
    });
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'event.create', module: 'events', ipHash: hashIp(req.ip) });
    /* Published immediately → tell every supporter (runs in the background). */
    if (event.isPublished) announceEventToUsers(event).catch(() => {});
    req.flash('success', 'Event created.');
    res.redirect('/admin/events');
  } catch (err) { next(err); }
});

app.post('/admin/events/:id/toggle-publish', requireAdmin, requirePermission('events.publish'), async (req, res, next) => {
  try {
    const ev = await db.CampaignEvent.findByPk(req.params.id);
    if (!ev) { req.flash('error', 'Event not found.'); return res.redirect('/admin/events'); }
    ev.isPublished = !ev.isPublished;
    await ev.save();
    /* Newly published → announce it to every active supporter. */
    if (ev.isPublished) announceEventToUsers(ev).catch(() => {});
    req.flash('success', `Event ${ev.isPublished ? 'published' : 'unpublished'}.`);
    res.redirect('/admin/events');
  } catch (err) { next(err); }
});

app.post('/admin/events/:id/delete', requireAdmin, requirePermission('events.delete'), async (req, res, next) => {
  try {
    await db.CampaignEvent.destroy({ where: { id: req.params.id } });
    req.flash('success', 'Event deleted.');
    res.redirect('/admin/events');
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   12. NEW IN BATCH 3.5 — EMAIL SETTINGS
   ------------------------------------------------------------------------- */

app.get('/admin/email-settings', requireAdmin, requirePermission('email.view'), async (req, res, next) => {
  try {
    const templates = await db.EmailTemplate.findAll({ order: [['name', 'ASC']] });
    const smtpStatus = await verifySmtpConnection();
    res.render('admin/email-settings', {
      title: `Email Settings — ${APP_NAME}`, layout: false, templates, smtpStatus, activeModule: 'email',
    });
  } catch (err) { next(err); }
});

app.post('/admin/email-settings/templates/:id', requireAdmin, requirePermission('email.edit'), async (req, res, next) => {
  try {
    const tpl = await db.EmailTemplate.findByPk(req.params.id);
    if (!tpl) { req.flash('error', 'Template not found.'); return res.redirect('/admin/email-settings'); }
    tpl.subject = sanitizePlainText(req.body.subject, 300) || tpl.subject;
    tpl.htmlBody = sanitizeHtmlBasic(req.body.htmlBody) || tpl.htmlBody;
    tpl.plainBody = sanitizePlainText(req.body.plainBody, 10000);
    tpl.isActive = String(req.body.isActive) === 'true' || req.body.isActive === true;
    await tpl.save();
    req.flash('success', 'Email template updated.');
    res.redirect('/admin/email-settings');
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   13. NEW IN BATCH 3.5 — SOCIAL CONFIG
   ------------------------------------------------------------------------- */

app.get('/admin/social-config', requireAdmin, requirePermission('social.view'), async (req, res, next) => {
  try {
    const settings = await db.SiteSetting.findAll({ where: { group: 'social' }, order: [['key', 'ASC']] });
    res.render('admin/social-config', { title: `Social Media Configuration — ${APP_NAME}`, layout: false, settings, activeModule: 'social' });
  } catch (err) { next(err); }
});

app.post('/admin/social-config', requireAdmin, requirePermission('social.edit'), async (req, res, next) => {
  try {
    const updates = req.body.settings || {};
    for (const [key, value] of Object.entries(updates)) {
      const setting = await db.SiteSetting.findOne({ where: { key, group: 'social' } });
      if (setting) { setting.value = sanitizePlainText(String(value), 1000); await setting.save(); }
    }
    req.flash('success', 'Social configuration saved.');
    res.redirect('/admin/social-config');
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   14. NEW IN BATCH 3.5 — SECURITY SETTINGS
   ------------------------------------------------------------------------- */

app.get('/admin/security-settings', requireAdmin, requirePermission('security.view'), async (req, res, next) => {
  try {
    const settings = await db.SiteSetting.findAll({ where: { group: 'security' }, order: [['key', 'ASC']] });
    res.render('admin/security-settings', { title: `Security Settings — ${APP_NAME}`, layout: false, settings, activeModule: 'security' });
  } catch (err) { next(err); }
});

app.post('/admin/security-settings', requireAdmin, requirePermission('security.edit'), async (req, res, next) => {
  try {
    const updates = req.body.settings || {};
    for (const [key, value] of Object.entries(updates)) {
      const setting = await db.SiteSetting.findOne({ where: { key, group: 'security' } });
      if (setting) { setting.value = sanitizePlainText(String(value), 1000); await setting.save(); }
    }
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'security.update', module: 'security', ipHash: hashIp(req.ip) });
    req.flash('success', 'Security settings saved.');
    res.redirect('/admin/security-settings');
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   15. NEW IN BATCH 3.5 — REPORTS
   ------------------------------------------------------------------------- */

app.get('/admin/reports', requireAdmin, requirePermission('reports.view'), async (req, res, next) => {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [totalUsers, verifiedUsers, totalMessages, repliedMessages, totalAi, totalMedia, totalNews, totalEvents] = await Promise.all([
      db.User.count(),
      db.User.count({ where: { isEmailVerified: true } }),
      db.ContactMessage.count(),
      db.ContactMessage.count({ where: { repliedAt: { [Op.ne]: null } } }),
      db.AiConversation.count(),
      db.MediaItem.count({ where: { isPublished: true } }),
      db.NewsPost.count({ where: { isPublished: true } }),
      db.CampaignEvent.count({ where: { isPublished: true } }),
    ]);

    /* Daily series for the last 30 days */
    const messagesByDay = await db.ContactMessage.findAll({
      attributes: [[sequelize.fn('DATE', sequelize.col('created_at')), 'day'], [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
      where: { createdAt: { [Op.gte]: thirtyDaysAgo } },
      group: [sequelize.fn('DATE', sequelize.col('created_at'))],
      order: [[sequelize.literal('day'), 'ASC']],
      raw: true,
    });
    const aiByDay = await db.AiConversation.findAll({
      attributes: [[sequelize.fn('DATE', sequelize.col('created_at')), 'day'], [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
      where: { createdAt: { [Op.gte]: thirtyDaysAgo } },
      group: [sequelize.fn('DATE', sequelize.col('created_at'))],
      order: [[sequelize.literal('day'), 'ASC']],
      raw: true,
    });

    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      days.push(d.toISOString().slice(0, 10));
    }
    const msgMap = Object.fromEntries(messagesByDay.map(r => [String(r.day).slice(0, 10), parseInt(r.count, 10)]));
    const aiMap = Object.fromEntries(aiByDay.map(r => [String(r.day).slice(0, 10), parseInt(r.count, 10)]));

    const series = days.map(day => ({ day, messages: msgMap[day] || 0, ai: aiMap[day] || 0 }));

    res.render('admin/reports', {
      title: `Reports & Analytics — ${APP_NAME}`, layout: false,
      kpis: { totalUsers, verifiedUsers, totalMessages, repliedMessages, totalAi, totalMedia, totalNews, totalEvents },
      series,
      activeModule: 'reports',
    });
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   16. NEW IN BATCH 3.5 — ADMINISTRATOR PROFILE
   ------------------------------------------------------------------------- */

app.get('/admin/profile', requireAdmin, requirePermission('profile.view'), (req, res) => {
  res.render('admin/profile', { title: `My Profile — ${APP_NAME}`, layout: false, activeModule: 'profile' });
});

app.post('/admin/profile', requireAdmin, requirePermission('profile.edit'), avatarUpload, csrfAfterUpload, async (req, res, next) => {
  try {
    const { fullName, email, currentPassword } = req.body;
    const admin = req.admin;

    if (!fullName || !email) { req.flash('error', 'Full name and email are required.'); return res.redirect('/admin/profile'); }
    if (!validator.isEmail(email)) { req.flash('error', 'Please enter a valid email address.'); return res.redirect('/admin/profile'); }

    const emailChanged = email.toLowerCase() !== admin.email.toLowerCase();
    if (emailChanged) {
      if (!currentPassword) { req.flash('error', 'Current password is required to change your email.'); return res.redirect('/admin/profile'); }
      const match = await bcrypt.compare(currentPassword, admin.passwordHash);
      if (!match) { req.flash('error', 'Current password is incorrect.'); return res.redirect('/admin/profile'); }
      const clash = await db.Administrator.findOne({ where: { email: email.toLowerCase(), id: { [Op.ne]: admin.id } } });
      if (clash) { req.flash('error', 'That email is already in use by another administrator.'); return res.redirect('/admin/profile'); }
    }

    admin.fullName = sanitizePlainText(fullName, 160);
    admin.email = email.toLowerCase();
    let previousAvatar = null;
    if (req.file) {
      try {
        const saved = await saveCompressedAvatar(req.file);
        previousAvatar = admin.avatarPath;
        admin.avatarPath = saved.publicPath;
      } catch (err) {
        console.error('[UPLOAD] Administrator avatar could not be compressed:', err.message);
        req.flash('error', 'Your avatar could not be processed, so it was left unchanged. Please try a JPG, PNG or WebP image.');
      }
    }
    await admin.save();
    if (previousAvatar && previousAvatar !== admin.avatarPath) await deleteAvatarFile(previousAvatar);

    await db.ActivityLog.create({ actorType: 'admin', actorId: admin.id, action: 'admin.profile.update', module: 'profile', ipHash: hashIp(req.ip) });
    req.flash('success', 'Profile updated.');
    res.redirect('/admin/profile');
  } catch (err) { next(err); }
});

app.post('/admin/profile/password', requireAdmin, requirePermission('profile.edit'), async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const match = await bcrypt.compare(currentPassword, req.admin.passwordHash);
    if (!match) { req.flash('error', 'Current password is incorrect.'); return res.redirect('/admin/profile'); }
    if (!isValidPassword(newPassword) || newPassword !== confirmPassword) { req.flash('error', 'New passwords must match and be at least 8 characters.'); return res.redirect('/admin/profile'); }
    req.admin.passwordHash = await bcrypt.hash(newPassword, 12);
    await req.admin.save();
    await db.ActivityLog.create({ actorType: 'admin', actorId: req.admin.id, action: 'admin.password.change', module: 'profile', ipHash: hashIp(req.ip) });
    sendTemplatedEmail('password_changed', req.admin.email, mailVariables({ fullName: req.admin.fullName, changeTime: campaignTime() })).catch(() => {});
    req.flash('success', 'Password changed successfully.');
    res.redirect('/admin/profile');
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------------------------
   17. ERROR HANDLING
   ------------------------------------------------------------------------- */

/* Renders an error view and, if that view itself fails (template bug, missing
   local…), answers with plain text instead of an empty or crashing 500. */
function renderErrorSafely(res, statusCode, view, locals, plainFallback) {
  /* Error pages must never be indexed. */
  if (res && res.locals && res.locals.seo) {
    res.locals.seo.robots = 'noindex, nofollow';
    if (!res.locals.seo.title && locals && locals.title) res.locals.seo.title = locals.title;
  }
  return res.status(statusCode).render(view, locals, (renderErr, html) => {
    if (renderErr) {
      console.error('[ERROR] The error page itself failed to render:', renderErr.message);
      return res.status(statusCode).type('text/plain').send(plainFallback);
    }
    return res.status(statusCode).send(html);
  });
}

app.use((req, res) => {
  renderErrorSafely(
    res, 404, 'errors/404',
    { title: `Page Not Found — ${APP_NAME}`, message: 'Page not found' },
    '404 — Page not found.'
  );
});

app.use((err, req, res, next) => {
  console.error('[ERROR] Unhandled request error', {
    message: err.message,
    code: err.code,
    status: err.status || err.statusCode,
    method: req.method,
    url: req.originalUrl,
    ip: req.ip,
    adminId: req.session ? req.session.adminId : null,
    userId: req.session ? req.session.userId : null,
  }, err.stack || '');

  if (res.headersSent) return next(err);

  if (err.code === 'EBADCSRFTOKEN') {
    return renderErrorSafely(
      res, 403, 'errors/500',
      { title: 'Invalid request', code: '403', message: 'Your form session expired. Please go back, reload the page and try again.', error: NODE_ENV === 'development' ? err : null },
      '403 — The form security token expired. Reload the page and try again.'
    );
  }
  if (err instanceof multer.MulterError) {
    return renderErrorSafely(
      res, 400, 'errors/500',
      { title: 'Upload error', code: '400', message: err.message, error: NODE_ENV === 'development' ? err : null },
      `400 — Upload error: ${err.message}`
    );
  }
  return renderErrorSafely(
    res, 500, 'errors/500',
    { title: 'Server Error', code: '500', message: 'An unexpected error occurred. Please try again later.', error: NODE_ENV === 'development' ? err : null },
    '500 — An unexpected error occurred. Please try again later.'
  );
});

/* ---------------------------------------------------------------------------
   18. STARTUP
   ------------------------------------------------------------------------- */

async function start() {
  console.log('[STARTUP] Booting application', {
    app: APP_NAME,
    revision: APP_REVISION,
    node: process.version,
    pid: process.pid,
    platform: `${process.platform} ${process.arch}`,
    cwd: process.cwd(),
    nodeEnv: NODE_ENV,
    host: PORT_IS_SOCKET_PATH ? '(socket path injected by the host proxy)' : HOST,
    port: PORT,
    portIsSocketPath: PORT_IS_SOCKET_PATH,
    appUrl: APP_URL,
    database: `${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306}/${process.env.DB_NAME || '(unset)'}`,
    logFile: STDERR_LOG_FILE,
  });

  try {
    /* Turnstile sanity check: a site key without a secret (or vice-versa) is a
       very common misconfiguration that silently rejects every form. */
    const turnstileSite = (process.env.TURNSTILE_SITE_KEY || '').trim();
    const turnstileSecret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
    if (turnstileSite && !turnstileSecret) {
      console.warn('[WARN] TURNSTILE_SITE_KEY is set but TURNSTILE_SECRET_KEY is empty — the widget renders but server-side verification is skipped.');
    } else if (!turnstileSite && turnstileSecret) {
      console.error('[ERROR] TURNSTILE_SECRET_KEY is set but TURNSTILE_SITE_KEY is empty — no widget is rendered, so contact/login/register will always fail verification. Set the site key, or clear both to disable Turnstile.');
    } else if (!turnstileSite && !turnstileSecret) {
      console.warn('[WARN] Turnstile is not configured — spam protection is effectively disabled.');
    }
    if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY) console.warn('[WARN] No AI provider API keys configured. Yes Fada will be unavailable.');
    warnAboutSmtpCredentials();

    /* AI provider status is logged even when the database cannot be reached. */
    probeAiProviders().catch(() => {});

    await initializeDatabase();
    sessionStore.sync().then(() => console.log('[SESSION] Session store synchronised.')).catch((err) => console.error('[SESSION] Store sync error:', err.message));

    /* Numeric PORT  -> bind host:port (VPS / PM2 / plain node).
       Socket PORT   -> listen on the socket the proxy handed us (Passenger,
                        LiteSpeed "Setup Node.js App"); HOST must be omitted. */
    const endpoint = typeof PORT === 'number' ? `${HOST}:${PORT}` : `socket ${PORT}`;
    const onListening = () => {
      const address = server.address();
      let bound = endpoint;
      if (address && typeof address === 'object') bound = `${address.address}:${address.port}`;
      else if (typeof address === 'string') bound = address;
      console.log(`[SERVER] ${APP_NAME}`);
      console.log(`[SERVER] Listening on ${bound} (${NODE_ENV})`);
      console.log(`[SERVER] ${APP_URL}`);
      console.log(`[SERVER] Health check: ${APP_URL.replace(/\/$/, '')}/healthz`);
      console.log(`[SERVER] Errors and lifecycle events are appended to ${STDERR_LOG_FILE}`);
    };
    const server = typeof PORT === 'number'
      ? app.listen(PORT, HOST, onListening)
      : app.listen(PORT, onListening);

    /* A listen failure (busy port, privileged port, bad bind address) used to
       crash with an unhandled 'error' event — now it is logged and explained. */
    server.on('error', (err) => {
      console.error(`[FATAL] HTTP server could not listen on ${endpoint}:`, err);
      if (err.code === 'EADDRINUSE') console.error('[FATAL] Port already in use — stop the other process or set PORT to a free port.');
      if (err.code === 'EACCES') console.error('[FATAL] Permission denied on that port/socket — use a port >= 1024 and reverse-proxy to it, or fix the socket path permissions.');
      if (err.code === 'EADDRNOTAVAIL') console.error(`[FATAL] ${HOST} is not an address of this machine — check the HOST variable.`);
      process.exit(1);
    });

    server.on('clientError', (err, socket) => {
      if (socket && socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      console.error('[ERROR] Client connection error:', err.message);
    });
  } catch (err) {
    console.error('[FATAL] Startup failed — the site will not respond until this is fixed:', err);
    if (err instanceof Sequelize.ConnectionError || (err && err.parent)) {
      console.error('[FATAL] Database connection failed. Check DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD, confirm MySQL is running, and allow remote connections if the DB is on another host.');
    }
    process.exit(1);
  }
}

start();