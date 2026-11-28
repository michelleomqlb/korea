const { getJsonBody, getSupabase, json, methodNotAllowed, serviceErrorMessage } = require('../_lib/service');

function normalizeNationalId(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const body = await getJsonBody(req);
    const nationalId = normalizeNationalId(body.nationalId);
    if (nationalId.length < 8) return json(res, 400, { error: '주민등록번호를 입력해 주세요' });
    const client = getSupabase();
    const result = await client.from('service_wanted_persons').select('*').eq('national_id', nationalId).order('created_at', { ascending: false });
    if (result.error) throw result.error;
    if (!result.data?.length) return json(res, 404, { error: '해당 자료가 없습니다' });
    return json(res, 200, {
      records: result.data.map((row) => ({
        id: row.id,
        personName: row.person_name,
        reason: row.reason,
        photoUrl: row.photo_url || ''
      }))
    });
  } catch (error) {
    return json(res, 500, { error: serviceErrorMessage(error, '수배 조회에 실패했습니다') });
  }
}

module.exports = handler;
