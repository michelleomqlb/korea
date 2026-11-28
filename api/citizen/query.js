const { ensureCaseNumber, getJsonBody, getSupabase, json, methodNotAllowed, normalizeCertificateNumber, publicCase, publicFile, serviceErrorMessage } = require('../_lib/service');

async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const body = req.method === 'GET' ? req.query : await getJsonBody(req);
    const citizenName = String(body.citizenName || '').trim();
    const certificateNumber = normalizeCertificateNumber(body.certificateNumber || body.nationalId);
    if (citizenName.length < 2 || certificateNumber.length < 3) {
      return json(res, 400, { error: '성명과 주민등록번호를 입력해 주세요' });
    }

    const client = getSupabase();
    let result = await client
      .from('service_cases')
      .select('*')
      .eq('citizen_name', citizenName)
      .eq('certificate_number', certificateNumber)
      .order('created_at', { ascending: false });
    if (result.error) throw result.error;
    if (!(result.data || []).length) {
      const caseNumber = ensureCaseNumber('');
      const birthYear = String(body.birthYear || '').trim();
      const birthMonth = String(body.birthMonth || '').trim();
      const birthDay = String(body.birthDay || '').trim();
      const birth = birthYear && birthMonth && birthDay ? `${birthYear}년 ${birthMonth}월 ${birthDay}일` : '';
      const inserted = await client.from('service_cases').insert({
        citizen_name: citizenName,
        national_id: caseNumber,
        case_number: caseNumber,
        certificate_number: certificateNumber,
        case_type: '사건 조회',
        case_title: '사건 조회 신청',
        case_summary: birth ? `생년월일: ${birth}` : '',
        status: 'pending'
      }).select('*').single();
      if (inserted.error) throw inserted.error;
      await client.from('service_messages').insert({
        case_id: inserted.data.id,
        sender_type: 'system',
        sender_name: '검찰 시스템',
        body: `국민이 사건 조회로 신청을 보냈습니다.${birth ? ` 생년월일: ${birth}.` : ''}`
      });
      result = await client
        .from('service_cases')
        .select('*')
        .eq('citizen_name', citizenName)
        .eq('certificate_number', certificateNumber)
        .order('created_at', { ascending: false });
      if (result.error) throw result.error;
    }

    const caseIds = (result.data || []).map((item) => item.id);
    let filesByCaseId = {};
    if (caseIds.length) {
      const files = await client.from('service_files').select('*').in('case_id', caseIds).order('created_at', { ascending: false });
      if (files.error) throw files.error;
      filesByCaseId = (files.data || []).reduce((groups, file) => {
        (groups[file.case_id] ||= []).push(publicFile(file));
        return groups;
      }, {});
    }
    json(res, 200, { cases: (result.data || []).map(publicCase), filesByCaseId });
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '사건 공문 조회에 실패했습니다') });
  }
}

module.exports = handler;
