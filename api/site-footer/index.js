const crypto = require('crypto');
const { VIDEO_BUCKET, getJsonBody, getSupabase, json, methodNotAllowed, requireAdmin, serviceErrorMessage } = require('../_lib/service');
const { readImageDataUrl } = require('../_lib/site-content');
const { saveFooterQr } = require('../_lib/site-supabase');

function imageExtension(mimeType) {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  return 'jpg';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    if (!requireAdmin(req, res)) return;
    const client = getSupabase();
    const body = await getJsonBody(req);
    if (body.action === 'image') {
      const image = readImageDataUrl(body.dataUrl);
      if (image.error) return json(res, 400, { error: image.error });
      const storedName = `site-footer/${crypto.randomUUID()}.${imageExtension(image.mimeType)}`;
      const uploaded = await client.storage.from(VIDEO_BUCKET).upload(storedName, image.buffer, { contentType: image.mimeType, upsert: false });
      if (uploaded.error) throw uploaded.error;
      const publicUrl = client.storage.from(VIDEO_BUCKET).getPublicUrl(storedName).data?.publicUrl || '';
      if (!publicUrl) return json(res, 500, { error: '사진을 올린 뒤 주소를 받지 못했습니다' });
      return json(res, 200, { url: publicUrl });
    }
    const result = await saveFooterQr(client, body);
    json(res, result.status, result.payload || { error: result.error });
  } catch (error) {
    const message = /site_footer|schema cache|does not exist|Could not find/i.test(error?.message || '')
      ? 'Supabase에서 SUPABASE_SCHEMA.sql의 사이트 내용 테이블을 먼저 실행해 주세요.'
      : serviceErrorMessage(error, '바닥글 QR 코드를 저장하지 못했습니다');
    json(res, 500, { error: message });
  }
};
