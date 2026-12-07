/**
 * ربط «نسيج» (نظام المتابعة والتقييم) بالبوابة. نسيج يعمل على حساب Cloudflare مستقل (حصصه منفصلة)، والبوابة تملك:
 *   - الهوية: الموظف يدخل البوابة فقط، وبطاقة «نسيج» تصدر له تذكرة دخول موقّعة صالحة دقيقتين لمرة واحدة.
 *   - الدليل: من له وصول إلى نسيج ودوره وتكليفاته + المراكز والنقاط + سجل المشاريع. نسيج يسحبه كل ساعة وعند كل دخول.
 *
 * التوقيع بـ ES256 (ECDSA P-256) بمفاتيح يولّدها كل نظام لنفسه ويخزّنها في قاعدته (auth_meta هنا، خارج النسخ الاحتياطي):
 * لا أسرار مشتركة يُدخلها أحد بيده. كل طرف ينشر مفتاحه العام على رابطه (https)، والثقة مربوطة بالنطاق:
 *   البوابة تتحقق من طلب الدليل بمفتاح نسيج المنشور على NASEEJ_URL، ونسيج يتحقق من التذكرة بمفتاح البوابة المنشور على رابطها.
 * الدليل لا يحمل إلا من له وصول إلى نسيج (لا قائمة كل الموظفين): أقل بيانات شخصية ممكنة تخرج من البوابة.
 */
import { json, clip, randomToken, isDate } from './util.js';

export const NASEEJ_ROLES = ['facilitator', 'coordinator', 'entry', 'projects', 'meal', 'admin'];
export const NASEEJ_ROLE_LABEL = { facilitator: 'منشط / تربوي', coordinator: 'منسق مركز', entry: 'مدخل بيانات', projects: 'مسؤول مشاريع', meal: 'متابعة وتقييم (MEAL)', admin: 'مدير نسيج' };
export const DEFAULT_NASEEJ_URL = 'https://naseej.nawaculture.workers.dev';
const TICKET_SECONDS = 120;
const MAX_ASSIGN = 40;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------- JWT ES256 (بلا مكتبات)
const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };

export async function signJwt(privateJwk, payload) {
  const key = await crypto.subtle.importKey('jwk', privateJwk, ALG, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: privateJwk.kid })));
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(SIG, key, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(sig)}`;
}

/** يُرجع الحمولة إن صحّ التوقيع والجهة والمدة، وإلا null. لا يرمي استثناءً على مدخل تالف. */
export async function verifyJwt(token, publicJwk, { iss, aud, now = Date.now() } = {}) {
  try {
    const [h, p, s] = String(token || '').split('.');
    if (!s || token.length > 8000) return null;
    const head = JSON.parse(new TextDecoder().decode(unb64u(h)));
    if (head.alg !== 'ES256') return null;
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicJwk.x, y: publicJwk.y }, ALG, false, ['verify']);
    if (!(await crypto.subtle.verify(SIG, key, unb64u(s), enc.encode(`${h}.${p}`)))) return null;
    const pay = JSON.parse(new TextDecoder().decode(unb64u(p)));
    const t = Math.floor(now / 1000);
    if (pay.iss !== iss || pay.aud !== aud || !(pay.exp > t) || (pay.iat && pay.iat > t + 60) || pay.exp - (pay.iat || t) > 600) return null;
    return pay;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- مفاتيح البوابة (تُولَّد مرة وتُحفظ في auth_meta)
let cachedKey = null;
export async function portalKey(db) {
  if (cachedKey) return cachedKey;
  let row = await db.prepare("SELECT value FROM auth_meta WHERE key = 'naseej_jwk'").first();
  if (!row) {
    const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    jwk.kid = randomToken(8);
    await db.prepare("INSERT OR IGNORE INTO auth_meta (key, value) VALUES ('naseej_jwk', ?)").bind(JSON.stringify(jwk)).run();
    row = await db.prepare("SELECT value FROM auth_meta WHERE key = 'naseej_jwk'").first(); // من سبق في طلبين متوازيين يفوز
  }
  const priv = JSON.parse(row.value);
  cachedKey = { priv, pub: { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, kid: priv.kid, alg: 'ES256', use: 'sig' } };
  return cachedKey;
}
export const _resetKeyCache = () => { cachedKey = null; naseejPub = { at: 0, jwk: null }; };

// مفتاح نسيج العام: من رابطه (يُخزَّن ساعة في الذاكرة)
let naseejPub = { at: 0, jwk: null };
const naseejUrl = (env) => String(env.NASEEJ_URL || DEFAULT_NASEEJ_URL).replace(/\/+$/, '');
async function naseejKey(env, force = false) {
  if (!force && naseejPub.jwk && Date.now() - naseejPub.at < 3600e3) return naseejPub.jwk;
  const r = await fetch(`${naseejUrl(env)}/api/sso/key`, { headers: { accept: 'application/json' } });
  if (!r.ok) return null;
  const j = await r.json();
  if (j?.kty !== 'EC' || !j.x || !j.y) return null;
  naseejPub = { at: Date.now(), jwk: j };
  return j;
}

// ---------------------------------------------------------------- البيانات
const parse = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; } };
const pc = (id) => (id == null ? '' : `pc${id}`);
const pp = (id) => (id == null ? '' : `pp${id}`);
/** تكليفات البوابة (أرقام) ← معرّفات نسيج (pp/pc). */
const toNaseej = (as) => parse(as).map((a) => ({ project: pp(a.project), center: pc(a.center), from: a.from || '', to: a.to || '' }));

/** من له وصول فعّال: حساب فعّال + (بلا موظف مربوط أو موظف فعّال) + سطر في naseej_access. */
const PEOPLE_SQL = `SELECT a.email, a.role, a.assignments, e.name, e.name_en AS nameEn, e.job_title AS title, e.photo_url AS photo, e.center_id AS centerId, m.email AS managerEmail
  FROM naseej_access a JOIN users u ON u.email = a.email AND u.active = 1
  LEFT JOIN employees e ON e.id = u.employee_id
  LEFT JOIN employees m ON m.id = e.manager_id
  WHERE (e.id IS NULL OR e.status = 'active')`;

function person(r) {
  return {
    email: String(r.email).toLowerCase(), name: r.name || String(r.email).split('@')[0], nameEn: r.nameEn || null, title: r.title || '', photo: /^https:\/\//.test(r.photo || '') ? r.photo : null,
    managerEmail: r.managerEmail ? String(r.managerEmail).toLowerCase() : null,
    role: r.role, home: pc(r.centerId) || null, assignments: toNaseej(r.assignments),
  };
}

export async function directory(db) {
  const [people, centers, projects] = await db.batch([
    db.prepare(`${PEOPLE_SQL} ORDER BY e.name`),
    db.prepare('SELECT id, name, name_en AS nameEn, kind, active FROM centers ORDER BY name'),
    db.prepare('SELECT id, name, name_ar AS nameAr, donor, start_date AS start, end_date AS end, status FROM projects ORDER BY name'),
  ]);
  return {
    people: people.results.map(person),
    centers: centers.results.map((c) => ({ id: pc(c.id), portalId: c.id, name: c.name, nameEn: c.nameEn || null, kind: c.kind || 'center', active: c.active ? 1 : 0 })),
    projects: projects.results.map((p) => ({ id: pp(p.id), portalId: p.id, name: p.nameAr || p.name, nameEn: p.name, donor: p.donor || '', start: p.start || '', end: p.end || '', status: p.status })),
  };
}

/** يتحقق من تكليفات قادمة من الشاشة: مشروع موجود، مركز موجود أو فارغ، تواريخ صحيحة. */
async function cleanAssignments(db, list) {
  if (!Array.isArray(list)) return { error: 'التكليفات يجب أن تكون قائمة' };
  if (list.length > MAX_ASSIGN) return { error: `الحد الأقصى ${MAX_ASSIGN} تكليفاً` };
  const out = [];
  for (const [i, a] of list.entries()) {
    const n = i + 1;
    const project = Number(a?.project);
    const center = a?.center === null || a?.center === '' || a?.center === undefined ? null : Number(a.center);
    const from = a?.from || '';
    const to = a?.to || '';
    if (!Number.isInteger(project) || project < 1) return { error: `التكليف ${n}: اختر المشروع` };
    if (center !== null && (!Number.isInteger(center) || center < 1)) return { error: `التكليف ${n}: مركز غير صالح` };
    if ((from && !isDate(from)) || (to && !isDate(to))) return { error: `التكليف ${n}: تاريخ غير صالح` };
    if (from && to && to < from) return { error: `التكليف ${n}: تاريخ النهاية قبل البداية` };
    out.push({ project, center, from, to });
  }
  const ps = [...new Set(out.map((a) => a.project))];
  const cs = [...new Set(out.map((a) => a.center).filter((c) => c !== null))];
  if (ps.length) {
    const have = (await db.prepare(`SELECT id FROM projects WHERE id IN (${ps.map(() => '?').join(',')})`).bind(...ps).all()).results.length;
    if (have !== ps.length) return { error: 'مشروع غير موجود في سجل المشاريع' };
  }
  if (cs.length) {
    const have = (await db.prepare(`SELECT id FROM centers WHERE id IN (${cs.map(() => '?').join(',')})`).bind(...cs).all()).results.length;
    if (have !== cs.length) return { error: 'مركز غير موجود' };
  }
  return { list: out };
}

// ---------------------------------------------------------------- المسارات
export function registerNaseejRoutes(add, { bad, forbidden, readJson, auditStmt, can }) {
  // المفتاح العام للبوابة: يقرؤه نسيج ليتحقق من التذاكر
  add('GET', '/api/naseej/key', async ({ db }) => json((await portalKey(db)).pub, 200, { 'cache-control': 'public, max-age=300' }), { auth: false });

  // تذكرة دخول لمن يملك وصولاً: البطاقة في البوابة تفتح الرابط الذي تُرجعه
  add('GET', '/api/naseej/go', async ({ db, env, user }) => {
    const r = await db.prepare(`${PEOPLE_SQL} AND a.email = ?`).bind(user.email).first();
    if (!r) return json({ ok: false, error: 'ليس لحسابك وصول إلى نسيج. اطلبه من مسؤول النظام.', code: 'no_access' }, 403);
    const p = person(r);
    const t = Math.floor(Date.now() / 1000);
    const ticket = await signJwt((await portalKey(db)).priv, { iss: 'nawa-portal', aud: 'naseej', sub: p.email, iat: t, exp: t + TICKET_SECONDS, jti: randomToken(16), ...p });
    return json({ ok: true, url: `${naseejUrl(env)}/sso?t=${encodeURIComponent(ticket)}` });
  });

  // الدليل: لنسيج وحده (طلب موقّع بمفتاحه المنشور على رابطه)
  add('GET', '/api/naseej/directory', async ({ request, db, env }) => {
    const auth = request.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token) return json({ ok: false, error: 'unauthorized' }, 401);
    let key = await naseejKey(env).catch(() => null);
    let claims = key && (await verifyJwt(token, key, { iss: 'naseej', aud: 'nawa-portal' }));
    if (!claims) { // ربما دوّر نسيج مفتاحه: نعيد جلبه مرة واحدة
      key = await naseejKey(env, true).catch(() => null);
      claims = key && (await verifyJwt(token, key, { iss: 'naseej', aud: 'nawa-portal' }));
    }
    if (!claims) return json({ ok: false, error: 'unauthorized' }, 401);
    return json({ ok: true, at: new Date().toISOString(), ...(await directory(db)) });
  }, { auth: false });

  // شاشة «صلاحيات نسيج» (المسؤول)
  add('GET', '/api/naseej/access', async ({ db, user, env }) => {
    if (!can(user, 'naseej.manage')) return forbidden();
    const [users, access, centers, projects] = await db.batch([
      db.prepare(`SELECT u.email, u.role AS portalRole, e.id AS employeeId, e.name, e.job_title AS title, c.name AS center
        FROM users u LEFT JOIN employees e ON e.id = u.employee_id LEFT JOIN centers c ON c.id = e.center_id
        WHERE u.active = 1 AND (e.id IS NULL OR e.status = 'active') ORDER BY COALESCE(e.name, u.email)`),
      db.prepare('SELECT email, role, assignments, updated_by AS updatedBy, updated_at AS updatedAt FROM naseej_access'),
      db.prepare('SELECT id, name, kind, active FROM centers ORDER BY name'),
      db.prepare("SELECT id, name, name_ar AS nameAr, donor, status FROM projects ORDER BY status, name"),
    ]);
    const byEmail = new Map(access.results.map((a) => [String(a.email).toLowerCase(), a]));
    return json({
      ok: true,
      roles: NASEEJ_ROLES.map((id) => ({ id, label: NASEEJ_ROLE_LABEL[id] })),
      url: naseejUrl(env),
      users: users.results.map((u) => {
        const a = byEmail.get(String(u.email).toLowerCase());
        return { ...u, naseej: a ? { role: a.role, assignments: parse(a.assignments), updatedBy: a.updatedBy, updatedAt: a.updatedAt } : null };
      }),
      centers: centers.results,
      projects: projects.results,
    });
  });

  add('PUT', '/api/naseej/access', async ({ request, db, user }) => {
    if (!can(user, 'naseej.manage')) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const email = clip(body.email, 200).toLowerCase();
    if (!EMAIL_RE.test(email)) return bad('البريد غير صالح');
    if (!(await db.prepare('SELECT 1 AS x FROM users WHERE email = ? AND active = 1').bind(email).first())) return bad('لا يوجد حساب فعّال بهذا البريد في البوابة', 404);
    if (body.role === null) {
      const had = await db.prepare('SELECT role FROM naseej_access WHERE email = ?').bind(email).first();
      if (had?.role === 'admin') {
        const admins = (await db.prepare(`SELECT COUNT(*) AS n FROM (${PEOPLE_SQL}) WHERE role = 'admin'`).first()).n;
        if (admins <= 1) return bad('لا يمكن سحب وصول آخر مدير لنسيج', 409);
      }
      await db.batch([db.prepare('DELETE FROM naseej_access WHERE email = ?').bind(email), auditStmt(db, user, 'naseej.revoke', 'user', email, null)]);
      return json({ ok: true, naseej: null });
    }
    if (!NASEEJ_ROLES.includes(body.role)) return bad('دور غير معروف في نسيج');
    const { list, error: aErr } = await cleanAssignments(db, body.assignments ?? []);
    if (aErr) return bad(aErr);
    if (['facilitator', 'projects'].includes(body.role) && !list.length) return bad('هذا الدور يرى مشاريعه فقط: أضف تكليفاً واحداً على الأقل');
    const was = await db.prepare('SELECT role FROM naseej_access WHERE email = ?').bind(email).first();
    if (was?.role === 'admin' && body.role !== 'admin') {
      const admins = (await db.prepare(`SELECT COUNT(*) AS n FROM (${PEOPLE_SQL}) WHERE role = 'admin'`).first()).n;
      if (admins <= 1) return bad('لا يمكن تغيير دور آخر مدير لنسيج', 409);
    }
    await db.batch([
      db.prepare(`INSERT INTO naseej_access (email, role, assignments, updated_by, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(email) DO UPDATE SET role = excluded.role, assignments = excluded.assignments, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .bind(email, body.role, JSON.stringify(list), user.email),
      auditStmt(db, user, was ? 'naseej.update' : 'naseej.grant', 'user', email, { role: body.role, assignments: list.length }),
    ]);
    return json({ ok: true, naseej: { role: body.role, assignments: list } });
  });
}
