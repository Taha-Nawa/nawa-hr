import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';
import { validateConfig, totalOf } from '../src/worker/po.js';

async function world() {
  const { db, env } = await apiEnv();
  await seedOrg(db);
  await db.prepare("UPDATE employees SET job_title = 'منسق' WHERE id = 2").run();
  await db.prepare("UPDATE employees SET job_title = 'مديرة البرامج' WHERE id = 1").run();
  await db.prepare("INSERT INTO employee_projects (employee_id, funder, share, from_date, to_date) VALUES (2, 'GIZ', 1, '2020-01-01', '2099-12-31')").run();
  const u = {
    emp: await login(db, 'emp@nawaculture.org', 'employee', 2), // موظف أ، مديره 1
    other: await login(db, 'oth@nawaculture.org', 'employee', 4), // ليس من الفريق
    mgr: await login(db, 'mgr@nawaculture.org', 'manager', 1),
    admin: await login(db, 'adm@nawaculture.org', 'admin', null),
  };
  return { db, env, u };
}

const DATA = { meta: { project: 'مشروع أ', donor: 'GIZ', currency: 'ILS' }, items: [{ a: 'ورق', q: '10', p: '2.5' }, { a: 'حبر', q: '1', p: '100' }], sig: [] };

test('totalOf يحسب المجموع من الأصناف ويتجاهل غير الأرقام', () => {
  assert.equal(totalOf(DATA), 125);
  assert.equal(totalOf({ items: [{ q: 'x', p: '5' }] }), 0);
  assert.equal(totalOf({}), 0);
});

test('validateConfig: ينظّف القوائم ويرفض البريد غير الصالح بإفراغه', () => {
  const v = validateConfig({ centers: ['المقر', ''], projects: [{ name: 'م', donor: 'د', budgets: 'بند 1\nبند 2', accountant: { name: 'ريم', email: 'خطأ' } }, { name: '' }] });
  assert.deepEqual(v.config.centers, ['المقر']);
  assert.equal(v.config.projects.length, 1);
  assert.deepEqual(v.config.projects[0].budgets, ['بند 1', 'بند 2']);
  assert.equal(v.config.projects[0].accountant.email, '');
  assert.ok(v.config.signers.financeTitle);
});

test('التعبئة التلقائية: المسمى والمسؤول المباشر وممولو المشاريع النافذة', async () => {
  const { env, u } = await world();
  const r = await call(env, 'GET', '/api/po/prefill', { cookie: u.emp.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.body.prefill.name, 'موظف أ');
  assert.equal(r.body.prefill.title, 'منسق');
  assert.equal(r.body.prefill.manager.name, 'المديرة');
  assert.deepEqual(r.body.prefill.funders, ['GIZ']);
});

test('المسودة: صاحبها ومسؤوله المباشر يريانها ويعدّلانها، وغيرهما لا', async () => {
  const { env, u } = await world();
  const c = await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: DATA, plannedDate: '2027-01-15' } });
  assert.equal(c.status, 200);
  const id = c.body.id;
  const mine = await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie });
  assert.equal(mine.body.order.total, 125);
  assert.equal(mine.body.order.plannedDate, '2027-01-15');
  assert.equal(mine.body.order.data.items[0].a, 'ورق');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.mgr.cookie })).status, 200, 'المسؤول المباشر يرى');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.other.cookie })).status, 404, 'موظف آخر لا يرى');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.admin.cookie })).status, 200);
  const listMgr = await call(env, 'GET', '/api/po', { cookie: u.mgr.cookie });
  assert.deepEqual(listMgr.body.orders.map((o) => o.id), [id]);
  assert.deepEqual((await call(env, 'GET', '/api/po', { cookie: u.other.cookie })).body.orders, []);
  const upd = await call(env, 'PUT', `/api/po/${id}`, { cookie: u.mgr.cookie, body: { data: { ...DATA, items: [{ a: 'ورق', q: '20', p: '2.5' }] }, version: mine.body.order.version } });
  assert.equal(upd.status, 200, 'المسؤول المباشر يعدّل المسودة');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie })).body.order.total, 50);
  assert.equal((await call(env, 'PUT', `/api/po/${id}`, { cookie: u.other.cookie, body: { data: DATA, version: 2 } })).status, 404);
});

test('تعارض الحفظ: نسخة قديمة تُرفض بـ409 ولا تكتب فوق تعديل الطرف الآخر', async () => {
  const { env, u } = await world();
  const id = (await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: DATA } })).body.id;
  assert.equal((await call(env, 'PUT', `/api/po/${id}`, { cookie: u.mgr.cookie, body: { data: DATA, version: 1 } })).status, 200);
  const stale = await call(env, 'PUT', `/api/po/${id}`, { cookie: u.emp.cookie, body: { data: { ...DATA, items: [] }, version: 1 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.version, 2);
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie })).body.order.total, 125);
});

test('الحذف لصاحب المسودة فقط، والإعدادات للمسؤول فقط', async () => {
  const { env, u } = await world();
  const id = (await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: DATA } })).body.id;
  assert.equal((await call(env, 'DELETE', `/api/po/${id}`, { cookie: u.mgr.cookie })).status, 403);
  assert.equal((await call(env, 'DELETE', `/api/po/${id}`, { cookie: u.emp.cookie })).status, 200);
  assert.equal((await call(env, 'PUT', '/api/po/config', { cookie: u.emp.cookie, body: { config: { projects: [] } } })).status, 403);
  const ok = await call(env, 'PUT', '/api/po/config', { cookie: u.admin.cookie, body: { config: { projects: [{ name: 'م', donor: 'GIZ', budgets: ['ب'] }] } } });
  assert.equal(ok.status, 200);
  assert.equal((await call(env, 'GET', '/api/po/config', { cookie: u.emp.cookie })).body.config.projects[0].donor, 'GIZ');
});

test('رفض البيانات الكبيرة والتاريخ غير الصالح', async () => {
  const { env, u } = await world();
  assert.equal((await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: DATA, plannedDate: '15/01/2027' } })).status, 400);
  assert.equal((await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: { items: Array.from({ length: 201 }, () => ({})) } } })).status, 400);
});

test('الإعدادات من الهيكلية: محاسب المشروع والمعتمدون يُختارون من الموظفين وتُقرأ أسماؤهم ومسمياتهم من بطاقاتهم', async () => {
  const { env, u } = await world();
  const cfg = { projects: [{ name: 'م', donor: 'GIZ', budgets: ['ب'], accountantId: 4 }], signers: { financeId: 1, edId: 2 } };
  assert.equal((await call(env, 'PUT', '/api/po/config', { cookie: u.admin.cookie, body: { config: cfg } })).status, 200);
  const emp = (await call(env, 'GET', '/api/po/config', { cookie: u.emp.cookie })).body;
  assert.equal(emp.canManage, false);
  assert.equal(emp.people, undefined, 'الموظف لا يرى قائمة كل الموظفين');
  assert.ok(emp.form.projects[0].accountant.name, 'اسم المحاسب من بطاقته');
  assert.equal(emp.form.signers.financeName, 'المديرة');
  assert.equal(emp.form.signers.financeTitle, 'مديرة البرامج');
  assert.equal(emp.form.signers.edName, 'موظف أ');
  const adm = (await call(env, 'GET', '/api/po/config', { cookie: u.admin.cookie })).body;
  assert.equal(adm.canManage, true);
  assert.ok(adm.people.length >= 3);
  assert.equal(adm.config.projects[0].accountantId, 4);
  const pre = (await call(env, 'GET', '/api/po/prefill', { cookie: u.emp.cookie })).body.prefill;
  assert.ok(Array.isArray(pre.centers), 'المراكز من الهيكلية');
});
