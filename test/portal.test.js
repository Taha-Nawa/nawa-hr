import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';
import { validateApps, visibleTo, DEFAULT_APPS, HR_APP, MAX_APPS } from '../src/worker/portal.js';

async function world() {
  const { db, env } = await apiEnv();
  await seedOrg(db);
  const u = {
    employee: await login(db, 'emp@nawaculture.org', 'employee', 2),
    manager: await login(db, 'mgr@nawaculture.org', 'manager', 1),
    hr: await login(db, 'hr@nawaculture.org', 'hr', 4),
    director: await login(db, 'dir@nawaculture.org', 'director', null),
    admin: await login(db, 'adm@nawaculture.org', 'admin', null),
  };
  return { db, env, u };
}

const SAMPLE = [
  { id: 'all', name: 'للجميع', category: 'media', url: 'https://example.org/all', roles: ['employee', 'manager', 'hr', 'director', 'admin'] },
  { id: 'hronly', name: 'للموارد البشرية', category: 'fin', url: 'https://example.org/hr', roles: ['hr', 'admin'], allow: ['EMP@nawaculture.org'] },
  { id: 'mgrs', name: 'للمدراء', category: 'proj', url: 'https://example.org/mgr', roles: ['manager', 'director', 'admin'], deny: ['mgr@nawaculture.org'] },
  { id: 'off', name: 'معطّل', category: 'it', url: 'https://example.org/off', roles: ['admin'], active: false },
];
const ids = (r) => r.body.apps.map((a) => a.id).sort();

test('visibleTo: الاستبعاد بالبريد يغلب، ثم الإضافة بالبريد، ثم الدور', () => {
  const app = validateApps([SAMPLE[1]]).apps.find((a) => a.id === 'hronly');
  assert.equal(visibleTo({ role: 'employee', email: 'emp@nawaculture.org' }, app), true, 'مضاف بالاسم');
  assert.equal(visibleTo({ role: 'employee', email: 'x@nawaculture.org' }, app), false);
  assert.equal(visibleTo({ role: 'hr', email: 'h@nawaculture.org' }, app), true);
  const denied = { ...app, deny: ['h@nawaculture.org'] };
  assert.equal(visibleTo({ role: 'hr', email: 'H@nawaculture.org' }, denied), false, 'الاستبعاد لا يتأثر بحالة الأحرف');
  assert.equal(visibleTo({ role: 'admin', email: 'a@x.org' }, { ...app, active: false }), false, 'المعطّل لا يظهر');
});

test('التحقق: نظام الشؤون الإدارية لا يُحذف ولا يتحول خارجياً، والروابط الخارجية https فقط', () => {
  const v = validateApps([{ name: 'خارجي', category: 'it', url: 'https://example.org/', roles: [] }]);
  assert.equal(v.apps[0].id, HR_APP.id, 'يعود تلقائياً في أول القائمة');
  const changed = validateApps([{ ...HR_APP, kind: 'external', url: 'https://evil.example/', active: false }]).apps[0];
  assert.equal(changed.url, HR_APP.url);
  assert.equal(changed.kind, 'internal');
  assert.equal(changed.active, true);
  for (const url of ['http://example.org/', 'javascript:alert(1)', 'data:text/html,x', '']) {
    assert.ok(validateApps([{ name: 'x', category: 'it', url, roles: [] }]).error, url);
  }
  assert.ok(validateApps([{ name: 'x', kind: 'internal', category: 'it', url: 'javascript:x', roles: [] }]).error);
  assert.ok(!validateApps([{ name: 'x', kind: 'internal', category: 'it', url: '#/contracts', roles: [] }]).error);
  assert.ok(!validateApps([{ name: 'x', kind: 'internal', category: 'it', url: '/po/', roles: [] }]).error, 'صفحة من نفس الموقع');
  assert.ok(validateApps([{ name: 'x', kind: 'internal', category: 'it', url: '//evil.example/', roles: [] }]).error, 'لا روابط لمواقع أخرى بـ //');
  assert.ok(validateApps([{ name: 'x', category: 'غير', url: 'https://example.org/', roles: [] }]).error, 'تصنيف غير معروف');
  assert.ok(validateApps([{ name: 'x', category: 'it', url: 'https://example.org/', roles: ['guard'] }]).error, 'دور غير معروف');
  assert.ok(validateApps([{ name: 'x', category: 'it', url: 'https://example.org/', roles: [], allow: ['ليس بريداً'] }]).error);
  assert.ok(validateApps(Array.from({ length: MAX_APPS + 1 }, (_, i) => ({ name: `t${i}`, category: 'it', url: 'https://example.org/', roles: [] }))).error);
});

test('بلا قائمة محفوظة: الافتراضيات بحسب الدور، والموظف يرى نظام الشؤون الإدارية', async () => {
  const { env, u } = await world();
  const admin = await call(env, 'GET', '/api/portal', { cookie: u.admin.cookie });
  assert.equal(admin.status, 200);
  assert.equal(admin.body.canManage, true);
  assert.equal(admin.body.apps.length, DEFAULT_APPS.length);
  const emp = await call(env, 'GET', '/api/portal', { cookie: u.employee.cookie });
  assert.equal(emp.body.canManage, false);
  assert.ok(emp.body.apps.some((a) => a.id === 'hr'));
  assert.ok(!emp.body.apps.some((a) => a.id === 'naseej'), 'نسيج للإدارة افتراضياً');
  const online = emp.body.apps.find((a) => a.id === 'online');
  assert.equal(online.kind, 'group');
  assert.ok(online.links.length >= 5, 'بطاقة «نوى على الإنترنت» تحمل روابطها للموظف');
});

test('الحفظ ثم القراءة: الخادم يفلتر ولا يرسل ما لا يحق رؤيته ولا قوائم الاستثناء', async () => {
  const { env, u } = await world();
  const put = await call(env, 'PUT', '/api/portal', { cookie: u.admin.cookie, body: { apps: SAMPLE } });
  assert.equal(put.status, 200);
  const read = async (who) => ids(await call(env, 'GET', '/api/portal', { cookie: u[who].cookie }));
  assert.deepEqual(await read('employee'), ['all', 'hr', 'hronly'], 'الموظف مضاف بالاسم إلى تطبيق الموارد البشرية');
  assert.deepEqual(await read('manager'), ['all', 'hr'], 'المدير مستبعد بالاسم');
  assert.deepEqual(await read('hr'), ['all', 'hr', 'hronly']);
  assert.deepEqual(await read('director'), ['all', 'hr', 'mgrs']);
  assert.deepEqual(await read('admin'), ['all', 'hr', 'hronly', 'mgrs', 'off'], 'المسؤول يرى كل شيء ليديره');
  const raw = JSON.stringify((await call(env, 'GET', '/api/portal', { cookie: u.employee.cookie })).body);
  assert.ok(!raw.includes('example.org/mgr') && !raw.includes('example.org/off'));
  assert.ok(!raw.includes('allow') && !raw.includes('deny') && !raw.includes('mgr@'), 'لا تصل قوائم الاستثناء لغير المسؤول');
});

test('الحفظ للمسؤول فقط ويُسجَّل في التدقيق', async () => {
  const { db, env, u } = await world();
  for (const who of ['employee', 'manager', 'hr', 'director']) {
    assert.equal((await call(env, 'PUT', '/api/portal', { cookie: u[who].cookie, body: { apps: SAMPLE } })).status, 403, who);
  }
  await call(env, 'PUT', '/api/portal', { cookie: u.admin.cookie, body: { apps: SAMPLE } });
  const rows = await db.prepare("SELECT action FROM audit_log WHERE action = 'portal.update'").all();
  assert.equal(rows.results.length, 1);
  const bad = await call(env, 'PUT', '/api/portal', { cookie: u.admin.cookie, body: { apps: [{ name: 'x', category: 'it', url: 'http://x.org', roles: [] }] } });
  assert.equal(bad.status, 400);
});

test('بطاقة المجموعة: روابط https فقط، ومسارها يُحسب من معرّفها', () => {
  const ok = validateApps([{ id: 'grp', name: 'مجموعة', kind: 'group', category: 'media', roles: [], links: [{ name: 'أ', url: 'https://example.org/a' }] }]);
  assert.equal(ok.apps.find((a) => a.id === 'grp').url, '#/portal/app/grp');
  assert.ok(validateApps([{ name: 'م', kind: 'group', category: 'media', roles: [], links: [{ name: 'أ', url: 'javascript:x' }] }]).error);
  assert.ok(validateApps([{ name: 'م', kind: 'group', category: 'media', roles: [] }]).error, 'قائمة الروابط مطلوبة');
});

test('سجل العقود يظهر لمن مُنح «يدير العقود» بالاسم أيّاً كان دوره', () => {
  const c = DEFAULT_APPS.find((a) => a.id === 'contracts');
  assert.equal(visibleTo({ role: 'employee', email: 'e@x.org' }, c), false);
  assert.equal(visibleTo({ role: 'employee', email: 'e@x.org', contracts: 1 }, c), true);
});
