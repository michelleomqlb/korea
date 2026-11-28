const { VIDEO_BUCKET, attachmentTooLarge, createSignedUpload, getJsonBody, getSupabase, json, methodNotAllowed, normalizeCertificateNumber, publicFile, readSession, safeName, serviceErrorMessage } = require('../_lib/service');

function storedFileName(applicationId, originalName) {
  return `priority/${applicationId}/${Date.now()}-${safeName(originalName)}`;
}

function setupError(error) {
  if (/priority_application_files|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 우선 수사 첨부 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, '파일을 처리하지 못했습니다');
}

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const client = getSupabase();
    const body = await getJsonBody(req);
    const session = readSession(req);
    const applicationId = String(body.applicationId || '');
    const application = await client.from('priority_applications').select('id, citizen_name, certificate_number, entries_json').eq('id', applicationId).maybeSingle();
    if (application.error) throw application.error;
    if (!application.data) return json(res, 404, { error: '이 신청을 찾을 수 없습니다' });
    const citizenName = String(body.citizenName || '').trim();
    const certificateNumber = normalizeCertificateNumber(body.certificateNumber);
    const ownsApplication = citizenName && certificateNumber && citizenName === application.data.citizen_name && certificateNumber === application.data.certificate_number;
    const actor = session.user
      ? { name: session.user.displayName || '직원', staff: true }
      : ownsApplication ? { name: citizenName, staff: false } : null;
    if (!actor) return json(res, 401, { error: '먼저 로그인해 주세요' });
    let entries = [];
    try { entries = JSON.parse(application.data.entries_json || '[]'); } catch (_error) { entries = []; }
    const entryId = String(body.entryId || '');
    const entryReady = body.action === 'delete' || (entryId && entries.some((entry) => entry && entry.id === entryId));
    if (!entryReady) return json(res, 400, { error: '파일을 이 메모 아래에 추가해 주세요' });

    if (body.action === 'ticket') {
      if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
      const storedName = storedFileName(applicationId, body.fileName);
      return json(res, 200, await createSignedUpload(client, storedName));
    }

    if (body.action === 'delete') {
      if (!actor.staff) return json(res, 403, { error: '관리자 권한이 필요합니다' });
      const existing = await client.from('priority_application_files').select('*').eq('id', body.fileId).eq('application_id', applicationId).maybeSingle();
      if (existing.error) throw existing.error;
      if (!existing.data) return json(res, 404, { error: '파일을 찾을 수 없습니다' });
      const removed = await client.storage.from(VIDEO_BUCKET).remove([existing.data.stored_name]);
      if (removed.error) throw removed.error;
      const deleted = await client.from('priority_application_files').delete().eq('id', existing.data.id);
      if (deleted.error) throw deleted.error;
      return json(res, 200, { ok: true });
    }

    if (body.action !== 'complete') return json(res, 400, { error: '이 파일 요청을 처리할 수 없습니다' });
    const storedName = String(body.storedName || '');
    if (!storedName.startsWith(`priority/${applicationId}/`) || storedName.includes('..')) return json(res, 400, { error: '파일 경로가 잘못되었습니다' });
    if (attachmentTooLarge(body.size)) return json(res, 413, { error: '파일당 상한은 20 MB입니다.' });
    const publicResult = client.storage.from(VIDEO_BUCKET).getPublicUrl(storedName);
    const inserted = await client.from('priority_application_files').insert({
      application_id: applicationId,
      entry_id: entryId,
      uploaded_by: actor.name,
      original_name: String(body.fileName || 'attachment').slice(0, 255),
      stored_name: storedName,
      mime_type: String(body.mimeType || 'application/octet-stream').slice(0, 255),
      size: Number(body.size),
      public_url: publicResult.data?.publicUrl || ''
    }).select('*').single();
    if (inserted.error) throw inserted.error;
    json(res, 200, { file: publicFile(inserted.data) });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
