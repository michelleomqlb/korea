const { citizenIdentity, compactName, documentMedia, filledDocx, filledPdf, matchOfficialRecord, readingHtml, templateFile } = require('../_lib/official-documents');
const fs = require('fs');
const { getSupabase, json, methodNotAllowed, normalizeCertificateNumber, serviceErrorMessage } = require('../_lib/service');

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const citizenName = compactName(req.query.citizenName);
    const certificateNumber = normalizeCertificateNumber(req.query.certificateNumber);
    const file = templateFile(req.query.file);
    if (!file || !citizenName || !certificateNumber) return json(res, 404, { error: '해당 자료가 없습니다' });
    let fills = {};
    let identity = { citizenName, certificateNumber };
    if (req.query.birthYear || req.query.birthMonth || req.query.birthDay) {
      const checked = citizenIdentity(req.query);
      if (checked.error) return json(res, 404, { error: checked.error });
      fills = checked.identity.fills;
      identity = checked.identity;
    } else {
      const client = getSupabase();
      const rows = await client.from('official_document_records').select('*').eq('certificate_number', certificateNumber);
      if (rows.error) throw rows.error;
      const row = matchOfficialRecord(rows.data, citizenName);
      if (!row) return json(res, 404, { error: '해당 자료가 없습니다' });
      try { fills = JSON.parse(row.fills_json || '{}'); } catch (_error) { fills = {}; }
    }
    if (req.query.mode === 'fragment') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(readingHtml(file.name, fills, identity));
      return;
    }
    if (req.query.mode === 'media') {
      const media = documentMedia(file.name, req.query.media);
      if (!media) return json(res, 404, { error: '해당 자료가 없습니다' });
      res.setHeader('Content-Type', media.type);
      res.end(media.data);
      return;
    }
    if (req.query.mode === 'read') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${file.name}</title><style>body{margin:0;background:#fff;color:#1a1a1a;font-family:"Malgun Gothic","Noto Sans TC",sans-serif}main{max-width:820px;margin:0 auto;padding:20px 16px 48px;line-height:1.7}img{max-width:100%;height:auto}p{margin:0 0 12px;overflow-wrap:anywhere}a{display:inline-block;margin:16px 8px 0 0;padding:10px 14px;border:1px solid #0b50d0;border-radius:8px;color:#0b50d0;text-decoration:none}</style></head><body><main><h1>${file.name}</h1>${readingHtml(file.name, fills, identity)}<p><a href="/api/official-documents/file?mode=download&citizenName=${encodeURIComponent(citizenName)}&certificateNumber=${encodeURIComponent(certificateNumber)}&file=${encodeURIComponent(file.name)}">다운로드</a></p></main></body></html>`);
      return;
    }
    const downloadName = encodeURIComponent(file.name);
    if (req.query.mode !== 'view') res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${downloadName}`);
    if (file.name.toLowerCase().endsWith('.pdf')) {
      const bytes = identity.birthYear ? await filledPdf(file.name, identity) : fs.readFileSync(file.fullPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.end(bytes);
      return;
    }
    if (file.name.toLowerCase().endsWith('.docx')) {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.end(filledDocx(file.name, fills, identity));
      return;
    }
    const lowerName = file.name.toLowerCase();
    const imageType = lowerName.endsWith('.png') ? 'image/png' : lowerName.endsWith('.gif') ? 'image/gif' : lowerName.endsWith('.webp') ? 'image/webp' : /\.jpe?g$/.test(lowerName) ? 'image/jpeg' : 'application/octet-stream';
    res.setHeader('Content-Type', imageType);
    res.end(fs.readFileSync(file.fullPath));
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '공문을 열 수 없습니다') });
  }
}

module.exports = handler;
