// Input validation for registration, login and password reset.

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net',
  'guerrillamail.org', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la', 'tempmail.com',
  'temp-mail.org', 'temp-mail.io', 'tempmailo.com', 'throwawaymail.com', 'yopmail.com', 'yopmail.net',
  'trashmail.com', 'getnada.com', 'maildrop.cc', 'dispostable.com', 'fakeinbox.com', 'mailnesia.com',
  'mintemail.com', 'emailondeck.com', 'tempail.com', 'moakt.com', 'mailcatch.com', 'spamgourmet.com',
  'mytemp.email', 'burnermail.io', 'mohmal.com', 'inboxkitten.com', 'tempinbox.com'
]);

const PASSWORD_RULES = {
  length: /.{8,}/,
  upper: /[A-Z]/,
  lower: /[a-z]/,
  number: /[0-9]/,
  special: /[!@#$%^&*]/
};

function passwordChecks(pw = '') {
  return Object.fromEntries(Object.entries(PASSWORD_RULES).map(([k, re]) => [k, re.test(pw)]));
}

function passwordError(pw = '') {
  const c = passwordChecks(pw);
  if (Object.values(c).every(Boolean)) return null;
  return 'Password must have at least 8 characters, an uppercase letter, a lowercase letter, a number, and one of !@#$%^&*';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeEmail(email = '') {
  return String(email).trim().toLowerCase();
}

// Blocks a disposable domain and any of its subdomains (e.g. x.mailinator.com).
function emailError(email) {
  if (!EMAIL_RE.test(email)) return 'Enter a valid email address';
  const parts = email.split('@')[1].split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (DISPOSABLE_DOMAINS.has(parts.slice(i).join('.'))) {
      return 'Disposable or temporary email addresses are not allowed';
    }
  }
  return null;
}

// Returns E.164 (+<country><number>, max 15 digits) or null.
// Accepts "+63 917 123 4567", "00639171234567", "09171234567" (PH local), "639171234567".
function normalizePhone(input = '') {
  let s = String(input).replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^09\d{9}$/.test(s)) s = '+63' + s.slice(1);
  else if (/^63\d{10}$/.test(s)) s = '+' + s;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  return s;
}

function identifierKind(id = '') {
  return String(id).includes('@') ? 'email' : 'phone';
}

module.exports = {
  passwordChecks, passwordError, normalizeEmail, emailError,
  normalizePhone, identifierKind, DISPOSABLE_DOMAINS
};