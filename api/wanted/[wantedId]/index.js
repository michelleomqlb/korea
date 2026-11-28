const { VIDEO_BUCKET, getSupabase, json, methodNotAllowed, requireStaff, serviceErrorMessage } = require('../../_lib/service');

async function handler(req, res) {
  if (req.method !== 'DELETE') return methodNotAllowed(res, ['DELETE']);
  const session = requireStaff(req, res);
  if (!session) return;
  try {
    const client = getSupabase();
    const existing = await client.from('service_wanted_persons').select('*').eq('id', req.query.wantedId).maybeSingle();
    if (existing.error) throw existing.error;
    if (!existing.data) return json(res, 404, { error: '수배 자료를 찾을 수 없습니다' });
    if (existing.data.photo_stored) {
      const removed = await client.storage.from(VIDEO_BUCKET).remove([existing.data.photo_stored]);
      if (removed.error) throw removed.error;
    }
    const deleted = await client.from('service_wanted_persons').delete().eq('id', existing.data.id);
    if (deleted.error) throw deleted.error;
    return json(res, 200, { ok: true });
  } catch (error) {
    return json(res, 500, { error: serviceErrorMessage(error, '수배 자료를 삭제하지 못했습니다') });
  }
}

module.exports = handler;
