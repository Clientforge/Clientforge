/**
 * Requests from /g2g-lab/ send X-G2G-Staging: 1 (no team SMS/email; tagged leads/snapshots).
 */
function isG2gStagingRequest(req) {
  if (!req) return false;
  const header = req.get('x-g2g-staging');
  if (header === '1' || String(header).toLowerCase() === 'true') return true;
  if (req.body && req.body.g2gStaging === true) return true;
  return false;
}

module.exports = { isG2gStagingRequest };