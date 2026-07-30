// Email notification for captured messages via Resend.
// Inert unless RESEND_API_KEY and NOTIFY_EMAIL are set. Fire-and-forget:
// callers must never let a notify failure block the turn — messages.json
// remains the local fallback record either way.

export async function notifyByEmail(entry) {
  const key = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFY_EMAIL;
  if (!key || !to) return false;

  const payload = {
    from: process.env.NOTIFY_FROM || 'Receptionist <onboarding@resend.dev>',
    to: [to],
    subject: `New message from ${entry.name} via your receptionist`,
  };
  // if the visitor left an email address, make Reply go straight to them
  // (the From address is send-only and has no inbox)
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.contact)) payload.reply_to = entry.contact;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      text:
        `Name:     ${entry.name}\n` +
        `Contact:  ${entry.contact}\n` +
        `Received: ${entry.receivedAt}\n\n` +
        `${entry.message}\n`,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Resend ${res.status}: ${detail.slice(0, 200)}`);
  }
  const { id } = await res.json();
  console.log(`[notify] emailed message from "${entry.name}" (resend id ${id})`);
  return true;
}
