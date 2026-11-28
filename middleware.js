export const config = {
  matcher: ['/((?!_next|favicon.ico).*)']
};

function clientIp(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim().replace(/^::ffff:/, '');
}

function bytesToBase64Url(bytes) {
  let binary = '';
  bytes.forEach((value) => { binary += String.fromCharCode(value); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function signedInAdmin(request) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return false;
  const rawCookie = (request.headers.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('cib_service_session='));
  if (!rawCookie) return false;
  const raw = decodeURIComponent(rawCookie.slice('cib_service_session='.length));
  const splitAt = raw.lastIndexOf('.');
  if (splitAt <= 0) return false;
  const payload = raw.slice(0, splitAt);
  const signature = raw.slice(splitAt + 1);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  if (bytesToBase64Url(signed) !== signature) return false;
  try {
    const session = JSON.parse(decodeBase64Url(payload));
    return Boolean(session.expiresAt && session.expiresAt >= Math.floor(Date.now() / 1000) && session.user && session.user.role === 'admin');
  } catch (_error) {
    return false;
  }
}

async function adminCanUseBannedSite(request, pathName) {
  const adminUi = pathName === '/admin' || pathName.startsWith('/admin/') || pathName.startsWith('/public/');
  const login = request.method === 'POST' && pathName === '/api/staff/login';
  const signedIn = await signedInAdmin(request);
  return adminUi || login || (signedIn && (pathName.startsWith('/api/') || pathName.startsWith('/uploads/')));
}

export default async function middleware(request) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const ip = clientIp(request);
  if (!url || !key || !ip) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  try {
    const banned = await fetch(`${url}/rest/v1/ip_bans?ip=eq.${encodeURIComponent(ip)}&select=ip`, { headers });
    const rows = await banned.json();
    const pathName = new URL(request.url).pathname;
    if (Array.isArray(rows) && rows.length && !(await adminCanUseBannedSite(request, pathName))) {
      return new Response('<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>이용 제한</title><p style="font-family:sans-serif;padding:24px">이 웹사이트 이용이 제한되었습니다.</p></html>', {
        status: 403,
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    const isPage = request.method === 'GET' && !pathName.startsWith('/api/') && !/\.[a-z0-9]{2,5}$/i.test(pathName);
    if (!isPage) return;
    let location = '';
    try {
      const geo = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: AbortSignal.timeout(1200) });
      const data = await geo.json();
      location = [data.country, data.region, data.city].filter(Boolean).join(' ');
    } catch (_error) { location = ''; }
    await fetch(`${url}/rest/v1/ip_visits`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ ip, location, path: pathName })
    });
  } catch (_error) {
    return;
  }
}
