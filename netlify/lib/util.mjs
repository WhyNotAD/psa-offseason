import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const env = (name) => (globalThis.Netlify?.env?.get ? globalThis.Netlify.env.get(name) : undefined) ?? process.env[name];

export const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

// Program (dny, časy, cena) se čte ze stejného souboru jako front-end, takže se nikdy nerozjedou.
export async function loadConfig(req) {
  const r = await fetch(new URL('/config.json', req.url));
  if (!r.ok) throw new Error('config.json se nepodařilo načíst');
  return r.json();
}

/* ---------- Stripe ---------- */
function flat(v, k, out) {
  if (v == null) return;
  if (Array.isArray(v)) v.forEach((x, i) => flat(x, `${k}[${i}]`, out));
  else if (typeof v === 'object') for (const kk in v) flat(v[kk], `${k}[${kk}]`, out);
  else out.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
}
export function encodeParams(p) {
  const out = [];
  for (const k in p) flat(p[k], k, out);
  return out.join('&');
}

export async function stripe(path, { method = 'GET', params } = {}) {
  const key = env('STRIPE_SECRET_KEY');
  if (!key) throw Object.assign(new Error('Chybí STRIPE_SECRET_KEY'), { status: 500 });
  const qs = params ? encodeParams(params) : '';
  const url = 'https://api.stripe.com' + path + (method === 'GET' && qs ? '?' + qs : '');
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: 'Bearer ' + key,
      ...(method !== 'GET' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: method !== 'GET' ? qs : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || 'Stripe chyba'), { status: res.status });
  return data;
}

/* ---------- hesla a session ---------- */
export function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, 32);
  return `s1$${salt.toString('base64url')}$${h.toString('base64url')}`;
}
const DUMMY = hashPassword('dummy-password-for-timing');
export function verifyPassword(pw, stored) {
  const [v, saltB, hashB] = String(stored || DUMMY).split('$');
  if (v !== 's1' || !saltB || !hashB) return false;
  const expected = Buffer.from(hashB, 'base64url');
  const got = scryptSync(pw, Buffer.from(saltB, 'base64url'), expected.length);
  return got.length === expected.length && timingSafeEqual(got, expected) && stored !== undefined;
}

export function safeEq(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

const COOKIE = 'psa_session';
const IDLE_SEC = 10 * 60; // odhlášení po 10 minutách bez aktivity
const MAX_SEC = 60 * 60 * 24; // a nejdéle 24 hodin od přihlášení
let sessionClock = () => Date.now();
export const __setSessionClock = (fn) => { sessionClock = fn || (() => Date.now()); }; // jen pro testy
const nowSec = () => Math.floor(sessionClock() / 1000);
const secret = () => {
  const s = env('SESSION_SECRET');
  if (!s || s.length < 16) throw Object.assign(new Error('Chybí SESSION_SECRET (min. 16 znaků)'), { status: 500 });
  return s;
};
const sign = (payload) => createHmac('sha256', secret()).update(payload).digest('base64url');

// c = zákazník, i = kdy začalo přihlášení, a = poslední aktivita (každé vydání cookie ji posune)
function makeCookie(customerId, issued) {
  const payload = Buffer.from(JSON.stringify({ c: customerId, i: issued, a: nowSec() })).toString('base64url');
  return `${COOKIE}=${payload}.${sign(payload)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${IDLE_SEC}`;
}
export const sessionCookie = (customerId) => makeCookie(customerId, nowSec());
export const clearCookie = () => `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;

function readSession(req) {
  const m = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
  if (!m) return null;
  const [payload, sig] = m.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig || !safeEq(sig, sign(payload))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const t = nowSec();
    if (typeof d.a !== 'number' || typeof d.i !== 'number') return null; // starý formát cookie (bez času aktivity)
    if (t - d.a > IDLE_SEC || d.a - t > 60 || t - d.i > MAX_SEC) return null;
    return /^cus_[A-Za-z0-9]+$/.test(d.c) ? { c: d.c, i: d.i } : null;
  } catch {
    return null;
  }
}
const customerIdFromCookie = (req) => readSession(req)?.c ?? null;
// Nová cookie s posunutým časem aktivity (nebo null, když přihlášení už neplatí).
export function refreshSession(req) {
  const s = readSession(req);
  return s ? makeCookie(s.c, s.i) : null;
}

// Účet = Stripe Customer s metadata.psa_account=1 (heslo je jen jako scrypt hash).
export const publicUser = (c) => ({ id: c.id, name: c.name || '', email: c.email || '', phone: c.phone || '' });

export async function getUser(req) {
  const id = customerIdFromCookie(req);
  if (!id) return null;
  try {
    const c = await stripe('/v1/customers/' + id);
    if (c.deleted || c.metadata?.psa_account !== '1') return null;
    return publicUser(c);
  } catch {
    return null;
  }
}

// Povolí POST jen z vlastního webu (ochrana proti CSRF navíc k SameSite cookie).
export function sameOrigin(req) {
  const o = req.headers.get('origin');
  return !o || o === new URL(req.url).origin;
}

/* ---------- termíny ---------- */
const WD = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
export function slotLabel({ date, time }) {
  const d = new Date(date + 'T12:00:00Z');
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}. ${time}`;
}
// Dva dny po sobě (např. čt a pá) nejdou kombinovat: den vedle už vybraného nebo zaplaceného je zablokovaný.
export const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
export const hasAdjacent = (dates) => {
  const list = [...new Set(dates)];
  return list.some((a) => list.some((b) => Math.abs(dayDiff(a, b)) === 1));
};

// metadata.slots = "2026-12-13_1200,2026-12-15_0900"
export const slotKey = ({ date, time }) => {
  const [h, m] = time.split(':');
  return `${date}_${h.padStart(2, '0')}${m}`;
};
export function parseSlots(str) {
  return String(str || '')
    .split(',')
    .filter(Boolean)
    .map((x) => {
      const [date, t] = x.split('_');
      return { date, time: String(parseInt(t.slice(0, 2), 10)) + ':' + t.slice(2) };
    });
}

// Zaplacené tréninky jednoho účtu (z Checkout Sessions ve Stripe).
export async function paidSlots(customerId, programId) {
  const out = [];
  let after;
  for (let i = 0; i < 10; i++) {
    const page = await stripe('/v1/checkout/sessions', { params: { customer: customerId, limit: 100, expand: ['data.payment_intent.latest_charge'], ...(after ? { starting_after: after } : {}) } });
    for (const s of page.data) {
      if (s.metadata?.program === programId && s.payment_status === 'paid' && !isRefunded(s)) {
        for (const slot of parseSlots(s.metadata.slots)) out.push({ ...slot, paidAt: s.created, session: String(s.id).slice(-8).toUpperCase() });
      }
    }
    if (!page.has_more) break;
    after = page.data[page.data.length - 1].id;
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  return out;
}

// ---- čas a uzávěrka ----
let clock = () => Date.now();
export const now = () => clock();
export const __setClock = (fn) => { clock = fn || (() => Date.now()); }; // jen pro testy

// Posun Europe/Prague proti UTC (v minutách) v daném okamžiku.
function pragueOffsetMin(ms) {
  const t = Math.floor(ms / 60000) * 60000;
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Prague', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t) / 60000;
}
// Okamžik uzávěrky dne: den předem v `hour` hodin pražského času.
export function cutoffMs(date, hour = 20) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d - 1, hour, 0);
  const o1 = pragueOffsetMin(guess);
  const o2 = pragueOffsetMin(guess - o1 * 60000);
  return guess - o2 * 60000;
}
// cutoffHour: null = bez uzávěrky (jde objednat i den, který už proběhl).
export const isClosed = (cfg, date, at = now()) => cfg.cutoffHour !== null && at >= cutoffMs(date, cfg.cutoffHour ?? 20);

// Plně vrácená platba už se nepočítá (Checkout Session zůstává „paid“ i po vrácení peněz).
export function isRefunded(s) {
  const ch = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent.latest_charge : null;
  return !!ch && typeof ch === 'object' && (ch.refunded === true || (ch.amount > 0 && ch.amount_refunded >= ch.amount));
}
