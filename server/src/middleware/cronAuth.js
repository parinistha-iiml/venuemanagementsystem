// Guards the outbox-processing cron endpoint. Vercel Cron automatically
// sends `Authorization: Bearer <CRON_SECRET>` on triggered requests when the
// CRON_SECRET env var is set on the project -- this just checks it matches,
// so the endpoint can't be hit by anyone who finds the URL.
export function requireCronSecret(req, res, next) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return res.status(500).json({ error: "CRON_SECRET is not configured." });
  }
  if (req.headers.authorization !== `Bearer ${expected}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
