import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';
import { signJwt, verifyJwt, _resetKeyCache, directory } from '../src/worker/naseej.js';

// مفتاح «نسيج» الوهمي: يُنشر على رابطه كما يفعل الـ Worker الحقيقي
let naseejPriv = null;
const realFetch = globalThis.fetch;
const NASEEJ = 'https://naseej.test';

beforeEach(async () => {
  _resetKeyCache();
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  naseejPriv = { ...(await crypto.subtle.exportKey('jwk', pair.privateKey)), kid: 'nk1' };
  globalThis.fetch = async (url) => {
    if (String(url) === `${NASEEJ}/api/sso/key`) return new Response(JSON.stringify({ kty: 'EC', crv: 'P-256', x: naseejPriv.x, y: naseejPriv.y, kid: 'nk1' }), { headers: { 'content-type': 'application/json' } });
    throw new Error('unexpected fetch ' + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

async function world() {
  const { db, env } = await apiEnv();
  env.NASEEJ_URL = NASEEJ;
  await seedOrg(db);
  await db.prepare("UPDATE employees SET job_title = 'منشطة', email = 'emp@nawaculture.org', photo_url = 'https://img.test/p2.jpg' WHERE id = 2").run();
  await db.prepare("INSERT INTO projects (id, name, name_ar, donor, status) VALUES (7, 'Voices of Survival', 'أصوات النجاة', 'GIZ', 'active')").run();
  const u = {
    employee: await login(db, 'emp@nawaculture.org', 'employee', 2),
    hr: await login(db, 'hr@nawaculture.org', 'hr', 4),
    admin: await login(db, 'adm@nawaculture.org', 'admin', null),
  };
  return { db, env, u };
}
const grant = (env, cookie, body) => call(env, 'PUT', '/api/naseej/access', { cookie, body });
const signed = async (claims = {}) => { const t = Math.floor(Date.now() / 1000); return signJwt(naseejPriv, { iss: 'naseej', aud: 'nawa-portal', iat: t, exp: t + 60, ...claims }); };

test('من بلا دور في نسيج: لا تذكرة ولا بطاقة', async () => {
  const { env, u } = await world();
  const r = await call(env, 'GET', '/api/naseej/go', { cookie: u.employee.cookie });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'no_access');
  const p = await call(env, 'GET', '/api/portal', { cookie: u.employee.cookie });
  assert.ok(!p.body.apps.some((a) => a.id === 'naseej'));
});

test('منح الدور للمسؤول وحده، والتكليفات تُتحقق', async () => {
  const { env, u } = await world();
  assert.equal((await grant(env, u.hr.cookie, { email: 'emp@nawaculture.org', role: 'facilitator', assignments: [{ project: 7 }] })).status, 403);
  assert.equal((await grant(env, u.admin.cookie, { email: 'emp@nawaculture.org', role: 'facilitator', assignments: [] })).status, 400, 'المنشط بلا تكليف لا يرى شيئاً');
  assert.equal((await grant(env, u.admin.cookie, { email: 'emp@nawaculture.org', role: 'facilitator', assignments: [{ project: 99 }] })).status, 400, 'مشروع غير موجود');
  assert.equal((await grant(env, u.admin.cookie, { email: 'emp@nawaculture.org', role: 'boss', assignments: [] })).status, 400);
  assert.equal((await grant(env, u.admin.cookie, { email: 'nobody@nawaculture.org', role: 'meal' })).status, 404);
  const ok = await grant(env, u.admin.cookie, { email: 'EMP@nawaculture.org', role: 'facilitator', assignments: [{ project: 7, center: 2, from: '2026-01-01', to: '2026-12-31' }] });
  assert.equal(ok.status, 200);
  const list = await call(env, 'GET', '/api/naseej/access', { cookie: u.admin.cookie });
  const emp = list.body.users.find((x) => x.email === 'emp@nawaculture.org');
  assert.equal(emp.naseej.role, 'facilitator');
  assert.equal(emp.name, 'موظف أ');
  assert.equal((await call(env, 'GET', '/api/naseej/access', { cookie: u.hr.cookie })).status, 403);
});

test('التذكرة: موقّعة بمفتاح البوابة المنشور، فيها الهوية والدور والتكليفات بمعرّفات نسيج، وصالحة دقيقتين', async () => {
  const { env, u } = await world();
  await grant(env, u.admin.cookie, { email: 'emp@nawaculture.org', role: 'facilitator', assignments: [{ project: 7, center: 2 }] });
  const portal = await call(env, 'GET', '/api/portal', { cookie: u.employee.cookie });
  const tile = portal.body.apps.find((a) => a.id === 'naseej');
  assert.ok(tile, 'الموظف صاحب الدور يرى بطاقة نسيج رغم أن دوره في البوابة «موظف»');
  assert.equal(tile.url, '#/naseej');
  const r = await call(env, 'GET', '/api/naseej/go', { cookie: u.employee.cookie });
  assert.equal(r.status, 200);
  const url = new URL(r.body.url);
  assert.equal(url.origin + url.pathname, `${NASEEJ}/sso`);
  const key = (await call(env, 'GET', '/api/naseej/key')).body;
  assert.equal(key.d, undefined, 'المفتاح الخاص لا يُنشر أبداً');
  const claims = await verifyJwt(url.searchParams.get('t'), key, { iss: 'nawa-portal', aud: 'naseej' });
  assert.ok(claims);
  assert.equal(claims.sub, 'emp@nawaculture.org');
  assert.equal(claims.name, 'موظف أ');
  assert.equal(claims.title, 'منشطة');
  assert.equal(claims.photo, 'https://img.test/p2.jpg', 'صورة الموظف تصل إلى نسيج');
  assert.equal(claims.role, 'facilitator');
  assert.equal(claims.home, 'pc1');
  assert.equal(claims.managerEmail, null);
  assert.deepEqual(claims.assignments, [{ project: 'pp7', center: 'pc2', from: '', to: '' }]);
  assert.ok(claims.exp - claims.iat <= 120);
  assert.equal(await verifyJwt(url.searchParams.get('t'), key, { iss: 'nawa-portal', aud: 'naseej', now: Date.now() + 200e3 }), null, 'تنتهي بعد دقيقتين');
});

test('الدليل: لطلب موقّع من نسيج فقط، ولا يحمل إلا من له وصول', async () => {
  const { db, env, u } = await world();
  await grant(env, u.admin.cookie, { email: 'emp@nawaculture.org', role: 'facilitator', assignments: [{ project: 7 }] });
  await grant(env, u.admin.cookie, { email: 'adm@nawaculture.org', role: 'admin' });
  assert.equal((await call(env, 'GET', '/api/naseej/directory')).status, 401);
  assert.equal((await call(env, 'GET', '/api/naseej/directory', { headers: { authorization: 'Bearer abc.def.ghi' } })).status, 401);
  const wrongAud = await signed({ aud: 'other' });
  assert.equal((await call(env, 'GET', '/api/naseej/directory', { headers: { authorization: `Bearer ${wrongAud}` } })).status, 401);
  const r = await call(env, 'GET', '/api/naseej/directory', { headers: { authorization: `Bearer ${await signed()}` } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.people.map((p) => p.email).sort(), ['adm@nawaculture.org', 'emp@nawaculture.org'], 'لا يخرج من البوابة إلا من له وصول');
  assert.ok(r.body.centers.some((c) => c.id === 'pc2' && c.kind === 'center'));
  assert.deepEqual(r.body.projects.map((p) => [p.id, p.name, p.donor]), [['pp7', 'أصوات النجاة', 'GIZ']]);
  // إنهاء الخدمة يُخرج الشخص من الدليل فوراً (نسيج يعطّله في المزامنة التالية)
  await db.prepare("UPDATE employees SET status = 'inactive' WHERE id = 2").run();
  assert.deepEqual((await directory(db)).people.map((p) => p.email), ['adm@nawaculture.org']);
  assert.equal((await call(env, 'GET', '/api/naseej/go', { cookie: u.employee.cookie })).status, 403);
});

test('لا يُسحب وصول آخر مدير لنسيج ولا يُخفَّض دوره', async () => {
  const { env, u } = await world();
  await grant(env, u.admin.cookie, { email: 'adm@nawaculture.org', role: 'admin' });
  assert.equal((await grant(env, u.admin.cookie, { email: 'adm@nawaculture.org', role: null })).status, 409);
  assert.equal((await grant(env, u.admin.cookie, { email: 'adm@nawaculture.org', role: 'meal' })).status, 409);
  await grant(env, u.admin.cookie, { email: 'hr@nawaculture.org', role: 'admin' });
  assert.equal((await grant(env, u.admin.cookie, { email: 'adm@nawaculture.org', role: null })).status, 200);
});

test('نوع المكان: مركز أو نقطة تعليمية', async () => {
  const { env, u } = await world();
  const c = await call(env, 'POST', '/api/centers', { cookie: u.hr.cookie, body: { name: 'نقطة يافا', kind: 'point' } });
  assert.equal(c.status, 201);
  assert.equal(c.body.center.kind, 'point');
  assert.equal((await call(env, 'POST', '/api/centers', { cookie: u.hr.cookie, body: { name: 'خطأ', kind: 'x' } })).status, 400);
  const p = await call(env, 'PATCH', '/api/centers/1', { cookie: u.hr.cookie, body: { kind: 'point' } });
  assert.equal(p.body.center.kind, 'point');
  const all = await call(env, 'GET', '/api/centers', { cookie: u.employee.cookie });
  assert.equal(all.body.centers.find((x) => x.id === 2).kind, 'center');
});
