// Authentication routes: email or phone registration/login, Google OAuth, and password reset by email link.
// No OTP codes anywhere. Phone-only accounts have no email, so they cannot use password reset.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const v = require('./validators');
const sms = require('./sms');
const mailer = require('./mailer');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-insecure-secret';
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const RESET_TTL_MS = 30 * 60 * 1000;
const ROLES = ['Resident', 'Responder', 'Admin'];
const router = express.Router();

const GOOGLE = {
  id: process.env.GOOGLE_CLIENT_ID,
  secret: process.env.GOOGLE_CLIENT_SECRET,
  redirect: process.env.GOOGLE_REDIRECT_URI
};
const googleEnabled = !!(GOOGLE.id && GOOGLE.secret && GOOGLE.redirect);

async function ensureAuthSchema() {
  await pool.query(`
    ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone  ON users(phone) WHERE phone IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
    CREATE TABLE IF NOT EXISTS password_resets (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash  TEXT NOT NULL UNIQUE,
      expires_at  TIMESTAMPTZ NOT NULL,
      used_at     TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });

function sendErr(res, e) {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error('[auth]', e);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

function sign(user) {
  return jwt.sign({ id: user.id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
}

const publicUser = u => ({ id: u.id, email: u.email, phone: u.phone, name: u.name, role: u.role });
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

router.get('/config', (req, res) => res.json({ google: googleEnabled }));

/* ---------- Registration (accounts are active immediately) ---------- */
router.post('/register', async (req, res) => {
  const { identifier, password, name, role, dpaConsent, emailOptin } = req.body || {};
  if (!identifier || !password || !name || !role) return fail(res, 400, 'Missing fields');
  if (!dpaConsent) return fail(res, 400, 'DPA consent is required');
  if (!ROLES.includes(role)) return fail(res, 400, 'Invalid role');
  const displayName = String(name).trim().slice(0, 100);
  if (!displayName) return fail(res, 400, 'Name is required');
  const pwErr = v.passwordError(password);
  if (pwErr) return fail(res, 400, pwErr);

  const id = String(identifier).trim();
  try {
    const hash = await bcrypt.hash(password, 10);

    if (v.identifierKind(id) === 'email') {
      const email = v.normalizeEmail(id);
      const emailErr = v.emailError(email);
      if (emailErr) return fail(res, 400, emailErr);
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, name, role, dpa_consent, email_optin, phone_verified)
         VALUES ($1, $2, $3, $4, TRUE, $5, FALSE) RETURNING id, email, phone, name, role`,
        [email, hash, displayName, role, !!emailOptin]
      );
      return res.json({ token: sign(rows[0]), user: publicUser(rows[0]) });
    }

    const phone = v.normalizePhone(id);
    if (!phone) return fail(res, 400, 'Enter a phone number in international format, e.g. +63 917 123 4567');
    const line = await sms.checkPhoneLine(phone);
    if (!line.ok) return fail(res, 400, line.reason);

    const { rows } = await pool.query(
      `INSERT INTO users (phone, password_hash, name, role, dpa_consent, email_optin, phone_verified)
       VALUES ($1, $2, $3, $4, TRUE, $5, FALSE) RETURNING id, email, phone, name, role`,
      [phone, hash, displayName, role, false]
    );
    return res.json({ token: sign(rows[0]), user: publicUser(rows[0]) });
  } catch (e) {
    if (e.code === '23505') return fail(res, 409, 'This email or phone number is already registered');
    sendErr(res, e);
  }
});

/* ---------- Login ---------- */
router.post('/login', async (req, res) => {
  const { identifier, password } = req.body || {};
  if (!identifier || !password) return fail(res, 400, 'Missing credentials');
  const id = String(identifier).trim();
  const kind = v.identifierKind(id);
  const key = kind === 'email' ? v.normalizeEmail(id) : v.normalizePhone(id);
  const badLogin = () => fail(res, 401, 'Incorrect email/phone or password');
  if (!key) return badLogin();
  try {
    const { rows } = await pool.query(
      kind === 'email' ? 'SELECT * FROM users WHERE email = $1' : 'SELECT * FROM users WHERE phone = $1',
      [key]
    );
    const u = rows[0];
    if (!u) return badLogin();
    if (!u.password_hash) return fail(res, 401, 'This account uses Continue with Google');
    if (!(await bcrypt.compare(password, u.password_hash))) return badLogin();
    if (u.account_status !== 'ACTIVE') return fail(res, 403, 'This account is not active');
    await pool.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [u.id]);
    res.json({ token: sign(u), user: publicUser(u) });
  } catch (e) { sendErr(res, e); }
});

/* ---------- Password reset by email link (Brevo) ---------- */
router.post('/reset/request', async (req, res) => {
  const generic = { ok: true, message: 'If an account exists for this email, a reset link has been sent.' };
  const raw = String(req.body?.email || '').trim();
  if (!raw || v.identifierKind(raw) !== 'email') return res.json(generic);
  try {
    const email = v.normalizeEmail(raw);
    const { rows } = await pool.query('SELECT id, email FROM users WHERE email = $1', [email]);
    if (!rows[0]) return res.json(generic);

    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [rows[0].id]);
    await pool.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
      [rows[0].id, sha256(token), new Date(Date.now() + RESET_TTL_MS)]
    );
    await mailer.sendMail({
      to: email,
      subject: 'Reset your UGNAY password',
      text: `We received a request to reset your UGNAY password.\n\nSet a new password here (valid for 30 minutes):\n${APP_URL}/#reset_token=${token}\n\nIf you did not request this, you can ignore this email.`
    });
    res.json(generic);
  } catch (e) { sendErr(res, e); }
});

router.post('/reset/confirm', async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword) return fail(res, 400, 'Missing fields');
  const pwErr = v.passwordError(newPassword);
  if (pwErr) return fail(res, 400, pwErr);
  try {
    const { rows } = await pool.query(
      `SELECT id, user_id FROM password_resets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()`,
      [sha256(String(token))]
    );
    if (!rows[0]) return fail(res, 400, 'This reset link is invalid or has expired. Request a new one.');
    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, rows[0].user_id]);
    await pool.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [rows[0].user_id]);
    res.json({ ok: true });
  } catch (e) { sendErr(res, e); }
});

/* ---------- Google OAuth ---------- */
router.get('/google/start', (req, res) => {
  if (!googleEnabled) return res.status(503).send('Google sign-in is not configured');
  const mode = req.query.mode === 'register' ? 'register' : 'login';
  const role = ROLES.includes(req.query.role) ? req.query.role : 'Resident';
  if (mode === 'register' && req.query.dpa !== '1') {
    return res.redirect('/#oauth_error=' + encodeURIComponent('Consent to the Data Privacy Act first'));
  }
  const state = jwt.sign(
    { purpose: 'google-state', mode, role, dpa: mode === 'register', nonce: crypto.randomBytes(8).toString('hex') },
    JWT_SECRET, { expiresIn: '10m' }
  );
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: GOOGLE.id,
    redirect_uri: GOOGLE.redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  }).toString();
  res.redirect(url.toString());
});

router.get('/google/callback', async (req, res) => {
  const back = fragment => res.redirect('/#' + fragment);
  const errorTo = msg => back('oauth_error=' + encodeURIComponent(msg));
  try {
    if (req.query.error) return errorTo('Google sign-in was cancelled');
    const st = jwt.verify(String(req.query.state || ''), JWT_SECRET);
    if (st.purpose !== 'google-state') throw new Error('bad state');

    const tr = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code || ''),
        client_id: GOOGLE.id,
        client_secret: GOOGLE.secret,
        redirect_uri: GOOGLE.redirect,
        grant_type: 'authorization_code'
      })
    });
    if (!tr.ok) throw new Error('token exchange failed');
    const { access_token } = await tr.json();

    const ui = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    if (!ui.ok) throw new Error('userinfo failed');
    const g = await ui.json();
    if (!g.sub || !g.email || !g.email_verified) return errorTo('Your Google email must be verified');

    const email = v.normalizeEmail(g.email);
    let u = (await pool.query('SELECT * FROM users WHERE google_sub = $1', [g.sub])).rows[0];
    if (!u) u = (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0];

    if (u) {
      if (!u.google_sub) await pool.query('UPDATE users SET google_sub = $1 WHERE id = $2', [g.sub, u.id]);
    } else {
      if (st.mode !== 'register') return errorTo('No account for this Google email. Please register first.');
      if (!st.dpa) return errorTo('Consent to the Data Privacy Act first');
      const emailErr = v.emailError(email);
      if (emailErr) return errorTo(emailErr);
      const ins = await pool.query(
        `INSERT INTO users (email, name, role, dpa_consent, email_optin, google_sub, phone_verified)
         VALUES ($1, $2, $3, TRUE, FALSE, $4, FALSE) RETURNING *`,
        [email, String(g.name || email).slice(0, 100), st.role, g.sub]
      );
      u = ins.rows[0];
    }
    if (u.account_status !== 'ACTIVE') return errorTo('This account is not active');
    back('oauth_token=' + encodeURIComponent(sign(u)));
  } catch (e) {
    console.error('[google]', e.message);
    errorTo('Google sign-in failed. Please try again.');
  }
});

module.exports = { router, ensureAuthSchema };