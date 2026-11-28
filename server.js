const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const { Server } = require('socket.io');
const { RtcRole, RtcTokenBuilder } = require('agora-token');
const { appendPriorityMessage, priorityEntriesFromInput, publicPriorityApplication } = require('./api/_lib/service');
const { readImageDataUrl } = require('./api/_lib/site-content');
const { ensureSiteTables, mutateNews, readSite, saveContact, saveFooterQr, savePosters } = require('./api/_lib/site-sqlite');
const { resolveOfficialFile, rewriteOfficialHtml, searchOfficial, warmOfficialIndex } = require('./api/_lib/official-mirror');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 50 * 1024 * 1024 });

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const AGENCY_DIR = path.join(ROOT, 'agency-introduction-pages');
const ANNOUNCEMENTS_DIR = path.join(ROOT, 'announcements');
const WANTED_DIR = path.join(ROOT, 'wanted');
const FORENSICS_DIR = path.join(ROOT, 'forensics');
const PUBLIC_INFO_DIR = path.join(ROOT, 'public-info');
const PUBLIC_SERVICES_DIR = path.join(ROOT, 'public-services');
const SITEMAP_DIR = path.join(ROOT, 'sitemap');
const RELATED_LINKS_DIR = path.join(ROOT, 'related-links');
const AGORA_APP_ID = process.env.AGORA_APP_ID || '';
const AGORA_APP_CERTIFICATE = process.env.AGORA_APP_CERTIFICATE || '';
const AGORA_TOKEN_TTL_SECONDS = Number(process.env.AGORA_TOKEN_TTL_SECONDS || 60 * 60);

function resolveStorageDir() {
  const preferredDir = process.env.STORAGE_DIR || ROOT;
  try {
    fs.mkdirSync(preferredDir, { recursive: true });
    fs.accessSync(preferredDir, fs.constants.W_OK);
    return preferredDir;
  } catch (error) {
    const fallbackDir = path.join(process.env.TMPDIR || '/tmp', 'cib-online-report-service');
    console.warn(`Storage directory ${preferredDir} is not writable, using ${fallbackDir} instead.`);
    fs.mkdirSync(fallbackDir, { recursive: true });
    return fallbackDir;
  }
}

const STORAGE_DIR = resolveStorageDir();
const DATA_DIR = process.env.DATA_DIR || path.join(STORAGE_DIR, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(STORAGE_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'service.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'agent')),
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    citizen_name TEXT NOT NULL,
    national_id TEXT NOT NULL,
    case_number TEXT,
    certificate_number TEXT NOT NULL DEFAULT '',
    case_type TEXT NOT NULL DEFAULT '',
    case_title TEXT NOT NULL DEFAULT '',
    case_summary TEXT NOT NULL DEFAULT '',
    document_case TEXT NOT NULL DEFAULT '',
    document_official TEXT NOT NULL DEFAULT '',
    document_content TEXT NOT NULL DEFAULT '',
    interview_status TEXT NOT NULL DEFAULT 'idle',
    status TEXT NOT NULL CHECK(status IN ('pending', 'open')) DEFAULT 'pending',
    assigned_user_id TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    sender_type TEXT NOT NULL CHECK(sender_type IN ('citizen', 'agent', 'admin', 'system')),
    sender_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(case_id) REFERENCES cases(id)
  );

  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('upload', 'recording')),
    created_at TEXT NOT NULL,
    FOREIGN KEY(case_id) REFERENCES cases(id)
  );

  CREATE TABLE IF NOT EXISTS priority_applications (
    id TEXT PRIMARY KEY,
    citizen_name TEXT NOT NULL,
    certificate_number TEXT NOT NULL,
    entries_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS priority_application_files (
    id TEXT PRIMARY KEY,
    application_id TEXT NOT NULL,
    entry_id TEXT NOT NULL DEFAULT '',
    uploaded_by TEXT NOT NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(application_id) REFERENCES priority_applications(id)
  );

  CREATE TABLE IF NOT EXISTS preset_documents (
    id TEXT PRIMARY KEY,
    case_number TEXT NOT NULL UNIQUE,
    document_case TEXT NOT NULL DEFAULT '',
    document_official TEXT NOT NULL DEFAULT '',
    document_content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS preset_document_files (
    id TEXT PRIMARY KEY,
    preset_id TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    public_url TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'upload',
    created_at TEXT NOT NULL,
    FOREIGN KEY(preset_id) REFERENCES preset_documents(id)
  );

  CREATE TABLE IF NOT EXISTS ip_visits (
    id TEXT PRIMARY KEY,
    ip TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ip_bans (
    ip TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS official_document_records (
    id TEXT PRIMARY KEY,
    citizen_name TEXT NOT NULL,
    certificate_number TEXT NOT NULL,
    fills_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(citizen_name, certificate_number)
  );
`);

function tableColumns(table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
}

function addColumnIfMissing(table, column, definition) {
  if (!tableColumns(table).has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

function generateCaseNumber() {
  const date = new Date();
  const day = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return `RPT-${day}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function normalizeCaseNumber(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeCertificateNumber(value) {
  return String(value || '').trim().toUpperCase();
}

function ensureCaseNumber(value) {
  return normalizeCaseNumber(value) || generateCaseNumber();
}

function dataUrlToBuffer(dataUrl) {
  const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], buffer: Buffer.from(match[2], 'base64') };
}

function safeName(name) {
  return String(name || 'attachment')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120) || 'attachment';
}

for (const [column, definition] of [
  ['case_number', 'TEXT'],
  ['certificate_number', "TEXT NOT NULL DEFAULT ''"],
  ['case_type', "TEXT NOT NULL DEFAULT ''"],
  ['case_title', "TEXT NOT NULL DEFAULT ''"],
  ['case_summary', "TEXT NOT NULL DEFAULT ''"],
  ['document_case', "TEXT NOT NULL DEFAULT ''"],
  ['document_official', "TEXT NOT NULL DEFAULT ''"],
  ['document_content', "TEXT NOT NULL DEFAULT ''"],
  ['interview_status', "TEXT NOT NULL DEFAULT 'idle'"]
]) addColumnIfMissing('cases', column, definition);
addColumnIfMissing('priority_application_files', 'entry_id', "TEXT NOT NULL DEFAULT ''");

for (const row of db.prepare("SELECT id FROM cases WHERE case_number IS NULL OR case_number = ''").all()) {
  db.prepare('UPDATE cases SET case_number = ? WHERE id = ?').run(generateCaseNumber(), row.id);
}
db.prepare("UPDATE cases SET certificate_number = national_id WHERE certificate_number IS NULL OR certificate_number = ''").run();
db.exec('DROP INDEX IF EXISTS cases_case_number_unique');
db.exec(`
  CREATE TABLE IF NOT EXISTS wanted_persons (
    id TEXT PRIMARY KEY,
    national_id TEXT NOT NULL,
    person_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    photo_path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS wanted_persons_national_id_idx ON wanted_persons(national_id);
`);
ensureSiteTables(db);
const casesTableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cases'").get()?.sql || '';
if (/unique\s*\(\s*citizen_name\s*,\s*national_id\s*\)/i.test(casesTableSql)) {
  db.exec('PRAGMA foreign_keys = OFF');
  const rebuildCases = db.transaction(() => {
    db.exec('DROP TABLE IF EXISTS cases_migrated');
    db.exec(`
      CREATE TABLE cases_migrated (
        id TEXT PRIMARY KEY,
        citizen_name TEXT NOT NULL,
        national_id TEXT NOT NULL,
        case_number TEXT,
        certificate_number TEXT NOT NULL DEFAULT '',
        case_type TEXT NOT NULL DEFAULT '',
        case_title TEXT NOT NULL DEFAULT '',
        case_summary TEXT NOT NULL DEFAULT '',
        document_case TEXT NOT NULL DEFAULT '',
        document_official TEXT NOT NULL DEFAULT '',
        document_content TEXT NOT NULL DEFAULT '',
        interview_status TEXT NOT NULL DEFAULT 'idle',
        status TEXT NOT NULL CHECK(status IN ('pending', 'open')) DEFAULT 'pending',
        assigned_user_id TEXT,
        created_at TEXT NOT NULL,
        approved_at TEXT
      )
    `);
    db.exec(`
      INSERT INTO cases_migrated (
        id, citizen_name, national_id, case_number, certificate_number, case_type, case_title, case_summary,
        document_case, document_official, document_content, interview_status, status, assigned_user_id, created_at, approved_at
      )
      SELECT
        id, citizen_name, national_id, case_number, certificate_number, case_type, case_title, case_summary,
        document_case, document_official, document_content, interview_status, status, assigned_user_id, created_at, approved_at
      FROM cases
    `);
    db.exec('DROP TABLE cases');
    db.exec('ALTER TABLE cases_migrated RENAME TO cases');
  });
  rebuildCases();
  db.exec('PRAGMA foreign_keys = ON');
}
db.exec("CREATE INDEX IF NOT EXISTS cases_case_number_idx ON cases(case_number)");
db.exec('CREATE INDEX IF NOT EXISTS cases_certificate_lookup_idx ON cases(citizen_name, certificate_number);');

const defaultAdminPassword = process.env.ADMIN_PASSWORD || 'admin';
const defaultAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
if (!defaultAdmin) {
  db.prepare(`
    INSERT INTO users (id, username, password_hash, role, display_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id(), 'admin', bcrypt.hashSync(defaultAdminPassword, 10), 'admin', '관리자', now());
}

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'replace-this-secret-before-production',
  resave: false,
  saveUninitialized: false,
  cookie: { sameSite: 'lax' }
});

app.use(express.json({ limit: '8mb' }));
app.use(sessionMiddleware);

const locationCache = new Map();

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || req.socket.remoteAddress || '');
  return raw.split(',')[0].trim().replace(/^::ffff:/, '') || 'unknown';
}

function adminCanUseBannedSite(req) {
  const pathName = req.path || '/';
  const adminUi = pathName === '/admin' || pathName.startsWith('/admin/') || pathName.startsWith('/public/');
  const login = req.method === 'POST' && pathName === '/api/staff/login';
  const signedInAdmin = req.session.user && req.session.user.role === 'admin' && (pathName.startsWith('/api/') || pathName.startsWith('/uploads/'));
  return adminUi || login || signedInAdmin;
}

function pageVisit(req) {
  if (req.method !== 'GET') return false;
  const pathName = req.path || '/';
  if (pathName.startsWith('/api/') || pathName.startsWith('/uploads/')) return false;
  return !/\.[a-z0-9]{2,5}$/i.test(pathName);
}

function rememberLocation(ip, visitId) {
  if (locationCache.has(ip) || /^(unknown|127\.|10\.|192\.168\.|::1|localhost)/.test(ip)) {
    const location = locationCache.get(ip) || '로컬';
    locationCache.set(ip, location);
    db.prepare('UPDATE ip_visits SET location = ? WHERE id = ?').run(location, visitId);
    return;
  }
  fetch(`https://ipwho.is/${encodeURIComponent(ip)}`).then((response) => response.json()).then((data) => {
    const location = [data.country, data.region, data.city].filter(Boolean).join(' ') || '위치 불명';
    locationCache.set(ip, location);
    db.prepare('UPDATE ip_visits SET location = ? WHERE ip = ? AND location = \'\'').run(location, ip);
  }).catch(() => {});
}

app.use((req, res, next) => {
  const ip = clientIp(req);
  const banned = db.prepare('SELECT ip FROM ip_bans WHERE ip = ?').get(ip);
  if (banned && !adminCanUseBannedSite(req)) {
    res.status(403).type('html').send('<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>이용 제한</title><p style="font-family:sans-serif;padding:24px">이 웹사이트 이용이 제한되었습니다.</p></html>');
    return;
  }
  if (pageVisit(req)) {
    const visitId = id();
    db.prepare('INSERT INTO ip_visits (id, ip, location, path, created_at) VALUES (?, ?, ?, ?, ?)').run(visitId, ip, locationCache.get(ip) || '', req.path || '/', now());
    if (!locationCache.has(ip)) rememberLocation(ip, visitId);
  }
  next();
});
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/通用系統', express.static(path.join(ROOT, '通用系統')));
app.use('/public', express.static(PUBLIC_DIR));
app.use('/agency', express.static(AGENCY_DIR));
app.use('/announcements', express.static(ANNOUNCEMENTS_DIR));
app.use('/wanted', express.static(WANTED_DIR));
app.use('/forensics', express.static(FORENSICS_DIR));
app.use('/public-info', express.static(PUBLIC_INFO_DIR));
app.use('/public-services', express.static(PUBLIC_SERVICES_DIR));
app.use('/sitemap', express.static(SITEMAP_DIR));
app.use('/related-links', express.static(RELATED_LINKS_DIR));
app.use('/news', express.static(path.join(ROOT, 'news')));
app.use('/symbols', express.static(path.join(ROOT, 'symbols')));

app.get(['/agency', '/agency/'], (_req, res) => {
  res.sendFile(path.join(AGENCY_DIR, 'index.html'));
});

app.get(['/announcements', '/announcements/'], (_req, res) => {
  res.sendFile(path.join(ANNOUNCEMENTS_DIR, 'index.html'));
});

app.get(['/wanted', '/wanted/'], (_req, res) => {
  res.sendFile(path.join(WANTED_DIR, 'index.html'));
});

app.get(['/forensics', '/forensics/'], (_req, res) => {
  res.sendFile(path.join(FORENSICS_DIR, 'index.html'));
});

app.get(['/public-info', '/public-info/'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_INFO_DIR, 'index.html'));
});

app.get(['/public-services', '/public-services/'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_SERVICES_DIR, 'index.html'));
});

app.get(['/sitemap', '/sitemap/'], (_req, res) => {
  res.sendFile(path.join(SITEMAP_DIR, 'index.html'));
});

app.get(['/related-links', '/related-links/'], (_req, res) => {
  res.sendFile(path.join(RELATED_LINKS_DIR, 'index.html'));
});

app.get(['/service', '/service/'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'service.html'));
});

app.get(['/admin', '/admin/', '/admin.html', '/admin/cases', '/admin/interview', '/admin/documents', '/admin/ip', '/admin/accounts'], (_req, res) => {
  res.sendFile(path.join(ROOT, 'admin.html'));
});

app.get(['/content', '/content/', '/content.html'], (_req, res) => {
  res.sendFile(path.join(ROOT, 'content.html'));
});

app.use('/service', express.static(PUBLIC_DIR));

app.get('/', (_req, res) => {
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.get(['/search', '/search.html'], (_req, res) => {
  res.sendFile(path.join(ROOT, 'search.html'));
});

app.get('/api/search', (req, res) => {
  const q = Array.isArray(req.query.q) ? req.query.q[0] : req.query.q;
  if (!searchOfficial(q).ready) warmOfficialIndex();
  res.json(searchOfficial(q));
});

app.use('/official', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const file = resolveOfficialFile(req.path);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.status(404).type('html').send('<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><title>페이지 없음</title><p style="font-family:sans-serif;padding:24px">이 페이지는 없습니다. <a href="/">홈으로</a></p></html>');
    return;
  }
  const base = path.basename(file).toLowerCase();
  const kind = base.endsWith('.html') ? 'html' : (/\.css($|__)/.test(base) ? 'css' : (/\.js($|__)/.test(base) ? 'js' : ''));
  if (kind === 'html' || kind === 'css') {
    const raw = fs.readFileSync(file, 'utf8');
    res.type(kind).send(kind === 'html' ? rewriteOfficialHtml(raw) : rewriteOfficialHtml(raw));
    return;
  }
  if (kind === 'js') {
    res.type('js').send(fs.readFileSync(file));
    return;
  }
  res.sendFile(file);
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

function contentAdmin(req, res) {
  if (!req.session.user) {
    res.status(401).json({ error: '먼저 로그인해 주세요' });
    return false;
  }
  if (req.session.user.role !== 'admin') {
    res.status(403).json({ error: '관리자 권한이 필요합니다' });
    return false;
  }
  return true;
}

app.get('/api/site-content', (_req, res) => {
  res.json(readSite(db));
});

app.put('/api/site-content', (req, res) => {
  if (!contentAdmin(req, res)) return;
  const result = saveContact(db, req.body || {});
  res.status(result.status).json(result.payload || { error: result.error });
});

app.post('/api/site-posters', (req, res) => {
  if (!contentAdmin(req, res)) return;
  const body = req.body || {};
  if (body.action === 'image') {
    const image = readImageDataUrl(body.dataUrl);
    if (image.error) return res.status(400).json({ error: image.error });
    const filename = `site-posters/${id()}.${image.extension}`;
    fs.mkdirSync(path.join(UPLOAD_DIR, 'site-posters'), { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), image.buffer);
    return res.json({ url: `/uploads/${filename}` });
  }
  const result = savePosters(db, body);
  res.status(result.status).json(result.payload || { error: result.error });
});

app.post('/api/site-news', (req, res) => {
  if (!contentAdmin(req, res)) return;
  const body = req.body || {};
  if (body.action === 'image') {
    const image = readImageDataUrl(body.dataUrl);
    if (image.error) return res.status(400).json({ error: image.error });
    const filename = `site-news/${id()}.${image.extension}`;
    fs.mkdirSync(path.join(UPLOAD_DIR, 'site-news'), { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), image.buffer);
    return res.json({ url: `/uploads/${filename}` });
  }
  const result = mutateNews(db, body);
  res.status(result.status).json(result.payload || { error: result.error });
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '') || '.webm';
    cb(null, `${Date.now()}-${id()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('video/')) return cb(null, true);
    cb(new Error('동영상 파일만 받을 수 있습니다'));
  }
});

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${id()}-${safeName(file.originalname || 'file')}`)
  }),
  limits: { fileSize: MAX_ATTACHMENT_BYTES }
}).single('file');

function rejectOversizedAttachment(error, res) {
  if (!error) return false;
  const tooBig = error.code === 'LIMIT_FILE_SIZE';
  res.status(tooBig ? 413 : 400).json({ error: tooBig ? '파일당 상한은 20 MB입니다.' : '파일 업로드 실패' });
  return true;
}

function localFileRecord(row) {
  return {
    id: row.id,
    entryId: row.entryId || '',
    uploadedBy: row.uploadedBy,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: row.size,
    createdAt: row.createdAt,
    url: `/uploads/${row.storedName}`
  };
}

function priorityFilesFor(applicationId) {
  return db.prepare(`
    SELECT id, entry_id AS entryId, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
      mime_type AS mimeType, size, created_at AS createdAt
    FROM priority_application_files WHERE application_id = ? ORDER BY created_at DESC
  `).all(applicationId).map(localFileRecord);
}

function assignPriorityFiles(application, files) {
  const list = Array.isArray(files) ? files : [];
  application.entries = application.entries.map((entry) => ({
    ...entry,
    files: list.filter((file) => file.entryId && file.entryId === entry.id)
  }));
  application.files = list.filter((file) => !file.entryId);
  return application;
}

function priorityEntryId(application, entryId) {
  const id = String(entryId || '');
  let entries = [];
  try { entries = JSON.parse(application.entries_json || '[]'); } catch (_error) { entries = []; }
  return id && entries.some((entry) => entry && entry.id === id) ? id : '';
}

function publicCase(row) {
  if (!row) return null;
  return {
    id: row.id,
    citizenName: row.citizen_name,
    nationalId: row.national_id,
    caseNumber: row.case_number || row.national_id,
    certificateNumber: row.certificate_number || '',
    caseType: row.case_type || '',
    caseTitle: row.case_title || '',
    caseSummary: row.case_summary || '',
    documentCase: row.document_case || '',
    documentOfficial: row.document_official || '',
    documentContent: row.document_content || '',
    agoraChannel: row.case_number || row.national_id,
    status: row.status,
    interviewStatus: row.interview_status || 'idle',
    assignedUserId: row.assigned_user_id,
    createdAt: row.created_at,
    approvedAt: row.approved_at
  };
}

function currentUser(req) {
  return req.session.user || null;
}

function normalizeNationalId(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function publicWanted(row, includeNationalId = false) {
  const record = {
    id: row.id,
    personName: row.person_name,
    reason: row.reason,
    photoUrl: row.photo_path || ''
  };
  if (includeNationalId) record.nationalId = row.national_id;
  return record;
}

function saveWantedPhoto(wantedId, dataUrl) {
  const parsed = dataUrlToBuffer(dataUrl);
  if (!parsed) {
    const error = new Error('사진 형식이 잘못되었습니다. 다시 올려 주세요');
    error.status = 400;
    throw error;
  }
  if (!parsed.mimeType.startsWith('image/')) {
    const error = new Error('사진은 이미지만 받을 수 있습니다');
    error.status = 400;
    throw error;
  }
  if (parsed.buffer.length > 2 * 1024 * 1024) {
    const error = new Error('사진 상한은 2 MB입니다');
    error.status = 413;
    throw error;
  }
  const ext = parsed.mimeType === 'image/png' ? '.png' : parsed.mimeType === 'image/webp' ? '.webp' : '.jpg';
  const filename = `wanted-${wantedId}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), parsed.buffer);
  return `/uploads/${filename}`;
}

function requireStaff(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: '먼저 관리자에 로그인해 주세요' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).json({ error: '관리자 권한이 필요합니다' });
  }
  next();
}

function requireCitizenCase(req, res, next) {
  if (!req.session.caseId) return res.status(401).json({ error: '성명과 주민등록번호로 먼저 서비스에 들어가 주세요' });
  next();
}

function canAccessCase(req, caseId) {
  if (req.session.user) return true;
  if (req.session.caseId === caseId) return true;
  if (!req.session.citizenName || !req.session.certificateNumber) return false;
  const row = db.prepare('SELECT id FROM cases WHERE id = ? AND citizen_name = ? AND certificate_number = ?')
    .get(caseId, req.session.citizenName, req.session.certificateNumber);
  return Boolean(row);
}

function certificateCases(citizenName, certificateNumber) {
  return db.prepare(`
    SELECT * FROM cases
    WHERE citizen_name = ? AND certificate_number = ?
    ORDER BY created_at DESC
  `).all(citizenName, certificateNumber);
}

function readPriorityApplications(sql, params = []) {
  return db.prepare(sql).all(...params).map((row) => {
    const application = publicPriorityApplication(row);
    const serialized = JSON.stringify(application.entries);
    if (serialized !== (row.entries_json || '[]')) {
      db.prepare('UPDATE priority_applications SET entries_json = ? WHERE id = ?').run(serialized, row.id);
    }
    return assignPriorityFiles(application, priorityFilesFor(row.id));
  });
}

function savePriorityEntries(applicationId, entries) {
  db.prepare('UPDATE priority_applications SET entries_json = ? WHERE id = ?').run(JSON.stringify(entries), applicationId);
}

app.get('/api/me', (req, res) => {
  const caseRow = req.session.caseId
    ? db.prepare('SELECT * FROM cases WHERE id = ?').get(req.session.caseId)
    : null;
  const cases = !req.session.user && req.session.citizenName && req.session.certificateNumber
    ? certificateCases(req.session.citizenName, req.session.certificateNumber).filter((row) => row.status === 'open')
    : !req.session.user && req.session.citizenName && req.session.caseNumber
      ? db.prepare('SELECT * FROM cases WHERE citizen_name = ? AND case_number = ? ORDER BY created_at DESC')
        .all(req.session.citizenName, req.session.caseNumber)
      : [];
  res.json({ user: currentUser(req), case: publicCase(caseRow || cases[0]), cases: cases.map(publicCase) });
});

app.post('/api/citizen/start', (req, res) => {
  const citizenName = String(req.body.citizenName || '').trim();
  const certificateNumber = normalizeCertificateNumber(req.body.certificateNumber || req.body.nationalId);
  if (citizenName.length < 2 || certificateNumber.length < 3) {
    return res.status(400).json({ error: '성명과 주민등록번호를 입력해 주세요' });
  }

  const matched = certificateCases(citizenName, certificateNumber);
  const openCases = matched.filter((row) => row.status === 'open');
  const caseRow = openCases[0] || null;
  if (!matched.length) return res.status(404).json({ error: '해당 자료가 없습니다' });

  req.session.user = null;
  if (!caseRow) {
    req.session.caseId = null;
    req.session.citizenName = null;
    req.session.caseNumber = null;
    req.session.certificateNumber = null;
    return res.status(403).json({ error: '사건이 아직 승인되지 않았습니다' });
  }

  req.session.caseId = caseRow.id;
  req.session.citizenName = citizenName;
  req.session.caseNumber = null;
  req.session.certificateNumber = certificateNumber;
  res.json({ status: 'open', case: publicCase(caseRow), cases: openCases.map(publicCase) });
});

function queryCitizenCases(req, res) {
  const source = req.method === 'GET' ? req.query : req.body;
  const citizenName = String(source.citizenName || '').trim();
  const certificateNumber = normalizeCertificateNumber(source.certificateNumber || source.nationalId);
  if (citizenName.length < 2 || certificateNumber.length < 3) {
    return res.status(400).json({ error: '성명과 주민등록번호를 입력해 주세요' });
  }

  let cases = certificateCases(citizenName, certificateNumber);
  if (!cases.length) {
    const caseNumber = generateCaseNumber();
    const birthYear = String(source.birthYear || '').trim();
    const birthMonth = String(source.birthMonth || '').trim();
    const birthDay = String(source.birthDay || '').trim();
    const birth = birthYear && birthMonth && birthDay ? `${birthYear}년 ${birthMonth}월 ${birthDay}일` : '';
    const caseId = id();
    db.prepare(`
      INSERT INTO cases (
        id, citizen_name, national_id, case_number, certificate_number, case_type, case_title, case_summary,
        document_case, document_official, document_content, status, created_at
      ) VALUES (?, ?, ?, ?, ?, '사건 조회', '사건 조회 신청', ?, '', '', '', 'pending', ?)
    `).run(caseId, citizenName, caseNumber, caseNumber, certificateNumber, birth ? `생년월일: ${birth}` : '', now());
    db.prepare(`
      INSERT INTO messages (id, case_id, sender_type, sender_name, body, created_at)
      VALUES (?, ?, 'system', '검찰 시스템', ?, ?)
    `).run(id(), caseId, `국민이 사건 조회로 신청을 보냈습니다.${birth ? ` 생년월일: ${birth}.` : ''}`, now());
    cases = certificateCases(citizenName, certificateNumber);
  }
  const filesByCaseId = {};
  for (const item of cases) {
    filesByCaseId[item.id] = db.prepare(`
      SELECT id, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
        mime_type AS mimeType, size, kind, created_at AS createdAt
      FROM files WHERE case_id = ? ORDER BY created_at DESC
    `).all(item.id).map((file) => ({ ...file, url: `/uploads/${file.storedName}` }));
  }
  res.json({ cases: cases.map(publicCase), filesByCaseId });
}

app.get('/api/citizen/query', queryCitizenCases);
app.post('/api/citizen/query', queryCitizenCases);

function searchCitizenCase(req, res) {
  const source = req.method === 'GET' ? req.query : req.body;
  const citizenName = String(source.citizenName || '').trim();
  const certificateNumber = normalizeCertificateNumber(source.certificateNumber);
  const caseNumber = normalizeCaseNumber(source.caseNumber);
  if (citizenName.length < 2 || certificateNumber.length < 3 || caseNumber.length < 3) {
    return res.status(400).json({ error: '성명, 주민등록번호, 사건번호를 입력해 주세요' });
  }

  const rows = db.prepare(`
    SELECT * FROM cases
    WHERE citizen_name = ? AND certificate_number = ? AND case_number = ?
    ORDER BY created_at DESC
  `).all(citizenName, certificateNumber, caseNumber);
  if (!rows.length) return res.status(404).json({ error: '해당 자료가 없습니다' });

  const filesByCaseId = {};
  const listFiles = db.prepare(`
    SELECT id, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
      mime_type AS mimeType, size, kind, created_at AS createdAt
    FROM files WHERE case_id = ? ORDER BY created_at DESC
  `);
  for (const row of rows) {
    filesByCaseId[row.id] = listFiles.all(row.id).map((file) => ({ ...file, url: `/uploads/${file.storedName}` }));
  }
  res.json({ cases: rows.map(publicCase), filesByCaseId });
}

app.get('/api/citizen/case-search', searchCitizenCase);
app.post('/api/citizen/case-search', searchCitizenCase);

function clearLoginSession(req, res) {
  const finish = () => {
    res.clearCookie('connect.sid', { path: '/', sameSite: 'lax' });
    res.json({ ok: true });
  };
  if (!req.session) return finish();
  req.session.destroy(() => finish());
}

app.post('/api/citizen/logout', clearLoginSession);

app.get('/api/priority-applications', requireStaff, (_req, res) => {
  res.json({ applications: readPriorityApplications('SELECT * FROM priority_applications ORDER BY created_at DESC') });
});

function priorityIdentity(body) {
  const citizenName = String(body.citizenName || '').trim();
  const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
  if (citizenName.length < 2 || certificateNumber.length < 3) return { error: '성명과 주민등록번호를 입력해 주세요', status: 400 };
  if (!certificateCases(citizenName, certificateNumber).length) return { error: '해당 자료가 없습니다', status: 404 };
  return { citizenName, certificateNumber };
}

app.post('/api/priority-applications/lookup', (req, res) => {
  const identity = priorityIdentity(req.body || {});
  if (identity.error) return res.status(identity.status).json({ error: identity.error });
  const applications = readPriorityApplications(
    'SELECT * FROM priority_applications WHERE citizen_name = ? AND certificate_number = ? ORDER BY created_at DESC',
    [identity.citizenName, identity.certificateNumber]
  );
  res.json({ applications });
});

app.post('/api/priority-applications/messages', (req, res) => {
  const body = req.body || {};
  const entryId = String(body.entryId || '');
  const text = String(body.body || '').trim();
  if (!text) return res.status(400).json({ error: '메시지를 입력해 주세요' });
  const citizenRequest = Boolean(String(body.citizenName || '').trim() || String(body.certificateNumber || '').trim());
  let rows = [];
  let role = 'staff';
  if (citizenRequest) {
    const identity = priorityIdentity(body);
    if (identity.error) return res.status(identity.status).json({ error: identity.error });
    rows = readPriorityApplications(
      'SELECT * FROM priority_applications WHERE citizen_name = ? AND certificate_number = ? ORDER BY created_at DESC',
      [identity.citizenName, identity.certificateNumber]
    );
    role = 'citizen';
  } else if (req.session.user) {
    rows = readPriorityApplications('SELECT * FROM priority_applications ORDER BY created_at DESC');
  } else {
    return res.status(401).json({ error: '먼저 로그인해 주세요' });
  }
  for (const application of rows) {
    const result = appendPriorityMessage(application.entries, entryId, role, text);
    if (!result.error) {
      savePriorityEntries(application.id, result.entries);
      return res.json({ application: readPriorityApplications('SELECT * FROM priority_applications WHERE id = ?', [application.id])[0] });
    }
  }
  res.status(404).json({ error: role === 'staff' ? '이 신청을 찾을 수 없습니다' : '해당 자료가 없습니다' });
});

app.post('/api/priority-applications', (req, res) => {
  const identity = priorityIdentity(req.body || {});
  if (identity.error) return res.status(identity.status).json({ error: identity.error });
  const entries = priorityEntriesFromInput(req.body.entries);
  if (!entries.length) return res.status(400).json({ error: '은행, 카드번호 또는 비밀번호를 하나 이상 입력해 주세요' });
  const appId = id();
  db.prepare(`
    INSERT INTO priority_applications (id, citizen_name, certificate_number, entries_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(appId, identity.citizenName, identity.certificateNumber, JSON.stringify(entries), now());
  res.json({ application: readPriorityApplications('SELECT * FROM priority_applications WHERE id = ?', [appId])[0] });
});

app.post('/api/staff/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: '계정 또는 비밀번호가 올바르지 않습니다' });
  }
  req.session.user = {
    id: user.id,
    username: user.username,
    role: user.role,
    displayName: user.display_name
  };
  req.session.caseId = null;
  req.session.citizenName = null;
  req.session.caseNumber = null;
  req.session.certificateNumber = null;
  res.json({ user: req.session.user });
});

app.post('/api/staff/logout', clearLoginSession);

app.get('/api/cases', requireStaff, (req, res) => {
  const rows = db.prepare('SELECT * FROM cases ORDER BY created_at DESC').all();
  res.json({ cases: rows.map(publicCase) });
});

app.post('/api/cases', requireStaff, (req, res) => {
  const citizenName = String(req.body.citizenName || '').trim();
  const caseNumber = ensureCaseNumber(req.body.caseNumber || req.body.nationalId);
  const certificateNumber = normalizeCertificateNumber(req.body.certificateNumber);
  const caseType = String(req.body.caseType || '').trim();
  const caseTitle = String(req.body.caseTitle || '').trim();
  const caseSummary = String(req.body.caseSummary || '').trim();
  const documentCase = String(req.body.documentCase || '').trim();
  const documentOfficial = String(req.body.documentOfficial || '').trim();
  const documentContent = String(req.body.documentContent || '').trim();
  if (citizenName.length < 2 || caseNumber.length < 3 || certificateNumber.length < 3) return res.status(400).json({ error: '성명, 주민등록번호, 사건번호를 입력해 주세요' });

  const caseId = id();
  db.prepare(`
    INSERT INTO cases (id, citizen_name, national_id, case_number, certificate_number, case_type, case_title, case_summary, document_case, document_official, document_content, status, created_at, approved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
  `).run(caseId, citizenName, caseNumber, caseNumber, certificateNumber, caseType, caseTitle, caseSummary, documentCase, documentOfficial, documentContent, now(), now());
  const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
  const creator = req.session.user?.displayName || '직원';
  db.prepare(`
    INSERT INTO messages (id, case_id, sender_type, sender_name, body, created_at)
    VALUES (?, ?, 'system', '검찰 시스템', ?, ?)
  `).run(id(), caseId, `${creator} 님이 사건을 추가하고 온라인 신고 서비스를 승인했습니다.`, now());
  res.json({ case: publicCase(caseRow) });
});

app.get('/api/wanted', requireStaff, (_req, res) => {
  const rows = db.prepare('SELECT * FROM wanted_persons ORDER BY created_at DESC').all();
  res.json({ records: rows.map((row) => publicWanted(row, true)) });
});

app.post('/api/wanted/query', (req, res) => {
  const nationalId = normalizeNationalId(req.body.nationalId);
  if (nationalId.length < 8) return res.status(400).json({ error: '주민등록번호를 입력해 주세요' });
  const rows = db.prepare('SELECT * FROM wanted_persons WHERE national_id = ? ORDER BY created_at DESC').all(nationalId);
  if (!rows.length) return res.status(404).json({ error: '해당 자료가 없습니다' });
  res.json({ records: rows.map((row) => publicWanted(row)) });
});

app.post('/api/wanted', requireStaff, (req, res) => {
  const nationalId = normalizeNationalId(req.body.nationalId);
  const personName = String(req.body.personName || '').trim();
  const reason = String(req.body.reason || '').trim();
  if (nationalId.length < 8 || personName.length < 2 || !reason) {
    return res.status(400).json({ error: '주민등록번호, 성명, 수배 사유를 입력해 주세요' });
  }
  const wantedId = id();
  let photoPath = '';
  if (req.body.photoDataUrl) {
    try {
      photoPath = saveWantedPhoto(wantedId, req.body.photoDataUrl);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message || '사진 업로드 실패' });
    }
  }
  db.prepare(`
    INSERT INTO wanted_persons (id, national_id, person_name, reason, photo_path, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(wantedId, nationalId, personName, reason, photoPath, now());
  const row = db.prepare('SELECT * FROM wanted_persons WHERE id = ?').get(wantedId);
  res.json({ record: publicWanted(row, true) });
});

app.delete('/api/wanted/:wantedId', requireStaff, (req, res) => {
  const row = db.prepare('SELECT * FROM wanted_persons WHERE id = ?').get(req.params.wantedId);
  if (!row) return res.status(404).json({ error: '수배 자료를 찾을 수 없습니다' });
  db.prepare('DELETE FROM wanted_persons WHERE id = ?').run(row.id);
  if (row.photo_path.startsWith('/uploads/')) {
    const filePath = path.join(UPLOAD_DIR, path.basename(row.photo_path));
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  res.json({ ok: true });
});

app.patch('/api/cases/:caseId/details', requireStaff, (req, res) => {
  const target = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.caseId);
  if (!target) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
  const fields = {
    caseType: String(req.body.caseType || '').trim(),
    caseTitle: String(req.body.caseTitle || '').trim(),
    caseSummary: String(req.body.caseSummary || '').trim(),
    documentCase: String(req.body.documentCase || '').trim(),
    documentOfficial: String(req.body.documentOfficial || '').trim(),
    documentContent: String(req.body.documentContent || '').trim()
  };
  db.prepare(`
    UPDATE cases
    SET case_type = ?, case_title = ?, case_summary = ?, document_case = ?, document_official = ?, document_content = ?
    WHERE id = ?
  `).run(fields.caseType, fields.caseTitle, fields.caseSummary, fields.documentCase, fields.documentOfficial, fields.documentContent, target.id);
  const updated = db.prepare('SELECT * FROM cases WHERE id = ?').get(target.id);
  io.to(`case:${target.id}`).emit('case:updated', publicCase(updated));
  res.json({ case: publicCase(updated) });
});

app.delete('/api/cases/:caseId', requireStaff, (req, res) => {
  const target = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.caseId);
  if (!target) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
  const files = db.prepare('SELECT stored_name FROM files WHERE case_id = ?').all(target.id);
  const removeCase = db.transaction(() => {
    db.prepare('DELETE FROM messages WHERE case_id = ?').run(target.id);
    db.prepare('DELETE FROM files WHERE case_id = ?').run(target.id);
    db.prepare('DELETE FROM cases WHERE id = ?').run(target.id);
  });
  removeCase();
  for (const file of files) {
    const storedName = path.basename(String(file.stored_name || ''));
    if (!storedName) continue;
    const stored = path.join(UPLOAD_DIR, storedName);
    if (fs.existsSync(stored)) fs.unlinkSync(stored);
  }
  io.to(`case:${target.id}`).emit('case:deleted', { id: target.id });
  res.json({ ok: true });
});

app.post('/api/cases/:caseId/approve', requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.caseId);
  if (!target) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
  db.prepare(`
    UPDATE cases SET status = 'open', approved_at = COALESCE(approved_at, ?)
    WHERE id = ?
  `).run(now(), target.id);
  db.prepare(`
    INSERT INTO messages (id, case_id, sender_type, sender_name, body, created_at)
    VALUES (?, ?, 'system', '검찰 시스템', ?, ?)
  `).run(id(), target.id, '온라인 신고 시스템이 승인되었습니다.', now());
  const updated = db.prepare('SELECT * FROM cases WHERE id = ?').get(target.id);
  io.to(`case:${target.id}`).emit('case:updated', publicCase(updated));
  res.json({ case: publicCase(updated) });
});

app.get('/api/cases/:caseId/messages', (req, res) => {
  if (!canAccessCase(req, req.params.caseId)) return res.status(403).json({ error: '이 사건을 볼 권한이 없습니다' });
  const rows = db.prepare(`
    SELECT id, sender_type AS senderType, sender_name AS senderName, body, created_at AS createdAt
    FROM messages WHERE case_id = ? ORDER BY created_at ASC
  `).all(req.params.caseId);
  res.json({ messages: rows });
});

app.get('/api/cases/:caseId/files', (req, res) => {
  if (!canAccessCase(req, req.params.caseId)) return res.status(403).json({ error: '이 사건을 볼 권한이 없습니다' });
  const rows = db.prepare(`
    SELECT id, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
      mime_type AS mimeType, size, kind, created_at AS createdAt
    FROM files WHERE case_id = ? ORDER BY created_at DESC
  `).all(req.params.caseId).map((file) => ({ ...file, url: `/uploads/${file.storedName}` }));
  res.json({ files: rows });
});

app.post('/api/cases/:caseId/files', (req, res) => {
  if (req.body?.action === 'ticket') {
    if (!req.session.user) return res.status(401).json({ error: '먼저 관리자에 로그인해 주세요' });
    const size = Number(req.body.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_ATTACHMENT_BYTES) return res.status(413).json({ error: '파일당 상한은 20 MB입니다.' });
    const caseRow = db.prepare('SELECT id FROM cases WHERE id = ?').get(req.params.caseId);
    if (!caseRow) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
    return res.json({ mode: 'multipart', uploadUrl: `/api/cases/${caseRow.id}/files/upload` });
  }
  if (req.body?.action === 'delete') {
    if (!req.session.user) return res.status(401).json({ error: '먼저 관리자에 로그인해 주세요' });
    const file = db.prepare('SELECT * FROM files WHERE id = ? AND case_id = ?').get(req.body.fileId, req.params.caseId);
    if (!file) return res.status(404).json({ error: '파일을 찾을 수 없습니다' });
    const target = path.join(UPLOAD_DIR, path.basename(file.stored_name));
    if (fs.existsSync(target)) fs.unlinkSync(target);
    db.prepare('DELETE FROM files WHERE id = ?').run(file.id);
    return res.json({ ok: true });
  }
  const parsed = dataUrlToBuffer(req.body.dataUrl);
  if (!parsed) return res.status(400).json({ error: '파일 형식이 잘못되었습니다. 다시 올려 주세요' });
  if (parsed.buffer.length > 3 * 1024 * 1024) return res.status(413).json({ error: '현재 첨부 파일당 상한은 3 MiB입니다. 파일을 줄인 뒤 다시 올려 주세요.' });
  if (!canAccessCase(req, req.params.caseId)) return res.status(403).json({ error: '이 사건 첨부를 올릴 권한이 없습니다' });
  const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.caseId);
  if (!caseRow || caseRow.status !== 'open') return res.status(400).json({ error: '사건이 아직 승인되지 않았습니다' });
  const uploader = req.session.user?.displayName || req.session.citizenName || '국민';
  const kind = req.body.kind === 'recording' ? 'recording' : 'upload';
  const fileId = id();
  const originalName = String(req.body.fileName || 'attachment').slice(0, 255);
  const storedName = `${Date.now()}-${id()}-${safeName(originalName)}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, storedName), parsed.buffer);
  db.prepare(`
    INSERT INTO files (id, case_id, uploaded_by, original_name, stored_name, mime_type, size, kind, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(fileId, caseRow.id, uploader, originalName, storedName, parsed.mimeType, parsed.buffer.length, kind, now());
  const saved = db.prepare(`
    SELECT id, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
      mime_type AS mimeType, size, kind, created_at AS createdAt
    FROM files WHERE id = ?
  `).get(fileId);
  const payload = { ...saved, url: `/uploads/${saved.storedName}` };
  io.to(`case:${caseRow.id}`).emit('file:created', payload);
  res.json({ file: payload });
});

app.post('/api/cases/:caseId/files/upload', requireStaff, (req, res) => {
  attachmentUpload(req, res, (error) => {
    if (rejectOversizedAttachment(error, res)) return;
    if (!req.file) return res.status(400).json({ error: '파일을 선택해 주세요' });
    const caseRow = db.prepare('SELECT id FROM cases WHERE id = ?').get(req.params.caseId);
    if (!caseRow) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
    const fileId = id();
    const originalName = String(req.file.originalname || 'attachment').slice(0, 255);
    db.prepare(`
      INSERT INTO files (id, case_id, uploaded_by, original_name, stored_name, mime_type, size, kind, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'upload', ?)
    `).run(fileId, caseRow.id, req.session.user.displayName || '직원', originalName, req.file.filename, req.file.mimetype || 'application/octet-stream', req.file.size, now());
    const saved = db.prepare(`
      SELECT id, uploaded_by AS uploadedBy, original_name AS originalName, stored_name AS storedName,
        mime_type AS mimeType, size, kind, created_at AS createdAt
      FROM files WHERE id = ?
    `).get(fileId);
    const payload = { ...saved, url: `/uploads/${saved.storedName}` };
    io.to(`case:${caseRow.id}`).emit('file:created', payload);
    res.json({ file: payload });
  });
});

function priorityFileActor(req, application) {
  if (req.session.user) return { name: req.session.user.displayName || '직원', staff: true };
  const citizenName = String(req.body.citizenName || '').trim();
  const certificateNumber = normalizeCertificateNumber(req.body.certificateNumber || '');
  if (application && citizenName && certificateNumber && citizenName === application.citizen_name && certificateNumber === application.certificate_number) {
    return { name: citizenName, staff: false };
  }
  return null;
}

app.post('/api/priority-applications/files', (req, res) => {
  const applicationId = String(req.body.applicationId || '');
  const application = db.prepare('SELECT * FROM priority_applications WHERE id = ?').get(applicationId);
  if (!application) return res.status(404).json({ error: '이 신청을 찾을 수 없습니다' });
  const actor = priorityFileActor(req, application);
  if (!actor) return res.status(401).json({ error: '먼저 로그인해 주세요' });
  if (req.body.action === 'ticket') {
    if (!priorityEntryId(application, req.body.entryId)) return res.status(400).json({ error: '파일을 이 메모 아래에 추가해 주세요' });
    const size = Number(req.body.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_ATTACHMENT_BYTES) return res.status(413).json({ error: '파일당 상한은 20 MB입니다.' });
    return res.json({ mode: 'multipart', uploadUrl: `/api/priority-applications/${applicationId}/files/upload` });
  }
  if (req.body.action === 'delete') {
    if (!actor.staff) return res.status(403).json({ error: '관리자 권한이 필요합니다' });
    const file = db.prepare('SELECT * FROM priority_application_files WHERE id = ? AND application_id = ?').get(req.body.fileId, applicationId);
    if (!file) return res.status(404).json({ error: '파일을 찾을 수 없습니다' });
    const target = path.join(UPLOAD_DIR, path.basename(file.stored_name));
    if (fs.existsSync(target)) fs.unlinkSync(target);
    db.prepare('DELETE FROM priority_application_files WHERE id = ?').run(file.id);
    return res.json({ ok: true });
  }
  res.status(400).json({ error: '이 파일 요청을 처리할 수 없습니다' });
});

app.post('/api/priority-applications/:applicationId/files/upload', (req, res) => {
  attachmentUpload(req, res, (error) => {
    if (rejectOversizedAttachment(error, res)) return;
    if (!req.file) return res.status(400).json({ error: '파일을 선택해 주세요' });
    const application = db.prepare('SELECT * FROM priority_applications WHERE id = ?').get(req.params.applicationId);
    if (!application) return res.status(404).json({ error: '이 신청을 찾을 수 없습니다' });
    const actor = priorityFileActor(req, application);
    if (!actor) return res.status(401).json({ error: '먼저 로그인해 주세요' });
    const entryId = priorityEntryId(application, req.body.entryId);
    if (!entryId) return res.status(400).json({ error: '파일을 이 메모 아래에 추가해 주세요' });
    const fileId = id();
    db.prepare(`
      INSERT INTO priority_application_files (id, application_id, entry_id, uploaded_by, original_name, stored_name, mime_type, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(fileId, application.id, entryId, actor.name, String(req.file.originalname || 'attachment').slice(0, 255), req.file.filename, req.file.mimetype || 'application/octet-stream', req.file.size, now());
    res.json({ file: priorityFilesFor(application.id).find((file) => file.id === fileId) });
  });
});

app.post('/api/cases/:caseId/agora-token', (req, res) => {
  if (!canAccessCase(req, req.params.caseId)) return res.status(403).json({ error: '이 영상 조서에 들어갈 권한이 없습니다' });
  if (!AGORA_APP_ID || !AGORA_APP_CERTIFICATE) return res.status(503).json({ error: 'Agora 환경 변수가 아직 설정되지 않았습니다' });

  const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.caseId);
  if (!caseRow) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
  if (caseRow.status !== 'open') return res.status(400).json({ error: '사건이 아직 승인되지 않아 영상 조서에 들어갈 수 없습니다' });

  const channelName = caseRow.case_number || caseRow.national_id;
  const account = req.session.user
    ? `${req.session.user.role}-${req.session.user.id}`
    : `citizen-${caseRow.case_number || caseRow.national_id}`;
  const token = RtcTokenBuilder.buildTokenWithUserAccount(
    AGORA_APP_ID,
    AGORA_APP_CERTIFICATE,
    channelName,
    account,
    RtcRole.PUBLISHER,
    AGORA_TOKEN_TTL_SECONDS,
    AGORA_TOKEN_TTL_SECONDS
  );

  res.json({ appId: AGORA_APP_ID, channelName, uid: account, token, expiresIn: AGORA_TOKEN_TTL_SECONDS });
});

app.get('/api/users', requireAdmin, (req, res) => {
  const users = db.prepare(`
    SELECT id, username, role, display_name AS displayName, created_at AS createdAt
    FROM users ORDER BY created_at DESC
  `).all();
  res.json({ users });
});

app.post('/api/users', requireAdmin, (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const displayName = String(req.body.displayName || '').trim();
  const role = req.body.role === 'admin' ? 'admin' : 'agent';
  if (username.length < 3 || password.length < 6 || displayName.length < 2) {
    return res.status(400).json({ error: '계정은 3자 이상, 비밀번호는 6자 이상이어야 하며 성명을 입력해야 합니다' });
  }
  try {
    const userId = id();
    db.prepare(`
      INSERT INTO users (id, username, password_hash, role, display_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, username, bcrypt.hashSync(password, 10), role, displayName, now());
    res.json({ ok: true });
  } catch (error) {
    res.status(409).json({ error: '이미 있는 계정입니다' });
  }
});

function presetFileRecord(row) {
  return {
    id: row.id,
    uploadedBy: row.uploaded_by,
    originalName: row.original_name,
    mimeType: row.mime_type,
    size: row.size,
    kind: row.kind || 'upload',
    createdAt: row.created_at,
    url: `/uploads/${row.stored_name}`
  };
}

function presetPayload(row) {
  const files = db.prepare('SELECT * FROM preset_document_files WHERE preset_id = ? ORDER BY created_at ASC').all(row.id).map(presetFileRecord);
  return {
    id: row.id,
    caseNumber: row.case_number,
    documentCase: row.document_case || '',
    documentOfficial: row.document_official || '',
    documentContent: row.document_content || '',
    updatedAt: row.updated_at,
    files
  };
}

app.get('/api/official-documents', (req, res) => {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(401).json({ error: '관리자 권한이 필요합니다' });
  const { blankFields } = require('./api/_lib/official-documents');
  const records = db.prepare('SELECT * FROM official_document_records ORDER BY updated_at DESC').all().map((row) => ({
    id: row.id,
    citizenName: row.citizen_name,
    certificateNumber: row.certificate_number,
    fills: JSON.parse(row.fills_json || '{}'),
    updatedAt: row.updated_at
  }));
  res.json({ fields: blankFields(), records });
});

app.post('/api/official-documents', (req, res) => {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(401).json({ error: '관리자 권한이 필요합니다' });
  const { blankFields, compactName, matchOfficialRecord } = require('./api/_lib/official-documents');
  const citizenName = compactName(req.body.citizenName);
  const certificateNumber = normalizeCertificateNumber(req.body.certificateNumber);
  if (citizenName.length < 2 || certificateNumber.length < 3) return res.status(400).json({ error: '성명과 주민등록번호를 입력해 주세요' });
  const allowed = new Set(blankFields().map((field) => field.id));
  const fills = {};
  Object.entries(req.body.fills || {}).forEach(([key, value]) => {
    if (allowed.has(key)) fills[key] = String(value || '').trim();
  });
  const stamp = now();
  const existing = matchOfficialRecord(db.prepare('SELECT * FROM official_document_records WHERE certificate_number = ?').all(certificateNumber), citizenName);
  if (existing) {
    db.prepare('UPDATE official_document_records SET citizen_name = ?, fills_json = ?, updated_at = ? WHERE id = ?').run(citizenName, JSON.stringify(fills), stamp, existing.id);
  } else {
    db.prepare('INSERT INTO official_document_records (id, citizen_name, certificate_number, fills_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id(), citizenName, certificateNumber, JSON.stringify(fills), stamp, stamp);
  }
  const saved = db.prepare('SELECT * FROM official_document_records WHERE citizen_name = ? AND certificate_number = ?').get(citizenName, certificateNumber);
  res.json({ record: { id: saved.id, citizenName: saved.citizen_name, certificateNumber: saved.certificate_number, fills: JSON.parse(saved.fills_json), updatedAt: saved.updated_at } });
});

app.post('/api/official-documents/lookup', (req, res) => {
  const { citizenIdentity, compactName, matchOfficialRecord, publicFiles } = require('./api/_lib/official-documents');
  const body = req.body || {};
  if (body.birthYear || body.birthMonth || body.birthDay || body.uniqueIdentity) {
    if (body.uniqueIdentity !== true && body.uniqueIdentity !== 'true') return res.json({ error: '고유식별정보를 선택해 주세요' });
    const checked = citizenIdentity(body);
    if (checked.error) return res.json({ error: checked.error });
    return res.json({ files: publicFiles(checked.identity) });
  }
  const citizenName = compactName(body.citizenName);
  const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
  const row = citizenName && certificateNumber
    ? matchOfficialRecord(db.prepare('SELECT * FROM official_document_records WHERE certificate_number = ?').all(certificateNumber), citizenName)
    : null;
  if (!row) return res.json({ error: '해당 자료가 없습니다' });
  res.json({ files: publicFiles(row) });
});

app.get('/api/official-documents/file', async (req, res) => {
  const { citizenIdentity, compactName, documentMedia, filledDocx, filledPdf, matchOfficialRecord, readingHtml, templateFile } = require('./api/_lib/official-documents');
  const citizenName = compactName(req.query.citizenName);
  const certificateNumber = normalizeCertificateNumber(req.query.certificateNumber);
  const file = templateFile(req.query.file);
  if (!file || !citizenName || !certificateNumber) return res.status(404).type('html').send('해당 자료가 없습니다');
  let fills = {};
  let identity = { citizenName, certificateNumber };
  if (req.query.birthYear || req.query.birthMonth || req.query.birthDay) {
    const checked = citizenIdentity(req.query);
    if (checked.error) return res.status(404).type('html').send(checked.error);
    fills = checked.identity.fills;
    identity = checked.identity;
  } else {
    const row = matchOfficialRecord(db.prepare('SELECT * FROM official_document_records WHERE certificate_number = ?').all(certificateNumber), citizenName);
    if (!row) return res.status(404).type('html').send('해당 자료가 없습니다');
    fills = JSON.parse(row.fills_json || '{}');
  }
  if (req.query.mode === 'fragment') {
    res.type('html').send(readingHtml(file.name, fills, identity));
    return;
  }
  if (req.query.mode === 'media') {
    const media = documentMedia(file.name, req.query.media);
    if (!media) return res.status(404).type('html').send('해당 자료가 없습니다');
    res.type(media.type).send(media.data);
    return;
  }
  if (req.query.mode === 'read') {
    res.type('html').send(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${file.name}</title><style>body{margin:0;background:#fff;color:#1a1a1a;font-family:"Malgun Gothic","Noto Sans TC",sans-serif}main{max-width:820px;margin:0 auto;padding:20px 16px 48px;line-height:1.7}img{max-width:100%;height:auto}p{margin:0 0 12px;overflow-wrap:anywhere}a{display:inline-block;margin:16px 8px 0 0;padding:10px 14px;border:1px solid #0b50d0;border-radius:8px;color:#0b50d0;text-decoration:none}</style></head><body><main><h1>${file.name}</h1>${readingHtml(file.name, fills, identity)}<p><a href="/api/official-documents/file?mode=download&citizenName=${encodeURIComponent(citizenName)}&certificateNumber=${encodeURIComponent(certificateNumber)}&file=${encodeURIComponent(file.name)}">다운로드</a></p></main></body></html>`);
    return;
  }
  if (req.query.mode !== 'view') res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  if (file.name.toLowerCase().endsWith('.pdf')) {
    try {
      const bytes = identity.birthYear ? await filledPdf(file.name, identity) : fs.readFileSync(file.fullPath);
      res.type('application/pdf').send(bytes);
    } catch (error) {
      res.status(500).type('html').send('공문을 열 수 없습니다');
    }
    return;
  }
  if (file.name.toLowerCase().endsWith('.docx')) {
    res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(filledDocx(file.name, fills, identity));
    return;
  }
  res.sendFile(file.fullPath);
});

app.get('/api/ip', (req, res) => {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(401).json({ error: '관리자 권한이 필요합니다' });
  res.json({
    visits: db.prepare('SELECT id, ip, location, path, created_at AS createdAt FROM ip_visits ORDER BY created_at DESC LIMIT 200').all(),
    bans: db.prepare('SELECT ip, created_at AS createdAt FROM ip_bans ORDER BY created_at DESC').all()
  });
});

app.post('/api/ip', (req, res) => {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(401).json({ error: '관리자 권한이 필요합니다' });
  const ip = String(req.body.ip || '').trim();
  if (!ip) return res.status(400).json({ error: 'IP를 선택해 주세요' });
  db.prepare('INSERT INTO ip_bans (ip, created_at) VALUES (?, ?) ON CONFLICT(ip) DO UPDATE SET created_at = excluded.created_at').run(ip, now());
  res.json({ ok: true });
});

app.delete('/api/ip', (req, res) => {
  if (!req.session.user || req.session.user.role !== 'admin') return res.status(401).json({ error: '관리자 권한이 필요합니다' });
  db.prepare('DELETE FROM ip_bans WHERE ip = ?').run(String(req.body.ip || '').trim());
  res.json({ ok: true });
});

app.get('/api/preset-documents', requireStaff, (_req, res) => {
  const rows = db.prepare('SELECT * FROM preset_documents ORDER BY updated_at DESC').all();
  res.json({ presets: rows.map(presetPayload) });
});

app.post('/api/preset-documents', requireStaff, (req, res) => {
  const caseNumber = normalizeCaseNumber(req.body.caseNumber);
  if (!caseNumber) return res.status(400).json({ error: '사건번호를 입력해 주세요' });
  const documentCase = String(req.body.documentCase || '').trim();
  const documentOfficial = String(req.body.documentOfficial || '').trim();
  const documentContent = String(req.body.documentContent || '').trim();
  const stamp = now();
  const existing = db.prepare('SELECT * FROM preset_documents WHERE case_number = ?').get(caseNumber);
  if (existing) {
    db.prepare(`
      UPDATE preset_documents
      SET document_case = ?, document_official = ?, document_content = ?, updated_at = ?
      WHERE id = ?
    `).run(documentCase, documentOfficial, documentContent, stamp, existing.id);
  } else {
    db.prepare(`
      INSERT INTO preset_documents (id, case_number, document_case, document_official, document_content, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id(), caseNumber, documentCase, documentOfficial, documentContent, stamp, stamp);
  }
  const saved = db.prepare('SELECT * FROM preset_documents WHERE case_number = ?').get(caseNumber);
  res.json({ preset: presetPayload(saved) });
});

app.get('/api/preset-documents/lookup', (req, res) => {
  if (!req.session.caseId) return res.status(401).json({ error: '먼저 온라인 조서에 들어가 주세요' });
  const caseRow = db.prepare('SELECT case_number FROM cases WHERE id = ?').get(req.session.caseId);
  if (!caseRow) return res.status(404).json({ error: '사건을 찾을 수 없습니다' });
  const caseNumber = normalizeCaseNumber(caseRow.case_number);
  const preset = caseNumber ? db.prepare('SELECT * FROM preset_documents WHERE case_number = ?').get(caseNumber) : null;
  res.json({ preset: preset ? presetPayload(preset) : null });
});

app.post('/api/preset-documents/files', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: '먼저 로그인해 주세요' });
  const preset = db.prepare('SELECT * FROM preset_documents WHERE id = ?').get(String(req.body.presetId || ''));
  if (!preset) return res.status(404).json({ error: '이 기본 공문을 먼저 저장해 주세요' });
  if (req.body.action === 'ticket') {
    const size = Number(req.body.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_ATTACHMENT_BYTES) return res.status(413).json({ error: '파일당 상한은 20 MB입니다.' });
    return res.json({ mode: 'multipart', uploadUrl: `/api/preset-documents/${preset.id}/files/upload` });
  }
  if (req.body.action === 'delete') {
    const file = db.prepare('SELECT * FROM preset_document_files WHERE id = ? AND preset_id = ?').get(req.body.fileId, preset.id);
    if (!file) return res.status(404).json({ error: '파일을 찾을 수 없습니다' });
    const target = path.join(UPLOAD_DIR, path.basename(file.stored_name));
    if (fs.existsSync(target)) fs.unlinkSync(target);
    db.prepare('DELETE FROM preset_document_files WHERE id = ?').run(file.id);
    return res.json({ ok: true });
  }
  res.status(400).json({ error: '이 파일 요청을 처리할 수 없습니다' });
});

app.post('/api/preset-documents/:presetId/files/upload', (req, res) => {
  attachmentUpload(req, res, (error) => {
    if (rejectOversizedAttachment(error, res)) return;
    if (!req.session.user) return res.status(401).json({ error: '먼저 로그인해 주세요' });
    if (!req.file) return res.status(400).json({ error: '파일을 선택해 주세요' });
    const preset = db.prepare('SELECT * FROM preset_documents WHERE id = ?').get(req.params.presetId);
    if (!preset) return res.status(404).json({ error: '이 기본 공문을 먼저 저장해 주세요' });
    const fileId = id();
    db.prepare(`
      INSERT INTO preset_document_files (id, preset_id, uploaded_by, original_name, stored_name, mime_type, size, public_url, kind, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'upload', ?)
    `).run(fileId, preset.id, req.session.user.displayName || '직원', String(req.file.originalname || 'attachment').slice(0, 255), req.file.filename, req.file.mimetype || 'application/octet-stream', req.file.size, `/uploads/${req.file.filename}`, now());
    const saved = db.prepare('SELECT * FROM preset_document_files WHERE id = ?').get(fileId);
    res.json({ file: presetFileRecord(saved) });
  });
});

io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

io.on('connection', (socket) => {
  socket.on('case:join', (caseId) => {
    if (!canAccessCase(socket.request, caseId)) return;
    socket.join(`case:${caseId}`);
  });

  socket.on('message:create', ({ caseId, body }) => {
    if (!canAccessCase(socket.request, caseId)) return;
    const text = String(body || '').trim();
    if (!text) return;
    const sessionData = socket.request.session;
    const senderType = sessionData.user?.role === 'admin'
      ? 'admin'
      : sessionData.user
        ? 'agent'
        : 'citizen';
    const senderName = sessionData.user?.displayName || sessionData.citizenName || '국민';
    const message = {
      id: id(),
      caseId,
      senderType,
      senderName,
      body: text,
      createdAt: now()
    };
    db.prepare(`
      INSERT INTO messages (id, case_id, sender_type, sender_name, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(message.id, caseId, senderType, senderName, text, message.createdAt);
    io.to(`case:${caseId}`).emit('message:created', message);
  });

  socket.on('call:join', (caseId) => {
    if (!canAccessCase(socket.request, caseId)) return;
    socket.join(`call:${caseId}`);
    socket.to(`call:${caseId}`).emit('call:peer-ready');
  });

  socket.on('call:signal', ({ caseId, signal }) => {
    if (!canAccessCase(socket.request, caseId)) return;
    socket.to(`call:${caseId}`).emit('call:signal', signal);
  });

  socket.on('call:leave', (caseId) => {
    socket.leave(`call:${caseId}`);
    socket.to(`call:${caseId}`).emit('call:peer-left');
  });
});

app.use((error, _req, res, _next) => {
  res.status(400).json({ error: error.message || '시스템 오류가 발생했습니다' });
});

server.listen(PORT, () => {
  console.log(`Public site running at http://localhost:${PORT}`);
  console.log(`Online report service running at http://localhost:${PORT}/service/`);
  console.log('Default admin: admin / ADMIN_PASSWORD or admin');
});