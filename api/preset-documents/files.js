const { VIDEO_BUCKET, attachmentTooLarge, createSignedUpload, getJsonBody, getSupabase, json, methodNotAllowed, publicFile, readSession, safeName, serviceErrorMessage } = require('../_lib/service');

function setupError(error) {
  if (/preset_document_files|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 기본 공문 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, '파일을 처리하지 못했습니다');
}

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const client = getSupabase();
    const body = await getJsonBody(req);
    const session = readSession(req);
    if (!session.user) return json(res, 401, { error: '먼저 로그인해 주세요' });
    const presetId = String(body.presetId || '');
    const preset = await client.from('preset_documents').select('id').eq('id', presetId).maybeSingle();
    if (preset.error) throw preset.error;
    if (!preset.data) return json(res, 404, { error: '이 기본 공문을 먼저 저장해 주세요' });

    if (body.action === 'ticket') {
      if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
      const storedName = `preset/${presetId}/${Date.now()}-${safeName(body.fileName)}`;
      return json(res, 200, await createSignedUpload(client, storedName));
    }

    if (body.action === 'delete') {
      const existing = await client.from('preset_document_files').select('*').eq('id', body.fileId).eq('preset_id', presetId).maybeSingle();
      if (existing.error) throw existing.error;
      if (!existing.data) return json(res, 404, { error: '파일을 찾을 수 없습니다' });
      const removed = await client.storage.from(VIDEO_BUCKET).remove([existing.data.stored_name]);
      if (removed.error) throw removed.error;
      const deleted = await client.from('preset_document_files').delete().eq('id', existing.data.id);
      if (deleted.error) throw deleted.error;
      return json(res, 200, { ok: true });
    }

    if (body.action !== 'complete') return json(res, 400, { error: '이 파일 요청을 처리할 수 없습니다' });
    const storedName = String(body.storedName || '');
    if (!storedName.startsWith(`preset/${presetId}/`) || storedName.includes('..')) return json(res, 400, { error: '파일 경로가 잘못되었습니다' });
    if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
    const publicResult = client.storage.from(VIDEO_BUCKET).getPublicUrl(storedName);
    const inserted = await client.from('preset_document_files').insert({
      preset_id: presetId,
      uploaded_by: session.user.displayName || '직원',
      original_name: String(body.fileName || 'attachment').slice(0, 255),
      stored_name: storedName,
      mime_type: String(body.mimeType || 'application/octet-stream').slice(0, 255),
      size: Number(body.size),
      public_url: publicResult.data?.publicUrl || '',
      kind: 'upload'
    }).select('*').single();
    if (inserted.error) throw inserted.error;
    json(res, 200, { file: publicFile(inserted.data) });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
