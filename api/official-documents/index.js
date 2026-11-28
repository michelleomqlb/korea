const { blankFields, compactName, matchOfficialRecord } = require('../_lib/official-documents');
const { getJsonBody, getSupabase, json, methodNotAllowed, normalizeCertificateNumber, requireAdmin, serviceErrorMessage } = require('../_lib/service');

function setupError(error) {
  if (/official_document_records|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 공문 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, '공문을 처리하지 못했습니다');
}

function present(row) {
  let fills = {};
  try { fills = JSON.parse(row.fills_json || '{}'); } catch (_error) { fills = {}; }
  return {
    id: row.id,
    citizenName: row.citizen_name,
    certificateNumber: row.certificate_number,
    fills,
    updatedAt: row.updated_at
  };
}

async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const client = getSupabase();
    const admin = requireAdmin(req, res);
    if (!admin) return;
    if (req.method === 'GET') {
      const rows = await client.from('official_document_records').select('*').order('updated_at', { ascending: false });
      if (rows.error) throw rows.error;
      return json(res, 200, { fields: blankFields(), records: (rows.data || []).map(present) });
    }
    const body = await getJsonBody(req);
    const citizenName = compactName(body.citizenName);
    const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
    if (citizenName.length < 2 || certificateNumber.length < 3) return json(res, 400, { error: '성명과 주민등록번호를 입력해 주세요' });
    const fills = body.fills && typeof body.fills === 'object' ? body.fills : {};
    const allowed = new Set(blankFields().map((field) => field.id));
    const clean = {};
    Object.entries(fills).forEach(([key, value]) => {
      if (allowed.has(key)) clean[key] = String(value || '').trim();
    });
    const stamp = new Date().toISOString();
    const existingRows = await client.from('official_document_records').select('*').eq('certificate_number', certificateNumber);
    if (existingRows.error) throw existingRows.error;
    const existing = matchOfficialRecord(existingRows.data, citizenName);
    const saved = existing
      ? await client.from('official_document_records').update({ citizen_name: citizenName, fills_json: JSON.stringify(clean), updated_at: stamp }).eq('id', existing.id).select('*').single()
      : await client.from('official_document_records').insert({
        citizen_name: citizenName,
        certificate_number: certificateNumber,
        fills_json: JSON.stringify(clean),
        created_at: stamp,
        updated_at: stamp
      }).select('*').single();
    if (saved.error) throw saved.error;
    json(res, 200, { record: present(saved.data) });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
