import { json, stripe, hashPassword, verifyPassword, sessionCookie, clearCookie, getUser, publicUser, sameOrigin } from '../lib/util.mjs';

// Omezení počtu pokusů (hádání hesel): max. 20 požadavků za minutu z jedné IP.
export const config = { path: ['/api/register', '/api/login', '/api/logout'], rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 120;

// Najde účet podle e-mailu. Ve Stripe mohou být i jiní zákazníci, bereme jen ty s naším příznakem.
async function findAccount(email) {
  const res = await stripe('/v1/customers', { params: { email, limit: 10 } });
  return res.data.find((c) => c.metadata?.psa_account === '1') || null;
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403);
  const action = new URL(req.url).pathname.split('/').pop();

  if (action === 'logout') return json({ ok: true }, 200, { 'set-cookie': clearCookie() });

  let b;
  try {
    b = await req.json();
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const email = String(b?.email || '').trim().toLowerCase();
  const password = String(b?.password || '');

  try {
    if (action === 'register') {
      const name = String(b?.name || '').trim();
      const phone = String(b?.phone || '').trim();
      if (name.length < 2 || name.length > 80) return json({ error: 'name' }, 400);
      if (!emailOk(email)) return json({ error: 'email' }, 400);
      if (phone && !/^[+0-9 ()-]{6,20}$/.test(phone)) return json({ error: 'phone' }, 400);
      if (password.length < 8 || password.length > 200) return json({ error: 'password' }, 400);
      if (await findAccount(email)) return json({ error: 'exists' }, 409);
      const c = await stripe('/v1/customers', {
        method: 'POST',
        params: { email, name, phone: phone || undefined, metadata: { psa_account: '1', pw: hashPassword(password) } },
      });
      return json({ ok: true, user: publicUser(c) }, 200, { 'set-cookie': sessionCookie(c.id) });
    }

    if (action === 'login') {
      if (!emailOk(email) || !password) return json({ error: 'credentials' }, 401);
      const c = await findAccount(email);
      const ok = verifyPassword(password, c?.metadata?.pw);
      if (!c || !ok) return json({ error: 'credentials' }, 401);
      return json({ ok: true, user: publicUser(c) }, 200, { 'set-cookie': sessionCookie(c.id) });
    }
  } catch (e) {
    console.error('auth', action, e.message);
    return json({ error: 'server' }, 502);
  }
  return json({ error: 'not_found' }, 404);
};
