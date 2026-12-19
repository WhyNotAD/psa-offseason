// Lokální server pro test v prohlížeči: statické soubory + skutečné funkce + falešný Stripe.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const cfg = JSON.parse(readFileSync(root + 'config.json'));
cfg.noAdjacentDays = true; // test prohlížeče běží se zapnutým pravidlem sousedních dnů
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.ADMIN_KEY = 'tajne-heslo';
process.env.SESSION_SECRET = 'testovaci-tajemstvi-aspon-16-znaku';

// Stejné bezpečnostní hlavičky jako na Netlify (z netlify.toml), aby test v prohlížeči chytil porušení CSP.
const secHeaders = {};
for (const block of readFileSync(fileURLToPath(new URL('../netlify.toml', import.meta.url)), 'utf8').split('[[headers]]')) {
  if (!/for\s*=\s*"\/\*"/.test(block)) continue;
  for (const m of block.matchAll(/^\s*([A-Za-z-]+)\s*=\s*"(.*)"\s*$/gm)) if (m[1] !== 'for') secHeaders[m[1].toLowerCase()] = m[2];
}
const customers = [], sessions = [];
let seq = 1;
function parseForm(body) {
  const out = {};
  for (const pair of String(body || '').split('&').filter(Boolean)) {
    const [k, v = ''] = pair.split('=').map(decodeURIComponent);
    const keys = k.replace(/\]/g, '').split('[');
    let o = out;
    keys.forEach((key, i) => { if (i === keys.length - 1) o[key] = v; else o = o[key] ??= {}; });
  }
  return out;
}
const realFetch = globalThis.fetch;
let PORT = 0;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/config.json') return new Response(JSON.stringify(cfg));
  if (u.host !== 'api.stripe.com') return realFetch(url, init);
  const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  const p = u.pathname, q = Object.fromEntries(u.searchParams);
  if (p === '/v1/customers' && init.method === 'POST') {
    const b = parseForm(init.body);
    const c = { id: 'cus_' + seq++ + 'AB', email: b.email, name: b.name, phone: b.phone, metadata: b.metadata || {} };
    customers.push(c); return reply(c);
  }
  if (p === '/v1/customers') return reply({ data: customers.filter((c) => c.email === q.email), has_more: false });
  let m;
  if ((m = p.match(/^\/v1\/customers\/(.+)$/))) { const c = customers.find((x) => x.id === m[1]); return c ? reply(c) : reply({ error: { message: 'x' } }, 404); }
  if (p === '/v1/checkout/sessions' && init.method === 'POST') {
    const b = parseForm(init.body);
    const s = { id: 'cs_test_' + seq++ + 'XYZ', customer: b.customer, metadata: b.metadata, payment_status: 'unpaid', amount_total: (b.line_items[0].price_data ? b.line_items[0].quantity * b.line_items[0].price_data.unit_amount : (Number(Object.entries(cfg.prices).find(([, id]) => id === b.line_items[0].price)?.[0]) || 0) * cfg.price * 100), created: 1797000000 + seq, _success: b.success_url };
    s.url = `http://127.0.0.1:${PORT}/__pay?id=${s.id}`;
    sessions.push(s); return reply(s);
  }
  if (p === '/v1/checkout/sessions') {
    let list = sessions.slice();
    if (q.customer) list = list.filter((s) => s.customer === q.customer);
    const expand = [...u.searchParams.entries()].some(([k, v]) => k.startsWith('expand') && v === 'data.customer');
    list = list.map((s) => (expand ? { ...s, customer: customers.find((c) => c.id === s.customer) } : s));
    return reply({ data: list, has_more: false });
  }
  return reply({}, 404);
};

const fns = {};
for (const f of ['auth', 'me', 'checkout', 'roster', 'session']) {
  const mod = await import(`../netlify/functions/${f}.mjs`);
  for (const path of [].concat(mod.config.path)) fns[path] = mod.default;
}
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript' };

const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/__pay') {
    const s = sessions.find((x) => x.id === url.searchParams.get('id'));
    if (s) s.payment_status = 'paid';
    res.writeHead(302, { location: s ? s._success : '/' }); return res.end();
  }
  if (fns[url.pathname]) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) headers.set(k, String(v));
    const wr = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const r = await fns[url.pathname](wr);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
    const sc = r.headers.getSetCookie?.(); if (sc?.length) h['set-cookie'] = sc;
    res.writeHead(r.status, h); return res.end(Buffer.from(await r.arrayBuffer()));
  }
  if (url.pathname === '/config.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(cfg)); }
  let f = join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!f.startsWith(root) || !existsSync(f)) { res.writeHead(404); return res.end('nenalezeno'); }
  res.writeHead(200, { ...secHeaders, 'content-type': types[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
srv.listen(0, '127.0.0.1', () => { PORT = srv.address().port; console.log('PORT=' + PORT); });
