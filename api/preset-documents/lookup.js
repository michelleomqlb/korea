const { getSupabase, json, methodNotAllowed, publicFile, readSession, serviceErrorMessage } = require('../_lib/service');

function setupError(error) {
  if (/preset_documents|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 기본 공문 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, '기본 공문을 읽지 못했습니다');
}

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const session = readSession(req);
    if (!session.caseId) return json(res, 401, { error: '먼저 온라인 조서에 들어가 주세요' });
    const client = getSupabase();
    const caseRow = await client.from('service_cases').select('id, case_number').eq('id', session.caseId).maybeSingle();
    if (caseRow.error) throw caseRow.error;
    if (!caseRow.data) return json(res, 404, { error: '사건을 찾을 수 없습니다' });
    const caseNumber = String(caseRow.data.case_number || '').trim().toUpperCase();
    if (!caseNumber) return json(res, 200, { preset: null });
    const preset = await client.from('preset_documents').select('*').eq('case_number', caseNumber).maybeSingle();
    if (preset.error) throw preset.error;
    if (!preset.data) return json(res, 200, { preset: null });
    const files = await client.from('preset_document_files').select('*').eq('preset_id', preset.data.id).order('created_at', { ascending: true });
    if (files.error) throw files.error;
    json(res, 200, {
      preset: {
        id: preset.data.id,
        caseNumber: preset.data.case_number,
        documentCase: preset.data.document_case || '',
        documentOfficial: preset.data.document_official || '',
        documentContent: preset.data.document_content || '',
        files: (files.data || []).map(publicFile)
      }
    });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
