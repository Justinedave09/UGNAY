// Phone line-type check (Twilio Lookup). Blocks virtual, VoIP and burner numbers at registration.
// No SMS codes are sent or verified anywhere in the app. Requires Node 18+ (global fetch).
const isProd = process.env.NODE_ENV === 'production';
const TW = {
  sid: process.env.TWILIO_ACCOUNT_SID,
  token: process.env.TWILIO_AUTH_TOKEN
};
const twilioAuth = () => 'Basic ' + Buffer.from(`${TW.sid}:${TW.token}`).toString('base64');

// Virtual, VoIP and burner lines are refused. Twilio types: fixedVoip, nonFixedVoip, voicemail, pager.
const BLOCKED_LINE_TYPES = new Set(['fixedVoip', 'nonFixedVoip', 'voip', 'voicemail', 'pager']);

// Fails closed in production when the lookup service is not configured, unless PHONE_LOOKUP_REQUIRED=false.
async function checkPhoneLine(e164) {
  if (!TW.sid || !TW.token) {
    if (isProd && process.env.PHONE_LOOKUP_REQUIRED !== 'false') {
      throw Object.assign(new Error('Phone verification is not configured'), { status: 503 });
    }
    return { ok: true, type: 'unchecked' };
  }
  let r;
  try {
    r = await fetch(
      `https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(e164)}?Fields=line_type_intelligence`,
      { headers: { Authorization: twilioAuth() } }
    );
  } catch (e) {
    r = null;
  }
  if (r && r.status === 404) return { ok: false, reason: 'That phone number is not valid' };
  if (!r || !r.ok) {
    throw Object.assign(new Error('Could not verify this number right now. Please try again.'), { status: 502 });
  }
  const data = await r.json();
  const type = data?.line_type_intelligence?.type || 'unknown';
  if (BLOCKED_LINE_TYPES.has(type)) {
    return { ok: false, reason: 'Virtual, VoIP, and burner numbers cannot be used. Please use a mobile or landline number.' };
  }
  return { ok: true, type };
}

module.exports = { checkPhoneLine };