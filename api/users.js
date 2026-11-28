const { bcrypt, getJsonBody, getSupabase, json, methodNotAllowed, publicUser, requireAdmin, serviceErrorMessage } = require('./_lib/service');

async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
  try {
    const session = requireAdmin(req, res);
    if (!session) return;
    const client = getSupabase();

    if (req.method === 'GET') {
      const result = await client.from('service_users').select('id, username, role, display_name, created_at').order('created_at', { ascending: false });
      if (result.error) throw result.error;
      return json(res, 200, { users: (result.data || []).map(publicUser) });
    }

    const body = await getJsonBody(req);
    const displayName = String(body.displayName || '').trim();
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const role = body.role === 'admin' ? 'admin' : 'agent';
    if (!displayName || !username || password.length < 4) return json(res, 400, { error: '계정 자료를 모두 입력해 주세요. 비밀번호는 4자 이상이어야 합니다' });
    const inserted = await client.from('service_users').insert({ username, password_hash: bcrypt.hashSync(password, 10), role, display_name: displayName });
    if (inserted.error) throw inserted.error;
    json(res, 200, { ok: true });
  } catch (error) {
    json(res, 500, { error: serviceErrorMessage(error, '계정을 처리하지 못했습니다') });
  }
}

module.exports = handler;
