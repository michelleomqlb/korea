const { getJsonBody, getSupabase, json, methodNotAllowed, normalizeCaseNumber, publicFile, requireStaff, serviceErrorMessage } = require('../_lib/service');

function setupError(error) {
  if (/preset_documents|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 기본 공문 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, '기본 공문을 처리하지 못했습니다');
}

function present(row, files) {
  return {
    id: row.id,
    caseNumber: row.case_number,
    documentCase: row.document_case || '',
    documentOfficial: row.document_official || '',
    documentContent: row.document_content || '',
    updatedAt: row.updated_at,
    files: (files || []).map(publicFile)
  };
}

async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const client = getSupabase();
    const staff = await requireStaff(req, res, client);
    if (!staff) return;
    if (req.method === 'GET') {
      const presets = await client.from('preset_documents').select('*').order('updated_at', { ascending: false });
      if (presets.error) throw presets.error;
      const ids = (presets.data || []).map((row) => row.id);
      const files = ids.length
        ? await client.from('preset_document_files').select('*').in('preset_id', ids).order('created_at', { ascending: true })
        : { data: [], error: null };
      if (files.error) throw files.error;
      return json(res, 200, {
        presets: (presets.data || []).map((row) => present(row, (files.data || []).filter((file) => file.preset_id === row.id)))
      });
    }
    const body = await getJsonBody(req);
    const caseNumber = normalizeCaseNumber(body.caseNumber);
    if (!caseNumber) return json(res, 400, { error: '사건번호를 입력해 주세요' });
    const fields = {
      case_number: caseNumber,
      document_case: String(body.documentCase || '').trim(),
      document_official: String(body.documentOfficial || '').trim(),
      document_content: String(body.documentContent || '').trim(),
      updated_at: new Date().toISOString()
    };
    const existing = await client.from('preset_documents').select('id').eq('case_number', caseNumber).maybeSingle();
    if (existing.error) throw existing.error;
    const saved = existing.data
      ? await client.from('preset_documents').update(fields).eq('id', existing.data.id).select('*').single()
      : await client.from('preset_documents').insert({ ...fields, created_at: fields.updated_at }).select('*').single();
    if (saved.error) throw saved.error;
    const fileRows = await client.from('preset_document_files').select('*').eq('preset_id', saved.data.id).order('created_at', { ascending: true });
    if (fileRows.error) throw fileRows.error;
    json(res, 200, { preset: present(saved.data, fileRows.data || []) });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
