import { json, loadConfig, getUser, paidSlots, refreshSession } from '../lib/util.mjs';

export const config = { path: '/api/me' };

// Kdo jsem a co mám zaplaceno. Bez přihlášení 401.
export default async (req) => {
  const user = await getUser(req);
  if (!user) return json({ error: 'unauthorized' }, 401);
  try {
    const cfg = await loadConfig(req);
    const slots = await paidSlots(user.id, cfg.id);
    return json({ user, slots, count: slots.length, total: slots.length * cfg.price, max: cfg.maxSessions }, 200, { 'set-cookie': refreshSession(req) });
  } catch (e) {
    console.error('me', e.message);
    return json({ error: 'server' }, 502);
  }
};
