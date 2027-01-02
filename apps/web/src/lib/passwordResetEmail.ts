import { Resend } from 'resend';

export const DEFAULT_EMAIL_FROM = 'Raivstream <no-reply@raivstream.com>';

/** `disabled` means this server has no email key and may not fall back to printing the link. */
export type EmailMode = 'email' | 'print-link' | 'disabled';

export function emailMode(): EmailMode {
  if (process.env.RESEND_API_KEY?.trim()) return 'email';
  // Only `next dev` prints the link. A built server never does, whatever it is called.
  return process.env.NODE_ENV === 'development' ? 'print-link' : 'disabled';
}

export function emailFrom(): string {
  return process.env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM;
}

/** Provider messages can quote addresses or links, and neither belongs in the log. */
function safeForLog(text: unknown): string {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '[email]')
    .slice(0, 300);
}

/** Resolves to true only when the provider accepted the message. Never throws. */
export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<boolean> {
  if (emailMode() === 'print-link') {
    console.info(`[auth] Password reset link (development only): ${resetUrl}`);
    return true;
  }

  try {
    const resend = new Resend(process.env.RESEND_API_KEY?.trim());
    // Resend reports a refused message in `error`; it does not throw.
    const { data, error } = await resend.emails.send({
      from: emailFrom(),
      to,
      subject: 'Reset your Raivstream password',
      html: `
            <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#0a1628;color:#e2e8f0;border-radius:12px">
              <h2 style="margin:0 0 16px;font-size:22px;color:#fff">Reset your password</h2>
              <p style="margin:0 0 24px;color:#94a3b8">We received a request to reset your Raivstream password. Click the button below to choose a new one.</p>
              <a href="${resetUrl}" style="background:#7c3aed;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600">Reset password</a>
              <p style="margin:24px 0 0;color:#64748b;font-size:13px">This link expires in 1 hour. If you didn't request this, you can safely ignore this email.</p>
            </div>
          `,
    });
    if (!error && data?.id) return true;
    console.error(`[auth] Password reset email refused: ${safeForLog(error?.name ?? 'no message id')} ${safeForLog(error?.message)}`.trim());
  } catch (err) {
    console.error(`[auth] Password reset email failed: ${safeForLog(err instanceof Error ? err.message : err)}`);
  }
  return false;
}
