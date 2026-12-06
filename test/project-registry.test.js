import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';
import { projectKey, similar, similarGroups, validateProject } from '../src/worker/project-registry.js';

test('مفتاح المقارنة والتشابه: حالة الأحرف والهمزات والتاء المربوطة وكلمة «مشروع» لا تفرّق', () => {
  assert.equal(projectKey('GIZ - Project'), projectKey('giz'));
  assert.equal(projectKey('مشروع  دعم الأسرة'), projectKey('دعم الاسره'));
  assert.ok(similar('Friends of Waldorf', 'Friends of Waldorf Education'));
  assert.ok(similar('UNDP 2026', 'UNDP-2026'));
  assert.ok(!similar('GIZ', 'UNDP'));
  assert.deepEqual(similarGroups([{ id: 1, name: 'GIZ' }, { id: 2, name: 'giz project' }, { id: 3, name: 'UNDP' }]), [[1, 2]]);
  // اسم يصف مشروعين لا يربطهما في مجموعة واحدة
  assert.deepEqual(similarGroups([
    { id: 1, name: 'مشروع التعافي من صدمة غزة' }, { id: 2, name: 'مشروع التعافي من صدمة غزة الممول من RCDP' },
    { id: 3, name: 'مشروع الشفاء والتعلم' }, { id: 4, name: 'مشروع الشفاء والتعلم الممول من والدروف' },
    { id: 5, name: 'ضمن مشروعين: مشروع التعافي من صدمة غزة ومشروع الشفاء والتعلم' },
  ]), [[1, 2], [3, 4]]);
  assert.equal(validateProject({ name: '' }).error, 'اسم المشروع مطلوب');
  assert.ok(validateProject({ name: 'x', start_date: '2026-05-01', end_date: '2026-01-01' }).error);
});

async function world() {
  const { db, env } = await apiEnv();
  await seedOrg(db);
  const u = {
    hr: await login(db, 'hr@nawaculture.org', 'hr'),
    dir: await login(db, 'dir@nawaculture.org', 'director'),
    emp: await login(db, 'e@nawaculture.org', 'employee', 2),
  };
  const ins = async (name) => (await db.prepare('INSERT INTO projects (name) VALUES (?)').bind(name).run()).meta.last_row_id;
  return { db, env, u, ins };
}
const base = { from: '2026-01-01', to: '2030-12-31' };

test('التوزيع يقبل المشاريع المسجّلة فقط ويكتبها باسمها المعتمد ويربطها برقمها', async () => {
  const { db, env, u, ins } = await world();
  const id = await ins('GIZ');
  const put = (funder) => call(env, 'PUT', '/api/employees/2/projects', { cookie: u.hr.cookie, body: { allocations: [{ funder, share: 1, ...base }] } });
  const bad = await put('مشروع غير موجود');
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /غير موجود في سجل المشاريع/);
  assert.equal((await put('giz')).status, 200);
  const row = await db.prepare('SELECT funder, project_id FROM employee_projects WHERE employee_id = 2').first();
  assert.deepEqual({ ...row }, { funder: 'GIZ', project_id: id });
});

test('الاستيراد من إكسل: الاسم غير المسجّل يُضاف للسجل ويُبلَّغ به، والمسجّل يُربط', async () => {
  const { db, env, u, ins } = await world();
  await ins('GIZ');
  const r = await call(env, 'POST', '/api/import/projects', { cookie: u.hr.cookie, body: { rows: [
    { code: 'NW-002', funder: 'giz', share: 0.5, ...base }, { code: 'NW-002', funder: 'New Donor', share: 0.5, ...base },
    { code: 'NW-003', funder: 'new donor', share: 1, ...base },
  ] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.newProjects, ['New Donor']);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM projects').first('n'), 2);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM employee_projects WHERE project_id IS NULL').first('n'), 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM employee_projects WHERE funder = 'GIZ'").first('n'), 1);
});

test('الدمج: التوزيع يُكتب بالاسم المعتمد، والعقود والمتطوعون لا يُمس نصها بل يبقى اسماً بديلاً؛ وإعادة التسمية تحفظ القديم', async () => {
  const { db, env, u, ins } = await world();
  const a = await ins('GIZ');
  const b = await ins('Giz Germany');
  const c = await ins('أصوات الصمود');
  await db.prepare("INSERT INTO employee_projects (employee_id, funder, share, from_date, to_date, project_id) VALUES (2, 'Giz Germany', 1, '2026-01-01', '2030-12-31', ?)").bind(b).run();
  await db.prepare("INSERT INTO volunteers (name, project) VALUES ('متطوع', ' giz germany ')").run();
  await db.prepare("UPDATE employees SET project = 'أصوات الصمود' WHERE id = 3").run();
  const list = await call(env, 'GET', '/api/projects', { cookie: u.dir.cookie });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.similar, [[a, b]]);
  assert.equal((await call(env, 'POST', '/api/projects/merge', { cookie: u.dir.cookie, body: { into: a, from: [b, c] } })).status, 403, 'المدير العام يطّلع فقط');
  assert.equal((await call(env, 'POST', '/api/projects/merge', { cookie: u.hr.cookie, body: { into: a, from: [b, c] } })).status, 200);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM projects').first('n'), 1);
  assert.deepEqual({ ...(await db.prepare('SELECT funder, project_id FROM employee_projects WHERE employee_id = 2').first()) }, { funder: 'GIZ', project_id: a });
  assert.equal(await db.prepare('SELECT project FROM volunteers').first('project'), ' giz germany ', 'النص المطبوع لا يتغير');
  assert.equal(await db.prepare('SELECT project FROM employees WHERE id = 3').first('project'), 'أصوات الصمود');
  assert.equal(await db.prepare('SELECT name_ar FROM projects WHERE id = ?').bind(a).first('name_ar'), 'أصوات الصمود', 'الاسم العربي من المدمج');
  const after = (await call(env, 'GET', '/api/projects', { cookie: u.hr.cookie })).body.projects[0];
  assert.deepEqual([after.employees, after.volunteers], [1, 1]);
  assert.equal(after.cards, undefined, 'نص بطاقة الموظف لا يُحسب تحميلاً على المشروع');
  assert.deepEqual(after.aliases.sort(), ['Giz Germany', 'أصوات الصمود'].sort());
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'project.merge'").first('n'), 1);

  assert.equal((await call(env, 'PUT', `/api/projects/${a}`, { cookie: u.hr.cookie, body: { name: 'GIZ Gaza', name_ar: 'أصوات الصمود' } })).status, 200);
  assert.equal(await db.prepare('SELECT funder FROM employee_projects WHERE employee_id = 2').first('funder'), 'GIZ Gaza');
  // الاسم القديم صار بديلاً: يُعرف به المشروع في التوزيع والاستيراد
  const put = await call(env, 'PUT', '/api/employees/3/projects', { cookie: u.hr.cookie, body: { allocations: [{ funder: 'giz', share: 1, ...base }] } });
  assert.equal(put.status, 200);
  assert.equal(await db.prepare('SELECT funder FROM employee_projects WHERE employee_id = 3').first('funder'), 'GIZ Gaza');
  assert.equal((await call(env, 'POST', '/api/projects', { cookie: u.hr.cookie, body: { name: 'Giz Germany' } })).status, 400, 'الاسم البديل لا يُنشأ مشروعاً جديداً');
});

test('لا تكرار ولا حذف لمشروع مستخدم؛ الموظف لا يرى السجل', async () => {
  const { db, env, u, ins } = await world();
  const a = await ins('UNDP');
  assert.equal((await call(env, 'POST', '/api/projects', { cookie: u.hr.cookie, body: { name: 'undp ' } })).status, 400);
  assert.equal((await call(env, 'GET', '/api/projects', { cookie: u.emp.cookie })).status, 403);
  await db.prepare("INSERT INTO employee_projects (employee_id, funder, share, from_date, to_date, project_id) VALUES (2, 'UNDP', 1, '2026-01-01', '2030-12-31', ?)").bind(a).run();
  assert.equal((await call(env, 'DELETE', `/api/projects/${a}`, { cookie: u.hr.cookie })).status, 400);
  const n = await call(env, 'POST', '/api/projects', { cookie: u.hr.cookie, body: { name: 'مشروع جديد' } });
  assert.equal(n.status, 200);
  assert.equal((await call(env, 'DELETE', `/api/projects/${n.body.project.id}`, { cookie: u.hr.cookie })).status, 200);
});

test('تفاصيل المشروع: الفترات وما قبلها وبعدها، والعقود لمن له صلاحيتها فقط وبلا بيانات مالية', async () => {
  const { db, env, u, ins } = await world();
  const a = await ins('GIZ');
  const b = await ins('UNDP');
  await db.prepare(`INSERT INTO employee_projects (employee_id, funder, share, from_date, to_date, project_id) VALUES
    (2, 'UNDP', 1, '2025-01-01', '2025-12-31', ?2), (2, 'GIZ', 0.5, '2026-01-01', '2026-12-31', ?1), (2, 'UNDP', 0.5, '2026-01-01', '2026-12-31', ?2)`).bind(a, b).run();
  await db.prepare("INSERT INTO contracts (name, project, d_from, d_to, rate, iban) VALUES ('مقدم', 'giz', '2026-01-01', '2026-06-30', 100, 'PS00')").run();
  const r = await call(env, 'GET', `/api/projects/${a}`, { cookie: u.hr.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.body.allocations.length, 1);
  assert.equal(r.body.others.length, 2, 'ما قبلها وما يتزامن معها');
  assert.equal(r.body.contracts.length, 1);
  assert.equal(r.body.contracts[0].rate, undefined);
  assert.equal(r.body.contracts[0].iban, undefined);
  const dir = await call(env, 'GET', `/api/projects/${a}`, { cookie: u.dir.cookie });
  assert.equal(dir.status, 200);
  assert.equal(dir.body.contracts, null, 'المدير العام بلا صلاحية العقود لا يراها');
  assert.equal((await call(env, 'GET', `/api/projects/${a}`, { cookie: u.emp.cookie })).status, 403);
  assert.equal((await call(env, 'GET', '/api/projects/options', { cookie: u.hr.cookie })).status, 200);
});
