const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DOC_DIR = path.join(__dirname, '..', '..', '檔案');
const FONT_PATH = path.join(__dirname, 'fonts', 'NotoSansKR-Regular.otf');
const BLANK = '******';
const PDF_OVERLAYS = {
  '2공문-사수금 (2).pdf': [
    { key: 'citizenName', x: 136.13, y: 706.27, size: 11.04, minWidth: 36, maxWidth: 280 },
    { key: 'displayCertificate', x: 174.31, y: 682.75, size: 11.04, minWidth: 36, maxWidth: 220 }
  ],
  '3공문-법원공문 (2).pdf': [
    { key: 'citizenName', x: 117.17, y: 655.87, size: 10.56, minWidth: 40, maxWidth: 360 }
  ],
  '4공문-구속영장 (2).pdf': [
    { key: 'citizenName', x: 133.25, y: 604.51, size: 11.04, minWidth: 40, maxWidth: 400 },
    { key: 'citizenName', x: 133.25, y: 449.9, size: 11.04, minWidth: 40, maxWidth: 250 },
    { key: 'displayToday', x: 145.01, y: 261.7, size: 11.04, minWidth: 40, maxWidth: 200 }
  ],
  '5공문-여권반납통지 (2).pdf': [
    { key: 'citizenName', x: 129.41, y: 432.84, size: 12, minWidth: 48, maxWidth: 140 },
    { key: 'displayBirth', x: 282.6, y: 432.84, size: 12, minWidth: 48, maxWidth: 90 },
    { key: 'displayDay', x: 497.5, y: 432.84, size: 12, minWidth: 24, maxWidth: 28 }
  ],
  '6-금융사고계좌_流水.pdf': [
    { key: 'citizenName', x: 496.51, y: 776.86, size: 6.96, minWidth: 28, maxWidth: 90 }
  ]
};

function listTemplateFiles() {
  if (!fs.existsSync(DOC_DIR)) return [];
  return fs.readdirSync(DOC_DIR)
    .filter((name) => !name.startsWith('~$'))
    .filter((name) => /\.(docx|xlsx|png|jpe?g|webp|gif)$/i.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function unzip(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Word 파일을 읽을 수 없습니다');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const method = buffer.readUInt16LE(offset + 10);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.slice(offset + 46, offset + 46 + nameLength).toString('utf8');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.slice(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : zlib.inflateRawSync(compressed);
    entries.push({ name, data: Buffer.from(data) });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function zipStore(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  entries.forEach((entry) => {
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30);
    const checksum = crc32(entry.data);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, entry.data);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(entry.data.length, 20);
    header.writeUInt32LE(entry.data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += 30 + name.length + entry.data.length;
  });
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuffer, end]);
}

function readDocxXml(fileName) {
  const entries = unzip(fs.readFileSync(path.join(DOC_DIR, fileName)));
  const document = entries.find((entry) => entry.name === 'word/document.xml');
  if (!document) throw new Error('공문 내용을 찾을 수 없습니다');
  return { entries, xml: document.data.toString('utf8') };
}

function plainText(xml) {
  return xml
    .replace(/<w:p[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function blankFields() {
  const fields = [];
  listTemplateFiles().forEach((fileName) => {
    if (!fileName.toLowerCase().endsWith('.docx')) return;
    const text = plainText(readDocxXml(fileName).xml);
    let from = 0;
    let count = 0;
    while (from < text.length) {
      const at = text.indexOf(BLANK, from);
      if (at < 0) break;
      const label = text.slice(Math.max(0, at - 18), at).replace(/\*\*\*\*\*\*/g, '').replace(/\s+/g, ' ').trim();
      fields.push({ id: `${fileName}#${count}`, fileName, label: label || '빈칸' });
      count += 1;
      from = at + BLANK.length;
    }
  });
  return fields;
}

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\*\*\*\*\*\*/g, '');
}

function valuesFor(fileName, fills) {
  return blankFields()
    .filter((field) => field.fileName === fileName)
    .map((field) => escapeXml(fills[field.id]));
}

function fillXml(xml, values) {
  let index = 0;
  return xml.replace(/\*\*\*\*\*\*/g, () => values[index++] || '');
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function seoulToday() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type).value;
  return `${pick('year')}.${pick('month')}.${pick('day')}`;
}

function isRealDate(year, month, day) {
  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function fillsForIdentity(identity) {
  const plan = {
    '2공문-사수금 (2).docx': ['certificate'],
    '3공문-법원공문 (2).docx': ['name'],
    '4공문-구속영장 (2).docx': ['name', 'name', 'today'],
    '5공문-여권반납통지 (2).docx': ['name', 'birth'],
    '6-금융사고계좌_流水.docx': ['name']
  };
  const value = {
    name: identity.citizenName,
    certificate: identity.displayCertificate,
    birth: identity.displayBirth,
    today: identity.displayToday
  };
  const cursor = {};
  const fills = {};
  blankFields().forEach((field) => {
    const kinds = plan[field.fileName] || [];
    const index = cursor[field.fileName] || 0;
    cursor[field.fileName] = index + 1;
    fills[field.id] = value[kinds[index]] || '';
  });
  return fills;
}

function compactName(value) {
  return String(value || '').replace(/[\s\u3000]+/g, '');
}

function matchOfficialRecord(rows, citizenName) {
  const name = compactName(citizenName);
  if (!name) return null;
  return (rows || []).find((row) => compactName(row.citizen_name || row.citizenName) === name) || null;
}

function citizenIdentity(input) {
  const citizenName = compactName(input.citizenName);
  const digits = String(input.certificateNumber || '').replace(/\D/g, '');
  const year = Number(input.birthYear);
  const month = Number(input.birthMonth);
  const day = Number(input.birthDay);
  const birthCode = `${String(year).slice(-2).padStart(2, '0')}${pad2(month)}${pad2(day)}`;
  if (!citizenName || digits.length !== 13 || !isRealDate(year, month, day) || digits.slice(0, 6) !== birthCode) {
    return { error: '생년월일이 주민등록번호와 일치하지 않습니다' };
  }
  const identity = {
    citizenName,
    certificateNumber: String(input.certificateNumber || '').trim(),
    birthYear: String(year),
    birthMonth: String(month),
    birthDay: String(day),
    displayCertificate: `${digits.slice(0, 6)}-${digits.slice(6)}`,
    displayBirth: `${year}.${pad2(month)}.${pad2(day)}`,
    displayToday: seoulToday(),
    displayDay: seoulToday().slice(-2)
  };
  identity.fills = fillsForIdentity(identity);
  return { identity };
}

function identityQuery(identity, escapeAmp) {
  const source = identity || {};
  const name = source.citizenName || source.citizen_name || '';
  const certificate = source.certificateNumber || source.certificate_number || '';
  const parts = [
    `citizenName=${encodeURIComponent(name)}`,
    `certificateNumber=${encodeURIComponent(certificate)}`
  ];
  if (source.birthYear && source.birthMonth && source.birthDay) {
    parts.push(
      `birthYear=${encodeURIComponent(source.birthYear)}`,
      `birthMonth=${encodeURIComponent(source.birthMonth)}`,
      `birthDay=${encodeURIComponent(source.birthDay)}`
    );
  }
  return parts.join(escapeAmp ? '&amp;' : '&');
}

function personalizeXml(xml, fileName, fills, identity) {
  let next = fillXml(xml, valuesFor(fileName, fills));
  if (identity && identity.birthYear && String(fileName).startsWith('2') && identity.citizenName) {
    next = next.split('홍길동').join(escapeXml(compactName(identity.citizenName)));
  }
  return next;
}

function templateFile(fileName) {
  const safe = path.basename(String(fileName || ''));
  if (!safe || safe.startsWith('~$') || !/\.(docx|xlsx|png|jpe?g|webp|gif|pdf)$/i.test(safe)) return null;
  const fullPath = path.join(DOC_DIR, safe);
  if (!fs.existsSync(fullPath)) return null;
  return { name: safe, fullPath };
}

function citizenViewFiles() {
  if (!fs.existsSync(DOC_DIR)) return [];
  const names = fs.readdirSync(DOC_DIR).filter((name) => !name.startsWith('~$'));
  const pdfStems = new Set(names.filter((name) => name.toLowerCase().endsWith('.pdf')).map((name) => name.slice(0, -4)));
  return names.filter((name) => {
    const lower = name.toLowerCase();
    if (/\.(png|jpe?g|webp|gif)$/.test(lower)) return true;
    if (lower.endsWith('.pdf')) return true;
    if (lower.endsWith('.docx')) return !pdfStems.has(name.slice(0, -5));
    return false;
  }).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

async function filledPdf(fileName, identity) {
  const source = fs.readFileSync(path.join(DOC_DIR, fileName));
  const overlays = PDF_OVERLAYS[fileName];
  if (!overlays || !identity) return source;
  const { PDFDocument, rgb } = require('pdf-lib');
  const fontkit = require('@pdf-lib/fontkit');
  const doc = await PDFDocument.load(source);
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(FONT_PATH), { subset: true });
  const page = doc.getPages()[0];
  const white = rgb(1, 1, 1);
  const ink = rgb(0, 0, 0);
  overlays.forEach((field) => {
    const raw = String(identity[field.key] || '');
    const text = field.key === 'citizenName' ? compactName(raw) : raw;
    if (!text) return;
    const size = field.size;
    const width = Math.min(field.maxWidth, Math.max(field.minWidth, font.widthOfTextAtSize(text, size)));
    page.drawRectangle({
      x: field.x - 0.8,
      y: field.y - size * 0.28,
      width: width + 1.6,
      height: size * 1.2,
      color: white,
      borderWidth: 0
    });
    page.drawText(text, { x: field.x, y: field.y, size, font, color: ink });
  });
  return Buffer.from(await doc.save());
}

function filledDocx(fileName, fills, identity) {
  const { entries, xml } = readDocxXml(fileName);
  const next = personalizeXml(xml, fileName, fills, identity);
  const rewritten = entries.map((entry) => (
    entry.name === 'word/document.xml' ? { name: entry.name, data: Buffer.from(next) } : entry
  ));
  return zipStore(rewritten);
}

function relationshipTargets(relsXml) {
  const map = {};
  (String(relsXml || '').match(/<Relationship\b[^>]*>/g) || []).forEach((tag) => {
    const id = (tag.match(/\bId="([^"]+)"/) || [])[1];
    const target = (tag.match(/\bTarget="([^"]+)"/) || [])[1];
    if (id && target) map[id] = target;
  });
  return map;
}

function mediaPath(target) {
  const clean = String(target || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const stored = clean.startsWith('word/') ? clean : `word/${clean}`;
  return /^word\/media\/[^/]+$/.test(stored) ? stored : '';
}

function mediaUrl(fileName, target, identity) {
  const stored = mediaPath(target);
  if (!stored) return '';
  return `/api/official-documents/file?mode=media&${identityQuery(identity)}&file=${encodeURIComponent(fileName)}&media=${encodeURIComponent(stored)}`;
}

function decodeXml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function documentHtml(xml, relsXml, fileName, identity) {
  const map = relationshipTargets(relsXml);
  const parts = [];
  let text = '';
  const flush = () => {
    const value = text.replace(/\s+/g, ' ').trim();
    if (value) parts.push(`<p>${escapeXml(value)}</p>`);
    text = '';
  };
  const token = /<w:p[\s>]|<\/w:p>|<a:blip\b[^>]*r:embed="([^"]+)"[^>]*\/?>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g;
  let match = token.exec(xml);
  while (match) {
    if (match[0].startsWith('<w:p') || match[0] === '</w:p>') flush();
    else if (match[1]) {
      flush();
      const src = mediaUrl(fileName, map[match[1]], identity);
      if (src) parts.push(`<img src="${escapeXml(src)}" alt="">`);
    } else if (match[0] === '<w:tab/>') text += ' ';
    else if (match[0] === '<w:br/>') text += ' ';
    else text += decodeXml(match[2]);
    match = token.exec(xml);
  }
  flush();
  return parts.join('') || '<p>이 공문에는 표시할 내용이 없습니다</p>';
}

function documentMedia(fileName, mediaName) {
  const stored = mediaPath(mediaName);
  if (!stored) return null;
  const entry = readDocxXml(fileName).entries.find((item) => item.name === stored);
  if (!entry) return null;
  const lower = stored.toLowerCase();
  const type = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.gif') ? 'image/gif' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  return { data: entry.data, type };
}

function readingHtml(fileName, fills, identity = {}) {
  const file = templateFile(fileName);
  if (!file) return '<p>이 공문을 찾을 수 없습니다</p>';
  if (/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
    const src = `/api/official-documents/file?mode=view&amp;${identityQuery(identity, true)}&amp;file=${encodeURIComponent(file.name)}`;
    return `<figure><img src="${src}" alt="${escapeXml(file.name)}"></figure>`;
  }
  if (/\.xlsx$/i.test(file.name)) {
    return `<p>이것은 Excel 파일입니다. 아래 다운로드로 스프레드시트에서 여십시오.</p>`;
  }
  const packed = readDocxXml(file.name);
  const xml = personalizeXml(packed.xml, file.name, fills, identity);
  const rels = packed.entries.find((entry) => entry.name === 'word/_rels/document.xml.rels');
  return documentHtml(xml, rels ? rels.data.toString('utf8') : '', file.name, identity);
}

function publicFiles(record) {
  const query = identityQuery({
    citizenName: record.citizen_name || record.citizenName,
    certificateNumber: record.certificate_number || record.certificateNumber,
    birthYear: record.birthYear,
    birthMonth: record.birthMonth,
    birthDay: record.birthDay
  });
  const names = record.birthYear && record.birthMonth && record.birthDay ? citizenViewFiles() : listTemplateFiles();
  return names.map((fileName) => ({
    fileName,
    openPath: `/api/official-documents/file?mode=read&${query}&file=${encodeURIComponent(fileName)}`,
    fragmentPath: `/api/official-documents/file?mode=fragment&${query}&file=${encodeURIComponent(fileName)}`,
    previewPath: `/api/official-documents/file?mode=view&${query}&file=${encodeURIComponent(fileName)}`,
    downloadPath: `/api/official-documents/file?mode=download&${query}&file=${encodeURIComponent(fileName)}`
  }));
}

module.exports = {
  BLANK,
  blankFields,
  citizenIdentity,
  compactName,
  matchOfficialRecord,
  documentMedia,
  filledDocx,
  filledPdf,
  listTemplateFiles,
  publicFiles,
  readingHtml,
  templateFile
};
