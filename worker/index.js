const BASE_HEADERS = {
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
  'Access-Control-Allow-Headers': 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function jsonResponse(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

async function handleSendOtp(request, env) {
  const method = request.method;

  if (method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: BASE_HEADERS });
  }

  if (method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    let body;
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const { email, amount, recipientName, otpCode, transactionId } = (body && typeof body === 'object') ? body : {};

    if (!email || !otpCode) {
      return jsonResponse({ error: 'Missing required parameters (email, otpCode).' }, 400);
    }

    const RESEND_API_KEY = env?.RESEND_API_KEY;
    if (!RESEND_API_KEY) {
      console.error('[send-otp api] RESEND_API_KEY environment variable is not set.');
      return jsonResponse({ error: 'Email service not configured. Contact support.' }, 500);
    }

    const formattedAmount = amount ? `$${parseFloat(amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : 'transfer';
    const targetRecipient = recipientName || 'Recipient';

    const emailHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FINORA Security Code</title>
</head>
<body style="margin:0;padding:0;background-color:#0B0B0B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#0B0B0B;padding:40px 10px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#141414;border:1px solid #262626;border-radius:24px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.8);">

          <!-- Lime Accent Line -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#CAFF33 0%,#769E0C 100%);"></td>
          </tr>

          <!-- Header -->
          <tr>
            <td style="padding:32px 32px 20px 32px;text-align:center;">
              <span style="color:#FFFFFF;font-size:24px;font-weight:700;letter-spacing:-0.5px;">FINORA</span><span style="color:#CAFF33;font-size:24px;font-weight:700;">.</span>
            </td>
          </tr>

          <!-- Divider -->
          <tr>
            <td style="padding:0 32px;">
              <div style="height:1px;background-color:#222222;width:100%;"></div>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px;text-align:center;">
              <h1 style="color:#FFFFFF;font-size:20px;font-weight:700;margin:0 0 10px 0;">
                Transaction Security Authorization
              </h1>
              <p style="color:#999999;font-size:14px;line-height:22px;margin:0 0 6px 0;">
                A transfer of <strong style="color:#CAFF33;">${formattedAmount}</strong> to <strong style="color:#CCCCCC;">${targetRecipient}</strong> has been initiated.
              </p>
              <p style="color:#999999;font-size:14px;line-height:22px;margin:0 0 28px 0;">
                Use the one-time code below to authorize this transaction. It expires in <strong style="color:#CCCCCC;">5 minutes</strong>.
              </p>

              <!-- OTP Box -->
              <table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto 28px auto;">
                <tr>
                  <td style="background-color:#1E1E1E;border:2px dashed #CAFF33;border-radius:16px;padding:20px 36px;text-align:center;">
                    <span style="color:#CAFF33;font-size:36px;font-weight:800;letter-spacing:10px;font-family:Courier,monospace,sans-serif;display:block;">
                      ${otpCode}
                    </span>
                  </td>
                </tr>
              </table>

              <p style="color:#666666;font-size:12px;line-height:18px;margin:0;">
                Never share this authorization code with anyone. Finora staff will never ask for your code.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#0E0E0E;padding:20px 32px;text-align:center;border-top:1px solid #1E1E1E;">
              <p style="color:#555555;font-size:11px;margin:0 0 4px 0;">
                This email was sent automatically by FINORA Financial Systems.
              </p>
              <p style="color:#444444;font-size:11px;margin:0;">
                &copy; 2026 Finora Inc. All rights reserved. &bull; 100 Financial Plaza, New York, NY
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Finora <noreply@finoraglobalvest.org>',
        to: [email],
        reply_to: 'finoraonlineglobalvest@gmail.com',
        subject: `FINORA Security Code: ${otpCode}`,
        html: emailHtml,
      }),
    });

    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (resp.status >= 400) {
      console.error('[send-otp api] Resend API error:', resp.status, data);
      return jsonResponse({ error: data?.message || 'Failed to dispatch email via Resend.' }, resp.status);
    }

    const emailDomain = String(email).includes('@') ? String(email).split('@')[1] : 'unknown';
    console.log('[send-otp api] Dispatched via Resend:', { id: data?.id, toDomain: emailDomain, transactionId });

    return jsonResponse({
      success: true,
      message: 'OTP email dispatched successfully.',
      id: data?.id,
      transactionId,
    }, 200);
  } catch (error) {
    console.error('[send-otp api] Internal error:', error);
    return jsonResponse({ error: error.message || 'Internal server error.' }, 500);
  }
}

export default {
  /**
   * Cloudflare Worker entrypoint handling /api/* endpoints and delegating SPA routes to static assets.
   */
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/send-otp') {
      return handleSendOtp(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found' }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};
