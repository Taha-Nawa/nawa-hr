import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';

// 1 المديرة (مسؤولة 2 و3)، 2 مقدّم الطلب، 3 محاسب، 4 المالية، 5 التنفيذية
async function world(chain) {
  const { db, env } = await apiEnv();
  await seedOrg(db);
  await db.prepare("INSERT INTO employees (id, code, name, status) VALUES (5, 'NW-005', 'التنفيذية', 'active')").run().catch(async () => {
    await db.prepare("INSERT INTO employees (id, code, name) VALUES (5, 'NW-005', 'التنفيذية')").run();
  });
  await db.prepare("UPDATE employees SET department = 'الشؤون المالية والإدارية' WHERE id IN (3, 4)").run();
  await db.prepare("INSERT INTO projects (id, name, accountant_id) VALUES (10, 'GIZ / Voices', 3)").run();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('po_config', ?)").bind(JSON.stringify({ centers: [], projects: [], signers: { financeId: 4, edId: 5 }, ...(chain ? { chain } : {}) })).run();
  const u = {
    emp: await login(db, 'emp@nawaculture.org', 'employee', 2),
    mgr: await login(db, 'mgr@nawaculture.org', 'manager', 1),
    acc: await login(db, 'acc@nawaculture.org', 'employee', 3),
    fin: await login(db, 'fin@nawaculture.org', 'employee', 4),
    ed: await login(db, 'ed@nawaculture.org', 'employee', 5),
    oth: await login(db, 'oth@nawaculture.org', 'employee', null),
  };
  const DATA = { meta: { project: 'Voices', budget: '1.1 قرطاسية', currency: 'ILS' }, items: [{ a: 'ورق', q: '10', p: '2.5' }], sig: [] };
  const id = (await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: DATA, title: 'قرطاسية' } })).body.id;
  return { db, env, u, id };
}
const decide = (env, u, id, action, note) => call(env, 'POST', `/api/po/${id}/decide`, { cookie: u.cookie, body: { action, note, budgetOk: true } });

test('السلسلة الكاملة: ترقيم، كل معتمِد في دوره، ثم الاعتماد النهائي', async () => {
  const { env, u, id } = await world();
  const s = await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.match(s.body.number, /^PO-\d{4}-0001$/);
  assert.equal(s.body.step, 'manager');
  assert.equal((await decide(env, u.acc, id, 'approve')).status, 403, 'ليس دوره بعد');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.acc.cookie })).status, 200, 'المحاسب في السلسلة يرى الطلب');
  assert.equal((await call(env, 'GET', `/api/po/${id}`, { cookie: u.oth.cookie })).status, 404);
  for (const [who, next] of [[u.mgr, 'accountant'], [u.acc, 'finance'], [u.fin, 'ed']]) {
    const r = await decide(env, who, id, 'approve', '');
    assert.equal(r.status, 200); assert.equal(r.body.step, next);
  }
  const last = await decide(env, u.ed, id, 'approve');
  assert.equal(last.body.status, 'approved');
  const g = await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie });
  assert.deepEqual(g.body.order.chain.map((x) => x.status), ['approved', 'approved', 'approved', 'approved']);
  assert.equal((await call(env, 'PUT', `/api/po/${id}`, { cookie: u.emp.cookie, body: { data: {}, version: g.body.order.version } })).status, 403, 'لا تعديل بعد التقديم');
  const ev = await call(env, 'GET', `/api/po/${id}/events`, { cookie: u.fin.cookie });
  assert.deepEqual(ev.body.events.map((e) => e.kind), ['submit', 'approve', 'approve', 'approve', 'approve']);
  const list = await call(env, 'GET', '/api/po', { cookie: u.fin.cookie });
  assert.equal(list.body.orders.length, 1, 'يظهر في قائمة المعتمِد');
});

test('الإرجاع للتعديل يعيده مسودة بملاحظة، والرفض نهائي، والتخطّي حسب الإعدادات', async () => {
  const { env, u, id } = await world({ finance: { mode: 'skip' }, ed: { mode: 'person', id: 4 } });
  await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  assert.equal((await decide(env, u.mgr, id, 'return', '')).status, 400, 'الإرجاع يحتاج سبباً');
  const r = await decide(env, u.mgr, id, 'return', 'أضف عرض سعر');
  assert.equal(r.body.status, 'draft');
  let g = await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie });
  assert.equal(g.body.order.returnNote, 'أضف عرض سعر'); assert.equal(g.body.order.canEdit, true);
  const s2 = await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  assert.match(s2.body.number, /0001$/, 'الرقم نفسه بعد إعادة التقديم');
  g = await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie });
  assert.deepEqual(g.body.order.chain.map((x) => [x.key, x.status, x.employeeId]), [['manager', 'pending', 1], ['accountant', 'pending', 3], ['finance', 'skipped', null], ['ed', 'pending', 4]]);
  await decide(env, u.mgr, id, 'approve'); await decide(env, u.acc, id, 'approve');
  assert.equal((await call(env, 'POST', `/api/po/${id}/note`, { cookie: u.fin.cookie, body: { note: 'هل يوجد مورد آخر؟' } })).status, 200);
  const x = await decide(env, u.fin, id, 'reject', 'خارج الموازنة');
  assert.equal(x.body.status, 'rejected');
  assert.equal((await decide(env, u.fin, id, 'approve')).status, 400);
});

test('لا يُقدَّم طلب ناقص، وتُتخطّى خطوة معتمِدها هو مقدّم الطلب', async () => {
  const { env, u, db } = await world();
  const bad = (await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: { meta: {}, items: [], sig: [] } } })).body.id;
  const r = await call(env, 'POST', `/api/po/${bad}/submit`, { cookie: u.emp.cookie });
  assert.equal(r.status, 400); assert.match(r.body.error, /اسم المشروع/);
  // المحاسب يقدّم طلباً لمشروعه: خطوة المحاسب تُتخطّى
  await db.prepare('UPDATE employees SET manager_id = 1 WHERE id = 3').run();
  const DATA = { meta: { project: 'Voices', budget: 'x', currency: 'ILS' }, items: [{ a: 'ورق', q: '1', p: '5' }], sig: [] };
  const id2 = (await call(env, 'POST', '/api/po', { cookie: u.acc.cookie, body: { data: DATA } })).body.id;
  const s = await call(env, 'POST', `/api/po/${id2}/submit`, { cookie: u.acc.cookie });
  assert.match(s.body.number, /0001$/);
  const g = await call(env, 'GET', `/api/po/${id2}`, { cookie: u.acc.cookie });
  assert.equal(g.body.order.chain.find((x) => x.key === 'accountant').status, 'skipped');
});

test('لا اعتماد تلقائي لطلب تُخطّيت كل خطواته', async () => {
  const { env, u, id } = await world({ manager: { mode: 'skip' }, accountant: { mode: 'skip' }, finance: { mode: 'skip' }, ed: { mode: 'skip' } });
  const r = await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  assert.equal(r.status, 400); assert.match(r.body.error, /سلسلة الاعتماد/);
});

test('المحاسب يقرّر هل يسمح بند الموازنة: لا اعتماد دون تأكيد، ويُحفظ القرار في السلسلة', async () => {
  const { env, u, id } = await world({ manager: { mode: 'skip' } });
  await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  const r = await call(env, 'POST', `/api/po/${id}/decide`, { cookie: u.acc.cookie, body: { action: 'approve' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /يسمح/);
  assert.equal((await call(env, 'POST', `/api/po/${id}/decide`, { cookie: u.acc.cookie, body: { action: 'approve', budgetOk: true, note: 'ضمن البند 1.1' } })).status, 200);
  const g = await call(env, 'GET', `/api/po/${id}`, { cookie: u.emp.cookie });
  const acc = g.body.order.chain.find((x) => x.key === 'accountant');
  assert.equal(acc.budgetOk, true); assert.equal(acc.note, 'ضمن البند 1.1');
});

test('عدّاد «بانتظارك»: طلبات بانتظار الاعتماد وطلبات أُرجعت', async () => {
  const { env, u, id } = await world();
  await call(env, 'POST', `/api/po/${id}/submit`, { cookie: u.emp.cookie });
  assert.equal((await call(env, 'GET', '/api/po-inbox', { cookie: u.mgr.cookie })).body.pending, 1);
  assert.equal((await call(env, 'GET', '/api/po-inbox', { cookie: u.acc.cookie })).body.pending, 0);
  await call(env, 'POST', `/api/po/${id}/decide`, { cookie: u.mgr.cookie, body: { action: 'return', note: 'عدّل' } });
  const x = await call(env, 'GET', '/api/po-inbox', { cookie: u.emp.cookie });
  assert.equal(x.body.returned, 1); assert.equal(x.body.total, 1);
});
