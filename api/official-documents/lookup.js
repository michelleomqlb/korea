const { citizenIdentity, compactName, matchOfficialRecord, publicFiles } = require('../_lib/official-documents');
const { getJsonBody, getSupabase, json, methodNotAllowed, normalizeCertificateNumber, serviceErrorMessage } = require('../_lib/service');

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const body = await getJsonBody(req);
    if (body.birthYear || body.birthMonth || body.birthDay || body.uniqueIdentity) {
      if (body.uniqueIdentity !== true && body.uniqueIdentity !== 'true') return json(res, 200, { error: '고유식별정보를 선택해 주세요' });
      const checked = citizenIdentity(body);
      if (checked.error) return json(res, 200, { error: checked.error });
      return json(res, 200, { files: publicFiles(checked.identity) });
    }
    const citizenName = compactName(body.citizenName);
    const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
    if (!citizenName || !certificateNumber) return json(res, 200, { error: '해당 자료가 없습니다' });
    const client = getSupabase();
    const rows = await client.from('official_document_records').select('*').eq('certificate_number', certificateNumber);
    if (rows.error) throw rows.error;
    const row = matchOfficialRecord(rows.data, citizenName);
    if (!row) return json(res, 200, { error: '해당 자료가 없습니다' });
    json(res, 200, { files: publicFiles(row) });
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '공문 조회에 실패했습니다') });
  }
}

module.exports = handler;
