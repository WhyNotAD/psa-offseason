import { json, clearCookie, refreshSession, sameOrigin } from '../lib/util.mjs';

export const config = { path: '/api/keepalive' };

// Prodlouží přihlášení, dokud je člověk na stránce aktivní. Po 10 minutách nečinnosti už cookie neplatí.
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403);
  const cookie = refreshSession(req);
  return cookie ? json({ ok: true }, 200, { 'set-cookie': cookie }) : json({ error: 'unauthorized' }, 401, { 'set-cookie': clearCookie() });
};
