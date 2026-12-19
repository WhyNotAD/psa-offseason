import { env, json, loadConfig, stripe, slotLabel, slotKey, getUser, paidSlots, sameOrigin, isClosed, hasAdjacent, refreshSession } from '../lib/util.mjs';

export const config = { path: '/api/checkout', rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403);

  const user = await getUser(req);
  if (!user) return json({ error: 'unauthorized' }, 401);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_json' }, 400);
  }

  try {
    const cfg = await loadConfig(req);
    const slots = Array.isArray(body?.slots) ? body.slots : [];
    if (!slots.length) return json({ error: 'count' }, 400);
    if (cfg.terms && body?.terms !== true) return json({ error: 'terms' }, 400);

    // Co už má účet zaplaceno: nejde koupit stejný den dvakrát ani přes maximum.
    const already = await paidSlots(user.id, cfg.id);
    const paidDates = new Set(already.map((s) => s.date));
    if (already.length + slots.length > cfg.maxSessions) return json({ error: 'max' }, 400);

    // Server si všechno ověří znovu: slot existuje, za den jen jeden.
    const seen = new Set();
    const chosen = [];
    for (const s of slots) {
      const day = cfg.days.find((d) => d.date === s?.date);
      if (!day || !day.times.includes(s?.time) || seen.has(s.date)) return json({ error: 'invalid_slot' }, 400);
      if (paidDates.has(s.date)) return json({ error: 'already_paid' }, 409);
      if (isClosed(cfg, s.date)) return json({ error: 'closed' }, 409);
      seen.add(s.date);
      chosen.push({ date: s.date, time: s.time });
    }
    chosen.sort((a, b) => (a.date < b.date ? -1 : 1));
    if (cfg.noAdjacentDays !== false && hasAdjacent([...paidDates, ...chosen.map((c) => c.date)])) return json({ error: 'adjacent' }, 409);

    const n = chosen.length;
    const origin = new URL(req.url).origin;
    const list = chosen.map(slotLabel).join(', ');

    // V ostrém režimu bere hotovou cenu „N tréninků“ (produkty ve Stripe), v testovacím ji dopočítá, protože ostré ceny v test módu neexistují.
    const live = /^(sk|rk)_live_/.test(env('STRIPE_SECRET_KEY') || '');
    const fixed = live && cfg.prices?.[String(n)];
    const line_items = fixed
      ? [{ price: fixed, quantity: 1 }]
      : [{
          quantity: n,
          price_data: {
            currency: cfg.currency,
            unit_amount: cfg.price * 100,
            product_data: { name: 'PSA Winter Program', description: list },
          },
        }];

    const session = await stripe('/v1/checkout/sessions', {
      method: 'POST',
      params: {
        mode: 'payment',
        locale: 'cs',
        customer: user.id,
        line_items,
        payment_intent_data: { description: `${cfg.title}: ${list}` },
        metadata: { program: cfg.id, slots: chosen.map(slotKey).join(','), ...(cfg.terms ? { terms: '1' } : {}) },
        success_url: `${origin}/ucet.html?paid=1`,
        cancel_url: origin + '/',
      },
    });
    return json({ url: session.url }, 200, { 'set-cookie': refreshSession(req) });
  } catch (e) {
    console.error('checkout', e.message);
    return json({ error: 'stripe' }, 502);
  }
};
