import { json, loadConfig, stripe, parseSlots, safeEq, env, isRefunded } from '../lib/util.mjs';

// Omezení počtu pokusů (hádání admin hesla): max. 20 požadavků za minutu z jedné IP.
export const config = { path: '/api/roster', rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

// Seznam zaplacených přihlášek pro trenéry. Chráněno heslem z env proměnné ADMIN_KEY.
export default async (req) => {
  const expect = (env('ADMIN_KEY') || '').trim();
  const given = (req.headers.get('x-admin-key') || '').trim();
  if (!expect || !safeEq(given, expect)) return json({ error: 'unauthorized' }, 401);

  try {
    const cfg = await loadConfig(req);
    const participants = [];
    let after;
    for (let i = 0; i < 20; i++) {
      const page = await stripe('/v1/checkout/sessions', {
        params: { limit: 100, expand: ['data.customer', 'data.payment_intent.latest_charge'], ...(after ? { starting_after: after } : {}) },
      });
      for (const s of page.data) {
        if (s.metadata?.program !== cfg.id || s.payment_status !== 'paid' || isRefunded(s)) continue;
        const c = typeof s.customer === 'object' && s.customer ? s.customer : {};
        participants.push({
          name: c.name || s.customer_details?.name || '',
          email: c.email || s.customer_details?.email || '',
          phone: c.phone || s.customer_details?.phone || '',
          amount: (s.amount_total || 0) / 100,
          created: s.created,
          slots: parseSlots(s.metadata.slots),
        });
      }
      if (!page.has_more) break;
      after = page.data[page.data.length - 1].id;
    }
    participants.sort((a, b) => a.created - b.created);
    return json({ participants });
  } catch (e) {
    console.error('roster', e.message);
    return json({ error: 'stripe' }, 502);
  }
};
