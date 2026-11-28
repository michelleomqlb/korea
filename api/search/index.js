const { json, methodNotAllowed } = require('../_lib/service');
const { searchOfficial, warmOfficialIndex } = require('../_lib/official-mirror');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const query = req.query || {};
  const q = Array.isArray(query.q) ? query.q[0] : query.q;
  if (!searchOfficial(q).ready) warmOfficialIndex();
  json(res, 200, searchOfficial(q));
};
