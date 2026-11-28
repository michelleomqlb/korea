const { getJsonBody, getSupabase, json, methodNotAllowed, requireAdmin, serviceErrorMessage } = require('../_lib/service');

function setupError(error) {
  if (/ip_bans|ip_visits|schema cache|does not exist|Could not find/i.test(error?.message || '')) {
    return 'Supabase에서 IP 테이블 SQL을 먼저 실행해 주세요.';
  }
  return serviceErrorMessage(error, 'IP 자료를 처리하지 못했습니다');
}

async function handler(req, res) {
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST', 'DELETE']);
  try {
    const client = getSupabase();
    const admin = requireAdmin(req, res);
    if (!admin) return;
    if (req.method === 'GET') {
      const visits = await client.from('ip_visits').select('*').order('created_at', { ascending: false }).limit(200);
      const bans = await client.from('ip_bans').select('*').order('created_at', { ascending: false });
      if (visits.error) throw visits.error;
      if (bans.error) throw bans.error;
      return json(res, 200, { visits: visits.data || [], bans: bans.data || [] });
    }
    const body = await getJsonBody(req);
    const ip = String(body.ip || '').trim();
    if (!ip) return json(res, 400, { error: 'IP를 선택해 주세요' });
    if (req.method === 'DELETE') {
      const removed = await client.from('ip_bans').delete().eq('ip', ip);
      if (removed.error) throw removed.error;
      return json(res, 200, { ok: true });
    }
    const saved = await client.from('ip_bans').upsert({ ip, created_at: new Date().toISOString() }).select('*').single();
    if (saved.error) throw saved.error;
    json(res, 200, { ban: saved.data });
  } catch (error) {
    json(res, 500, { error: setupError(error) });
  }
}

module.exports = handler;
