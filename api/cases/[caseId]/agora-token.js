const { getConfig, getSupabase, json, methodNotAllowed, requireCaseAccess } = require('../../_lib/service');
const { RtcRole, RtcTokenBuilder } = require('agora-token');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const config = getConfig();
    if (!config.agoraAppId || !config.agoraAppCertificate) return json(res, 503, { error: 'Agora 환경 변수가 아직 설정되지 않았습니다' });
    const client = getSupabase();
    const access = await requireCaseAccess(req, res, client, req.query.caseId);
    if (!access) return;

    const channelName = access.caseRow.case_number || access.caseRow.id;
    const account = access.session.user ? `${access.session.user.role}-${access.session.user.id}` : `citizen-${access.caseRow.case_number || access.caseRow.id}`;
    const token = RtcTokenBuilder.buildTokenWithUserAccount(
      config.agoraAppId,
      config.agoraAppCertificate,
      channelName,
      account,
      RtcRole.PUBLISHER,
      config.agoraTokenTtlSeconds,
      config.agoraTokenTtlSeconds
    );
    json(res, 200, { appId: config.agoraAppId, channelName, uid: account, token, expiresIn: config.agoraTokenTtlSeconds });
  } catch (error) {
    json(res, 500, { error: error.message || 'Agora 토큰을 만들지 못했습니다' });
  }
};
