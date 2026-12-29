const crypto = require('crypto');

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  if (digits.length >= 10) return digits.slice(-10);
  return '';
}

function sessionDerivedPhone(sessionId) {
  const seed = crypto.createHash('sha256').update(String(sessionId || '')).digest('hex');
  const n = parseInt(seed.slice(0, 7), 16) % 10_000_000;
  return `404${String(n).padStart(7, '0')}`.slice(0, 10);
}

function sessionDerivedEmail(sessionId) {
  const base = (process.env.TCJ_LAB_CONTACT_EMAIL || 'g2g.lab.quote@mailinator.com').trim();
  const at = base.indexOf('@');
  if (at <= 0) {
    return `g2g+${String(sessionId || crypto.randomUUID()).slice(0, 24)}@mailinator.com`;
  }
  const local = base.slice(0, at);
  const domain = base.slice(at + 1);
  const slug = String(sessionId || crypto.randomUUID())
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 32);
  return `${local}+${slug}@${domain}`;
}

/**
 * TCJ contact for lab quotes: prefer seller lead info, else unique per sessionId.
 * @param {{ sellerContact?: { firstName?: string, email?: string, phone?: string }, sessionId?: string }} input
 */
function resolveTcjContact(input = {}) {
  const seller = input.sellerContact && typeof input.sellerContact === 'object'
    ? input.sellerContact
    : null;
  const sellerEmail = seller?.email ? String(seller.email).trim().toLowerCase() : '';
  const sellerPhone = normalizePhone(seller?.phone);
  const mode = String(process.env.TCJ_LAB_CONTACT_MODE || 'session_then_seller').toLowerCase();

  const useSeller =
    sellerEmail
    && sellerPhone.length === 10
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sellerEmail)
    && (mode === 'seller' || mode === 'session_then_seller');

  if (useSeller) {
    return {
      first_name: String(seller.firstName || 'G2G').trim().slice(0, 80) || 'G2G',
      email: sellerEmail,
      phone: sellerPhone,
      preferences: { email: true, text: false, call: false },
      source: 'seller',
    };
  }

  const sessionId = input.sessionId ? String(input.sessionId) : crypto.randomUUID();
  const fallbackPhone = normalizePhone(process.env.TCJ_LAB_CONTACT_PHONE) || sessionDerivedPhone(sessionId);

  return {
    first_name: seller?.firstName ? String(seller.firstName).trim().slice(0, 80) : 'G2G Lab',
    email: sessionDerivedEmail(sessionId),
    phone: fallbackPhone.length === 10 ? fallbackPhone : '4045550100',
    preferences: { email: true, text: false, call: false },
    source: 'session',
  };
}

module.exports = { resolveTcjContact, normalizePhone, sessionDerivedEmail };