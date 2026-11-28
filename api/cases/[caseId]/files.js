const { VIDEO_BUCKET, attachmentTooLarge, createSignedUpload, dataUrlToBuffer, getJsonBody, getSupabase, json, methodNotAllowed, publicFile, requireCaseAccess, requireStaff, safeName, serviceErrorMessage } = require('../../_lib/service');

function storedFileName(caseId, originalName) {
  return `${caseId}/${Date.now()}-${safeName(originalName)}`;
}

async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const client = getSupabase();
    const access = await requireCaseAccess(req, res, client, req.query.caseId);
    if (!access) return;

    if (req.method === 'GET') {
      const result = await client.from('service_files').select('*').eq('case_id', req.query.caseId).order('created_at', { ascending: false });
      if (result.error) throw result.error;
      return json(res, 200, { files: (result.data || []).map(publicFile) });
    }

    const body = await getJsonBody(req);
    if (body.action === 'ticket' || body.action === 'complete' || body.action === 'delete') {
      const session = requireStaff(req, res);
      if (!session) return;
      const caseResult = await client.from('service_cases').select('id').eq('id', req.query.caseId).maybeSingle();
      if (caseResult.error) throw caseResult.error;
      if (!caseResult.data) return json(res, 404, { error: '사건을 찾을 수 없습니다' });
      if (body.action === 'ticket') {
        if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
        const storedName = storedFileName(req.query.caseId, body.fileName);
        return json(res, 200, await createSignedUpload(client, storedName));
      }
      if (body.action === 'delete') {
        const existing = await client.from('service_files').select('*').eq('id', body.fileId).eq('case_id', req.query.caseId).maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) return json(res, 404, { error: '파일을 찾을 수 없습니다' });
        const removed = await client.storage.from(VIDEO_BUCKET).remove([existing.data.stored_name]);
        if (removed.error) throw removed.error;
        const deleted = await client.from('service_files').delete().eq('id', existing.data.id);
        if (deleted.error) throw deleted.error;
        return json(res, 200, { ok: true });
      }
      const storedName = String(body.storedName || '');
      if (!storedName.startsWith(`${req.query.caseId}/`) || storedName.includes('..')) return json(res, 400, { error: '파일 경로가 잘못되었습니다' });
      if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
      const publicResult = client.storage.from(VIDEO_BUCKET).getPublicUrl(storedName);
      const inserted = await client.from('service_files').insert({
        case_id: req.query.caseId,
        uploaded_by: session.user.displayName || '직원',
        original_name: String(body.fileName || 'attachment').slice(0, 255),
        stored_name: storedName,
        mime_type: String(body.mimeType || 'application/octet-stream').slice(0, 255),
        size: Number(body.size),
        kind: 'upload',
        public_url: publicResult.data?.publicUrl || ''
      }).select('*').single();
      if (inserted.error) throw inserted.error;
      return json(res, 200, { file: publicFile(inserted.data) });
    }
    if (access.caseRow.status === 'closed') return json(res, 400, { error: '사건종결' });
    const parsed = dataUrlToBuffer(body.dataUrl);
    if (!parsed) return json(res, 400, { error: '파일 형식이 잘못되었습니다. 다시 올려 주세요' });
    if (parsed.buffer.length > 3 * 1024 * 1024) return json(res, 413, { error: '현재 첨부 파일당 상한은 3 MiB입니다. 파일을 줄인 뒤 다시 올려 주세요.' });

    const originalName = String(body.fileName || 'attachment').slice(0, 255);
    const storedName = `${req.query.caseId}/${Date.now()}-${safeName(originalName)}`;
    const uploaded = await client.storage.from(VIDEO_BUCKET).upload(storedName, parsed.buffer, { contentType: parsed.mimeType, upsert: false });
    if (uploaded.error) throw uploaded.error;
    const publicResult = client.storage.from(VIDEO_BUCKET).getPublicUrl(storedName);
    const publicUrl = publicResult.data?.publicUrl || '';
    const user = access.session.user;
    const uploadedBy = user?.displayName || access.session.citizenName || access.caseRow.citizen_name || '국민';
    const inserted = await client.from('service_files').insert({
      case_id: req.query.caseId,
      uploaded_by: uploadedBy,
      original_name: originalName,
      stored_name: storedName,
      mime_type: parsed.mimeType,
      size: parsed.buffer.length,
      kind: body.kind === 'recording' ? 'recording' : 'upload',
      public_url: publicUrl
    }).select('*').single();
    if (inserted.error) throw inserted.error;
    json(res, 200, { file: publicFile(inserted.data) });
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '파일을 처리하지 못했습니다') });
  }
}

module.exports = handler;
