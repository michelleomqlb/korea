const crypto = require('crypto');
const { VIDEO_BUCKET, dataUrlToBuffer, getJsonBody, getSupabase, json, methodNotAllowed, requireStaff, safeName, serviceErrorMessage } = require('../_lib/service');

function normalizeNationalId(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function publicRecord(row, includeNationalId = false) {
  const record = {
    id: row.id,
    personName: row.person_name,
    reason: row.reason,
    photoUrl: row.photo_url || ''
  };
  if (includeNationalId) record.nationalId = row.national_id;
  return record;
}

async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  const session = requireStaff(req, res);
  if (!session) return;
  try {
    const client = getSupabase();
    if (req.method === 'GET') {
      const result = await client.from('service_wanted_persons').select('*').order('created_at', { ascending: false });
      if (result.error) throw result.error;
      return json(res, 200, { records: (result.data || []).map((row) => publicRecord(row, true)) });
    }

    const body = await getJsonBody(req);
    const nationalId = normalizeNationalId(body.nationalId);
    const personName = String(body.personName || '').trim();
    const reason = String(body.reason || '').trim();
    if (nationalId.length < 8 || personName.length < 2 || !reason) {
      return json(res, 400, { error: '주민등록번호, 성명, 수배 사유를 입력해 주세요' });
    }

    let photoUrl = '';
    let photoStored = '';
    if (body.photoDataUrl) {
      const parsed = dataUrlToBuffer(body.photoDataUrl);
      if (!parsed) return json(res, 400, { error: '사진 형식이 잘못되었습니다. 다시 올려 주세요' });
      if (!parsed.mimeType.startsWith('image/')) return json(res, 400, { error: '사진은 이미지만 받을 수 있습니다' });
      if (parsed.buffer.length > 2 * 1024 * 1024) return json(res, 413, { error: '사진 상한은 2 MB입니다' });
      photoStored = `wanted/${crypto.randomUUID()}-${safeName('photo.jpg')}`;
      const uploaded = await client.storage.from(VIDEO_BUCKET).upload(photoStored, parsed.buffer, { contentType: parsed.mimeType, upsert: false });
      if (uploaded.error) throw uploaded.error;
      photoUrl = client.storage.from(VIDEO_BUCKET).getPublicUrl(photoStored).data?.publicUrl || '';
    }

    const inserted = await client.from('service_wanted_persons').insert({
      national_id: nationalId,
      person_name: personName,
      reason,
      photo_url: photoUrl,
      photo_stored: photoStored
    }).select('*').single();
    if (inserted.error) throw inserted.error;
    return json(res, 200, { record: publicRecord(inserted.data, true) });
  } catch (error) {
    return json(res, 500, { error: serviceErrorMessage(error, '수배 자료를 저장하지 못했습니다') });
  }
}

module.exports = handler;
