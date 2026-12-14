// Outgoing email through Brevo's transactional email API (no extra npm package needed; uses global fetch).
// Requires BREVO_API_KEY and BREVO_SENDER_EMAIL (a sender verified in Brevo).
// In development without these settings, the message is printed to the console instead of sent.
const brevoConfigured = !!(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL);

async function sendMail({ to, subject, text }) {
  if (!brevoConfigured) {
    if (process.env.NODE_ENV === 'production') {
      throw Object.assign(new Error('Email is not configured on the server.'), { status: 503 });
    }
    console.log(`[dev-email] to=${to} subject="${subject}"\n${text}`);
    return;
  }
  let r;
  try {
    r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        sender: { name: process.env.BREVO_SENDER_NAME || 'UGNAY', email: process.env.BREVO_SENDER_EMAIL },
        to: [{ email: to }],
        subject,
        textContent: text
      })
    });
  } catch (e) {
    r = null;
  }
  if (!r || !r.ok) {
    console.error('[brevo] send failed:', r ? r.status : 'network error');
    throw Object.assign(new Error('Could not send the reset email. Please try again.'), { status: 502 });
  }
}

module.exports = { sendMail, brevoConfigured };