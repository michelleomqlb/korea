const { ensureCaseNumber, getJsonBody, getSupabase, json, methodNotAllowed, normalizeCertificateNumber, publicCase, requireStaff, serviceErrorMessage } = require('../_lib/service');

module.exports = async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const client = getSupabase();

    if (req.method === 'POST') {
      const session = requireStaff(req, res);
      if (!session) return;
      const body = await getJsonBody(req);
      const citizenName = String(body.citizenName || '').trim();
      const caseNumber = ensureCaseNumber(body.caseNumber || body.nationalId);
      const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
      const caseType = String(body.caseType || '').trim();
      const caseTitle = String(body.caseTitle || '').trim();
      const caseSummary = String(body.caseSummary || '').trim();
      const documentCase = String(body.documentCase || '').trim();
      const documentOfficial = String(body.documentOfficial || '').trim();
      const documentContent = String(body.documentContent || '').trim();
      if (citizenName.length < 2 || caseNumber.length < 3 || certificateNumber.length < 3) return json(res, 400, { error: '성명, 주민등록번호, 사건번호를 입력해 주세요' });

      const inserted = await client.from('service_cases').insert({
        citizen_name: citizenName,
        national_id: caseNumber,
        case_number: caseNumber,
        certificate_number: certificateNumber,
        case_type: caseType,
        case_title: caseTitle,
        case_summary: caseSummary,
        document_case: documentCase,
        document_official: documentOfficial,
        document_content: documentContent,
        status: 'open',
        approved_at: new Date().toISOString()
      }).select('*').single();
      if (inserted.error) throw inserted.error;
      const caseRow = inserted.data;
      const creator = session.user?.displayName || '직원';
      await client.from('service_messages').insert({ case_id: caseRow.id, sender_type: 'system', sender_name: '검찰 시스템', body: `${creator} 님이 사건을 추가하고 온라인 신고 서비스를 승인했습니다.` });
      return json(res, 200, { case: publicCase(caseRow) });
    }

    const session = requireStaff(req, res);
    if (!session) return;
    const result = await client.from('service_cases').select('*').order('created_at', { ascending: false });
    if (result.error) throw result.error;
    json(res, 200, { cases: (result.data || []).map(publicCase) });
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '사건을 읽지 못했습니다') });
  }
};
