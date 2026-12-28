// Lokální test funkcí s falešným (stavovým) Stripe. Spuštění: node test/run.mjs
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

const cfg = JSON.parse(readFileSync(new URL('../public/config.json', import.meta.url)));
const liveCutoffHour = cfg.cutoffHour;
cfg.cutoffHour = 24; // testy uzávěrky běží s půlnoční uzávěrkou; ostrý config ji nemá
cfg.noAdjacentDays = true; // v ostrém configu je pravidlo sousedních dnů vypnuté, tady ho testujeme zapnuté
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.ADMIN_KEY = 'tajne-heslo';
process.env.SESSION_SECRET = 'testovaci-tajemstvi-aspon-16-znaku';

/* ---- falešný Stripe ---- */
const customers = [];
const sessions = [];
let seq = 1;
function parseForm(body) {
  const out = {};
  for (const pair of String(body || '').split('&').filter(Boolean)) {
    const [k, v = ''] = pair.split('=').map(decodeURIComponent);
    const keys = k.replace(/\]/g, '').split('[');
    let o = out;
    keys.forEach((key, i) => {
      if (i === keys.length - 1) o[key] = v;
      else o = o[key] ??= {};
    });
  }
  return out;
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/config.json') return new Response(JSON.stringify(cfg));
  if (u.host !== 'api.stripe.com') return new Response('{}', { status: 404 });
  const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  const p = u.pathname;
  const q = Object.fromEntries(u.searchParams);
  if (init.headers?.Authorization !== 'Bearer ' + process.env.STRIPE_SECRET_KEY) return reply({ error: { message: 'auth' } }, 401);
  if (p === '/v1/customers' && init.method === 'POST') {
    const b = parseForm(init.body);
    const c = { id: 'cus_' + seq++ + 'AB', email: b.email, name: b.name, phone: b.phone, metadata: b.metadata || {} };
    customers.push(c);
    return reply(c);
  }
  if (p === '/v1/customers') return reply({ data: customers.filter((c) => c.email === q.email), has_more: false });
  let m;
  if ((m = p.match(/^\/v1\/customers\/(.+)$/))) {
    const c = customers.find((x) => x.id === m[1]);
    return c ? reply(c) : reply({ error: { message: 'no such customer' } }, 404);
  }
  if (p === '/v1/checkout/sessions' && init.method === 'POST') {
    const b = parseForm(init.body);
    const s = { id: 'cs_test_' + seq++ + 'XYZ', url: 'https://checkout.stripe.com/c/pay/x', customer: b.customer, metadata: b.metadata, payment_status: 'unpaid', amount_total: (b.line_items[0].price_data ? b.line_items[0].quantity * b.line_items[0].price_data.unit_amount : (Number(Object.entries(cfg.prices).find(([, id]) => id === b.line_items[0].price)?.[0]) || 0) * cfg.price * 100), created: 1797000000 + seq, _req: b };
    sessions.push(s);
    return reply(s);
  }
  if (p === '/v1/checkout/sessions') {
    let list = sessions.slice();
    if (q.customer) list = list.filter((s) => s.customer === q.customer);
    const exp = [...u.searchParams.entries()].filter(([k]) => k.startsWith('expand')).map(([, v]) => v);
    list = list.map((s) => {
      const o = { ...s };
      if (exp.includes('data.customer')) o.customer = customers.find((c) => c.id === s.customer);
      if (exp.includes('data.payment_intent.latest_charge')) o.payment_intent = { latest_charge: { amount: s.amount_total, amount_refunded: s._refunded || 0, refunded: (s._refunded || 0) >= s.amount_total } };
      return o;
    });
    return reply({ data: list, has_more: false });
  }
  return reply({}, 404);
};

const auth = (await import('../netlify/functions/auth.mjs')).default;
const me = (await import('../netlify/functions/me.mjs')).default;
const checkout = (await import('../netlify/functions/checkout.mjs')).default;
const roster = (await import('../netlify/functions/roster.mjs')).default;
const keepalive = (await import('../netlify/functions/session.mjs')).default;
const util = await import('../netlify/lib/util.mjs');
util.__setClock(() => Date.parse('2026-12-10T10:00:00Z'));

let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
const call = (fn, path, body, cookie, method = 'POST', extra = {}) =>
  fn(new Request('https://site.test' + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { ...(cookie ? { cookie } : {}), ...extra } }));
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

/* ---- registrace a login ---- */
let r = await call(auth, '/api/register', { name: 'Honza Novák', email: 'Honza@X.cz', phone: '+420 777 111 222', password: 'heslo1234' });
let d = await r.json();
ok(r.status === 200 && d.user.email === 'honza@x.cz', 'registrace vytvoří účet (e-mail malými písmeny)');
ok(/HttpOnly/.test(r.headers.get('set-cookie')) && /Secure/.test(r.headers.get('set-cookie')), 'cookie je HttpOnly + Secure');
const c1 = cookieOf(r);
ok(customers[0].metadata.psa_account === '1' && customers[0].metadata.pw.startsWith('s1$') && !customers[0].metadata.pw.includes('heslo1234'), 'heslo je uložené jen jako hash');
r = await call(auth, '/api/register', { name: 'Honza Novák', email: 'honza@x.cz', phone: '', password: 'jineheslo1' });
ok(r.status === 409, 'stejný e-mail podruhé: odmítnuto');
r = await call(auth, '/api/register', { name: 'A', email: 'x', password: '1' });
ok(r.status === 400, 'špatný vstup: odmítnuto');
r = await call(auth, '/api/register', { name: 'Ok Jméno', email: 'a@b.cz', password: 'krátké' });
ok(r.status === 400, 'krátké heslo: odmítnuto');
customers.push({ id: 'cus_cizi', email: 'klient@x.cz', name: 'Cizí zákazník', metadata: {} });
r = await call(auth, '/api/register', { name: 'Klient Nový', email: 'klient@x.cz', phone: '', password: 'heslo1234' });
ok(r.status === 200, 'existující Stripe zákazník bez účtu nebrání registraci');
r = await call(auth, '/api/login', { email: 'honza@x.cz', password: 'spatne-heslo' });
ok(r.status === 401, 'špatné heslo: 401');
r = await call(auth, '/api/login', { email: 'neexistuje@x.cz', password: 'heslo1234' });
ok(r.status === 401, 'neznámý e-mail: 401');
r = await call(auth, '/api/login', { email: ' HONZA@x.cz ', password: 'heslo1234' });
ok(r.status === 200, 'login s correct heslem funguje');
const cookie = cookieOf(r);
r = await call(auth, '/api/login', { email: 'honza@x.cz', password: 'heslo1234' }, null, 'POST', { origin: 'https://evil.test' });
ok(r.status === 403, 'POST z cizího webu: odmítnuto');

/* ---- me ---- */
r = await call(me, '/api/me', null, null, 'GET');
ok(r.status === 401, '/api/me bez přihlášení: 401');
r = await call(me, '/api/me', null, 'psa_session=podvrzene.cookie', 'GET');
ok(r.status === 401, 'podvržená cookie: 401');
r = await call(me, '/api/me', null, cookie, 'GET');
d = await r.json();
ok(r.status === 200 && d.user.name === 'Honza Novák' && d.count === 0, '/api/me po loginu: prázdný přehled');

/* ---- přihlášení vyprší po 10 minutách nečinnosti ---- */
ok(/Max-Age=600(;|$)/.test(r.headers.get('set-cookie') || ''), '/api/me posune cookie (platí 10 minut od poslední aktivity)');
const t0 = Date.now();
const at = (min) => util.__setSessionClock(() => t0 + min * 60000);
at(9);
r = await call(me, '/api/me', null, cookie, 'GET');
ok(r.status === 200, 'po 9 minutách nečinnosti je přihlášení pořád platné');
r = await call(keepalive, '/api/keepalive', null, cookie);
ok(r.status === 200 && /Max-Age=600/.test(r.headers.get('set-cookie')), 'keepalive v 9. minutě přihlášení prodlouží');
const ck9 = cookieOf(r);
at(18);
r = await call(me, '/api/me', null, ck9, 'GET');
ok(r.status === 200, 'prodloužené přihlášení platí i v 18. minutě (9 min od poslední aktivity)');
r = await call(me, '/api/me', null, cookie, 'GET');
ok(r.status === 401, 'původní cookie bez prodloužení je v 18. minutě mrtvá');
at(19.5);
r = await call(me, '/api/me', null, ck9, 'GET');
ok(r.status === 401, 'po 10 minutách bez aktivity: 401');
r = await call(keepalive, '/api/keepalive', null, ck9);
ok(r.status === 401 && /Max-Age=0/.test(r.headers.get('set-cookie')), 'keepalive po vypršení: 401 a smaže cookie');
r = await call(keepalive, '/api/keepalive', null, null);
ok(r.status === 401, 'keepalive bez přihlášení: 401');
r = await call(keepalive, '/api/keepalive', null, ck9, 'POST', { origin: 'https://evil.test' });
ok(r.status === 403, 'keepalive z cizího webu: odmítnuto');
let ck = cookie, k = 1;
for (; k <= 200; k++) {
  at(k * 9);
  const rr = await call(keepalive, '/api/keepalive', null, ck);
  if (rr.status !== 200) break;
  ck = cookieOf(rr);
}
ok(k === 161, 'průběžně prodlužované přihlášení skončí nejpozději po 24 hodinách (skončilo po ' + (k - 1) * 9 + ' min)');
util.__setSessionClock();
{
  const payload = Buffer.from(JSON.stringify({ c: customers[0].id, e: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url');
  const sig = createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
  r = await call(me, '/api/me', null, 'psa_session=' + payload + '.' + sig, 'GET');
  ok(r.status === 401, 'starý formát cookie (bez času aktivity) už neplatí');
}
r = await call(me, '/api/me', null, cookie, 'GET');
ok(r.status === 200, 'po návratu hodin je původní přihlášení zase platné (test nic nerozbil)');

/* ---- stránky a hlavičky ---- */
for (const f of ['index', 'ucet', 'admin', 'login']) {
  ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(readFileSync(new URL(`../public/${f}.html`, import.meta.url), 'utf8')), `${f}.html nemá inline skript (CSP script-src 'self')`);
}
{
  const toml = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
  const csp = (toml.match(/Content-Security-Policy = "(.*)"/) || [])[1] || '';
  ok(/script-src 'self';/.test(csp) && !/script-src[^;]*unsafe/.test(csp), 'CSP povoluje jen vlastní skripty (bez unsafe-inline/eval)');
  ok(/frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp) && /base-uri 'none'/.test(csp), 'CSP: žádné vkládání do cizích rámů, žádné objekty, pevný base');
  ok(/X-Frame-Options = "DENY"/.test(toml) && /X-Content-Type-Options = "nosniff"/.test(toml) && /Strict-Transport-Security/.test(toml), 'hlavičky: X-Frame-Options, nosniff, HSTS');
}
for (const f of ['auth', 'roster', 'checkout']) {
  const rl = (await import(`../netlify/functions/${f}.mjs`)).config.rateLimit;
  ok(rl && rl.windowLimit <= 30 && rl.windowSize <= 180, `${f}: omezení počtu požadavků z jedné IP (${rl?.windowLimit}/${rl?.windowSize} s)`);
}

/* ---- checkout ---- */
const post = (slots, ck = cookie, extra = { terms: true }) => call(checkout, '/api/checkout', { slots, ...extra }, ck);
const wdOf = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
ok(['2026-12-16', '2026-12-30'].every((d) => cfg.days.some((x) => x.date === d)), 'v programu jsou středy 16. 12. a 30. 12.');
ok(cfg.days.every((x) => (wdOf(x.date) === 0 ? x.times.join() === '12:00' : x.times.join() === '9:00,16:00,17:00')), 'config: neděle 12:00, ostatní dny 9:00 / 16:00 / 17:00');
ok(cfg.days.some((x) => wdOf(x.date) === 1) && cfg.days.some((x) => wdOf(x.date) === 5) && cfg.days.some((x) => wdOf(x.date) === 2) && cfg.days.some((x) => wdOf(x.date) === 4), 'v programu jsou pondělky, úterky, čtvrtky i pátky');
r = await post([{ date: '2026-12-13', time: '12:00' }], null);
ok(r.status === 401, 'platba bez přihlášení: 401');
r = await post([{ date: '2026-12-15', time: '9:00' }, { date: '2026-12-13', time: '12:00' }]);
d = await r.json();
ok(r.status === 200 && d.url.startsWith('https://checkout.stripe.com'), 'platba vrátí URL ke Stripe');
let s = sessions.at(-1);
ok(s.customer === customers[0].id && s._req.line_items[0].quantity === '2' && s._req.line_items[0].price_data.unit_amount === '50000', 'vázáno na účet, 2 × 500 Kč');
ok(s.metadata.slots === '2026-12-13_1200,2026-12-15_0900' && s._req.success_url.endsWith('/ucet.html?paid=1'), 'termíny seřazené, návrat na Můj účet');
// ostrý klíč: použije se hotová cena „N tréninků“ z config.prices
process.env.STRIPE_SECRET_KEY = 'sk_live_fake';
for (let n = 1; n <= 3; n++) {
  const days = ['2026-12-15', '2026-12-17', '2026-12-20'].slice(0, n).map((date) => ({ date, time: cfg.days.find((x) => x.date === date).times[0] }));
  r = await post(days);
  s = sessions.at(-1);
  ok(r.status === 200 && Object.keys(s._req.line_items).length === 1 && s._req.line_items[0].price === cfg.prices[String(n)] && s._req.line_items[0].quantity === '1' && !s._req.line_items[0].price_data && s.amount_total === n * 50000, `ostrý režim, ${n} tréninků: správná cena ${cfg.prices[String(n)]}`);
}
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
r = await post([{ date: '2026-12-15', time: '9:00' }]);
ok(r.status === 200 && sessions.at(-1)._req.line_items[0].price_data?.unit_amount === '50000', 'testovací klíč: cena se dopočítá (ostré ceny v test módu neexistují)');
r = await post([{ date: '2026-12-15', time: '9:00' }, { date: '2026-12-15', time: '17:00' }]);
ok(r.status === 400, 'dva tréninky ve stejný den: odmítnuto');
r = await post([{ date: '2026-12-15', time: '12:00' }]);
ok(r.status === 400, 'neexistující čas: odmítnuto');
r = await post([{ date: '2026-12-14', time: '9:00' }, { date: '2026-12-15', time: '16:00' }]);
d = await r.json();
ok(r.status === 409 && d.error === 'adjacent', 'pondělí + úterý v jednom výběru: odmítnuto (adjacent)');
r = await post([{ date: '2026-12-17', time: '16:00' }, { date: '2026-12-18', time: '17:00' }]);
ok(r.status === 409, 'čtvrtek + pátek: odmítnuto');
r = await post([{ date: '2026-12-17', time: '16:00' }, { date: '2026-12-20', time: '12:00' }]);
ok(r.status === 200, 'čtvrtek + neděle (sobota mezi nimi): projde');
r = await post([{ date: '2026-12-18', time: '9:00' }, { date: '2026-12-20', time: '12:00' }]);
ok(r.status === 200, 'pátek + neděle: projde');
r = await post([{ date: '2026-12-24', time: '9:00' }]);
ok(r.status === 400, 'den mimo program: odmítnuto');
r = await post([]);
ok(r.status === 400, 'prázdný výběr: odmítnuto');

/* ---- po zaplacení ---- */
sessions[0].payment_status = 'paid'; // 13.12. a 15.12. zaplaceno
r = await call(me, '/api/me', null, cookie, 'GET');
d = await r.json();
ok(d.count === 2 && d.total === 1000 && d.slots[0].date === '2026-12-13' && d.slots[1].time === '9:00', 'přehled ukáže 2 zaplacené tréninky a 1 000 Kč');
r = await post([{ date: '2026-12-13', time: '12:00' }]);
ok(r.status === 409, 'už zaplacený den znovu: odmítnuto');
r = await post([{ date: '2026-12-14', time: '9:00' }]);
d = await r.json();
ok(r.status === 409 && d.error === 'adjacent', 'den vedle už zaplaceného dne: odmítnuto (adjacent)');
r = await post([{ date: '2026-12-31', time: '9:00' }]);
d = await r.json();
ok(r.status === 400 && d.error === 'invalid_slot' && !cfg.days.some((x) => x.date === '2026-12-31'), '31. 12. se nedá objednat (den není v programu)');
const rest = ['2026-12-17', '2026-12-20', '2026-12-22', '2026-12-27', '2026-12-29', '2027-01-03'].map((date) => ({ date, time: cfg.days.find((x) => x.date === date).times[0] }));
r = await post(rest);
ok(r.status === 200, 'zbylých 6 tréninků projde (celkem 8, víc se při pravidlu sousedních dnů nevejde)');
sessions.at(-1).payment_status = 'paid';
cfg.maxSessions = 8;
r = await post([{ date: '2026-12-18', time: '9:00' }]);
d = await r.json();
ok(r.status === 400 && d.error === 'max', 'nad maximum zaplacených: odmítnuto (max)');
cfg.maxSessions = 10;
// druhý účet nevidí cizí platby
r = await call(auth, '/api/login', { email: 'klient@x.cz', password: 'heslo1234' });
const c2 = cookieOf(r);
r = await call(me, '/api/me', null, c2, 'GET');
d = await r.json();
ok(d.count === 0, 'jiný účet nevidí cizí platby');

/* ---- roster ---- */
r = await call(roster, '/api/roster', null, null, 'GET');
ok(r.status === 401, 'seznam bez hesla: 401');
r = await call(roster, '/api/roster', null, null, 'GET', { 'x-admin-key': 'spatne' });
ok(r.status === 401, 'seznam se špatným heslem: 401');
r = await call(roster, '/api/roster', null, null, 'GET', { 'x-admin-key': 'tajne-heslo' });
d = await r.json();
ok(r.status === 200 && d.participants.length === 2 && d.participants[0].name === 'Honza Novák' && d.participants[0].phone === '+420 777 111 222', 'seznam: jen zaplacené, se jménem a telefonem z účtu');

/* ---- uzávěrka, podmínky, vrácené platby ---- */
r = await post([{ date: '2026-12-20', time: '12:00' }], c2, {});
ok(r.status === 200, 'bez podmínek v configu se souhlas nevyžaduje');
ok(util.cutoffMs('2026-12-13', 20) === Date.parse('2026-12-12T19:00:00Z'), 'uzávěrka 13. 12.: 12. 12. ve 20:00 pražského času (zima = 19:00 UTC)');
ok(liveCutoffHour === null, 'ostrý config: bez uzávěrky (cutoffHour: null)');
ok(util.cutoffMs('2026-12-13', 24) === Date.parse('2026-12-12T23:00:00Z'), 'uzávěrka o půlnoci 13. 12.: 0:00 pražského času (zima = 23:00 UTC předchozího dne)');
ok(util.cutoffMs('2027-07-02', 24) === Date.parse('2027-07-01T22:00:00Z'), 'půlnoční uzávěrka v létě: 22:00 UTC');
ok(util.cutoffMs('2027-07-02', 20) === Date.parse('2027-07-01T18:00:00Z'), 'uzávěrka v létě: letní čas (18:00 UTC)');
cfg.terms = 'Testovací podmínky';
r = await post([{ date: '2026-12-13', time: '12:00' }], c2, {});
d = await r.json();
ok(r.status === 400 && d.error === 'terms', 'když jsou podmínky v configu, bez souhlasu: odmítnuto');
util.__setClock(() => Date.parse('2026-12-12T22:59:00Z'));
r = await post([{ date: '2026-12-13', time: '12:00' }], c2);
ok(r.status === 200, 'minutu před uzávěrkou jde koupit');
ok(sessions.at(-1).metadata.terms === '1', 'souhlas s podmínkami se uloží do platby');
delete cfg.terms;
util.__setClock(() => Date.parse('2026-12-12T23:00:00Z'));
r = await post([{ date: '2026-12-13', time: '12:00' }], c2);
d = await r.json();
ok(r.status === 409 && d.error === 'closed', 'po uzávěrce nejde koupit (closed)');
r = await post([{ date: '2026-12-15', time: '9:00' }], c2);
ok(r.status === 200, 'pozdější den je pořád otevřený');
util.__setClock(() => Date.parse('2026-12-10T10:00:00Z'));
// plně vrácená platba uvolní dny
const before = (await (await call(roster, '/api/roster', null, null, 'GET', { 'x-admin-key': 'tajne-heslo' })).json()).participants.length;
sessions[0]._refunded = sessions[0].amount_total;
r = await call(me, '/api/me', null, cookie, 'GET');
d = await r.json();
ok(d.count === 6 && d.total === 3000, 'po plném vrácení platby zmizí její dny z přehledu klienta');
const after = (await (await call(roster, '/api/roster', null, null, 'GET', { 'x-admin-key': 'tajne-heslo' })).json()).participants.length;
ok(after === before - 1, 'vrácená platba zmizí ze seznamu pro trenéry');
r = await post([{ date: '2026-12-13', time: '12:00' }]);
ok(r.status === 200, 'uvolněný den jde koupit znovu');
sessions[0]._refunded = 20000; // částečné vrácení se nepočítá jako zrušení
r = await call(me, '/api/me', null, cookie, 'GET');
d = await r.json();
ok(d.count === 8, 'částečné vrácení den neuvolní');
cfg.noAdjacentDays = false;
r = await post([{ date: '2026-12-14', time: '9:00' }, { date: '2026-12-15', time: '16:00' }], c2, {});
ok(r.status === 200, 'pravidlo sousedních dnů jde vypnout v configu (noAdjacentDays: false)');
ok(JSON.parse(readFileSync(new URL('../public/config.json', import.meta.url))).noAdjacentDays === false, 'ostrý config má pravidlo sousedních dnů vypnuté');
cfg.noAdjacentDays = true;

/* ---- bez uzávěrky (cutoffHour: null) ---- */
cfg.cutoffHour = null;
util.__setClock(() => Date.parse('2026-12-14T12:00:00Z'));
ok(util.isClosed(cfg, '2026-12-13') === false, 'bez uzávěrky: proběhlý den není zavřený');
r = await post([{ date: '2026-12-13', time: '12:00' }], c2, {});
ok(r.status === 200, 'bez uzávěrky: jde koupit den, který už proběhl');
cfg.cutoffHour = 24;
r = await post([{ date: '2026-12-13', time: '12:00' }], c2, {});
d = await r.json();
ok(r.status === 409 && d.error === 'closed', 'se zapnutou uzávěrkou ten samý den nejde koupit');
util.__setClock(() => Date.parse('2026-12-10T10:00:00Z'));

/* ---- logout ---- */
r = await call(auth, '/api/logout');
ok(/Max-Age=0/.test(r.headers.get('set-cookie')), 'odhlášení smaže cookie');

console.log(fails ? `\n${fails} SELHÁNÍ` : '\nVšechno prošlo');
process.exit(fails ? 1 : 0);
