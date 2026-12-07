import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiEnv, login, call, seedOrg } from './helpers/api.js';
import { normalizeBudget, totals, issues, poLines, lineTotal, toIso, fromTemplate, isFinanceDept, diffLines } from '../public/js/budget-lib.js';

const META = { nameAr: 'مشروع أ', nameEn: 'Project A', shortName: 'أ', donor: 'ممول', donorEn: 'Donor', start: '2026-01-01', end: '2026-12-31', currency: 'USD', total: 1150 };
const GOOD = {
  meta: META,
  sections: [{ code: '1', name: 'مواد' }, { code: '2', name: 'كوادر' }],
  lines: [
    { code: '1.1', section: '1', name: 'قرطاسية', nameEn: 'Stationery', kind: 'سلع ومواد', po: 'نعم', qty: 10, unitCost: 15 },
    { code: '2.1', section: '2', name: 'رواتب', nameEn: 'Salaries', kind: 'رواتب وأجور', po: 'لا', qty: 1, months: 10, unitCost: 100 },
  ],
};

test('budget-lib: الحساب والتحقق', () => {
  const b = normalizeBudget(GOOD).budget;
  assert.equal(lineTotal(b.lines[1]), 1000);
  assert.deepEqual(totals(b), { sum: 1150, donor: 1150, other: 0, diff: 0, bySection: { 1: 150, 2: 1000 } });
  assert.deepEqual(issues(b), []);
  assert.deepEqual(poLines(b).map((l) => l.code), ['1.1'], 'الرواتب لا تُطلب بطلب شراء');
  const bad = normalizeBudget({ ...GOOD, meta: { ...META, total: 1000 }, lines: [...GOOD.lines, { code: '1.1', section: '9', name: 'x' }] }).budget;
  const list = issues(bad).join('\n');
  assert.match(list, /الرمز مكرر/); assert.match(list, /غير معرّف/); assert.match(list, /لا يساوي/);
  assert.equal(toIso('05/03/2026'), '2026-03-05'); assert.equal(toIso(46000), '2025-12-09');
  assert.ok(isFinanceDept('الشؤون الإدارية والمالية')); assert.ok(isFinanceDept('دائرة الشؤون المالية والإدارية')); assert.ok(!isFinanceDept('البرامج'));
  assert.equal(normalizeBudget({ lines: [{ code: 'a', share: 80 }] }).budget.lines[0].share, 0.8);
});

test('budget-lib: قراءة القالب ومقارنة البنود', () => {
  const pr = [[], [], [], [], ...[['', 'م أ'], ['', 'P A'], ['', 'ق'], ['', 'د'], ['', 'D'], ['', ''], ['', ''], ['', '01/01/2026'], ['', '31/12/2026'], ['', 'usd'], ['', ''], ['', 150]]];
  const sr = [[], [], [], [], ['1', 'مواد']];
  const lr = [[], [], [], [], ['مثال', '1', '', 'مثال'], ['1.1', '1', '', 'قرطاسية', 'Stationery', 'سلع ومواد', 'نعم', 'حزمة', 10, '', 15, 1, '', '', '', '', 'نشط', '']];
  const r = fromTemplate([{ name: 'بيانات المشروع', rows: pr }, { name: 'الأقسام', rows: sr }, { name: 'بنود الموازنة', rows: lr }]);
  assert.equal(r.budget.meta.currency, 'USD'); assert.equal(r.budget.meta.start, '2026-01-01');
  assert.equal(r.budget.lines.length, 1, 'صف المثال يُتجاهل');
  assert.deepEqual(issues(r.budget), []);
  assert.deepEqual(diffLines({ lines: [] }, r.budget), { added: 1, changed: 0, removed: 0 });
  assert.match(fromTemplate([{ name: 'x', rows: [] }]).error, /ليس قالب/);
});

async function world() {
  const { db, env } = await apiEnv();
  await seedOrg(db);
  await db.prepare("UPDATE employees SET department = 'الشؤون المالية والإدارية' WHERE id IN (3, 4)").run();
  await db.prepare("INSERT INTO projects (id, name) VALUES (10, 'GIZ')").run();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('po_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ centers: [], projects: [], signers: { financeId: 4 } })).run();
  const u = {
    acc: await login(db, 'acc@nawaculture.org', 'employee', 3), // محاسب
    fin: await login(db, 'fin@nawaculture.org', 'employee', 4), // مدير/ة المالية (المعتمِد)
    emp: await login(db, 'emp@nawaculture.org', 'employee', 2),
    hr: await login(db, 'hr@nawaculture.org', 'hr', null),
  };
  return { db, env, u };
}

test('الموازنة: الإسناد، المسودة، الإرسال، الاعتماد، والصلاحيات', async () => {
  const { db, env, u } = await world();
  const acc = await call(env, 'GET', '/api/budgets/accountants', { cookie: u.hr.cookie });
  assert.deepEqual(acc.body.accountants.map((a) => a.id).sort(), [3, 4]);
  assert.equal((await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.hr.cookie, body: { accountantId: 2 } })).status, 400, 'ليس من المالية');
  assert.equal((await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.emp.cookie, body: { accountantId: 3 } })).status, 403);
  assert.equal((await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.hr.cookie, body: { accountantId: 3 } })).status, 200);

  const g0 = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  assert.equal(g0.status, 200); assert.equal(g0.body.status, 'none'); assert.equal(g0.body.canEdit, true);
  assert.equal((await call(env, 'GET', '/api/budgets/10', { cookie: u.emp.cookie })).status, 403);
  assert.equal((await call(env, 'GET', '/api/budgets/10', { cookie: u.hr.cookie })).status, 403, 'الموارد البشرية لا ترى الأرقام');
  const hrList = await call(env, 'GET', '/api/budgets', { cookie: u.hr.cookie });
  assert.equal(hrList.body.budgets[0].accountant, 'موظف ب'); assert.equal(hrList.body.budgets[0].sum, undefined);

  const s = await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: { ...GOOD, meta: { ...META, total: 999 } }, version: 0 } });
  assert.equal(s.status, 200);
  const sub1 = await call(env, 'POST', '/api/budgets/10/submit', { cookie: u.acc.cookie });
  assert.equal(sub1.status, 400); assert.ok(sub1.body.issues.some((x) => /لا يساوي/.test(x)));
  assert.equal((await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: GOOD, version: 99 } })).status, 409);
  assert.equal((await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: GOOD, version: s.body.version } })).status, 200);
  assert.equal((await call(env, 'POST', '/api/budgets/10/approve', { cookie: u.fin.cookie })).status, 400, 'قبل الإرسال');
  assert.equal((await call(env, 'POST', '/api/budgets/10/submit', { cookie: u.acc.cookie })).status, 200);
  assert.equal((await call(env, 'POST', '/api/budgets/10/approve', { cookie: u.acc.cookie })).status, 403, 'المحاسب لا يعتمد');
  assert.equal((await call(env, 'POST', '/api/budgets/10/return', { cookie: u.fin.cookie, body: { note: '' } })).status, 400);
  assert.equal((await call(env, 'POST', '/api/budgets/10/approve', { cookie: u.fin.cookie })).status, 200);

  const lines = await call(env, 'GET', '/api/budgets/lines?project=GIZ', { cookie: u.emp.cookie });
  assert.deepEqual(lines.body.lines.map((l) => l.code), ['1.1']);
  assert.equal(lines.body.lines[0].unitCost, undefined, 'بلا مبالغ');
  assert.equal(lines.body.accountant.name, 'موظف ب');
  const p = await db.prepare('SELECT start_date, end_date FROM projects WHERE id = 10').first();
  assert.deepEqual(p, { start_date: '2026-01-01', end_date: '2026-12-31' });

  // تعديل بعد الاعتماد: مسودة جديدة والبنود المعتمدة باقية للطلبات
  const g1 = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: { ...GOOD, lines: GOOD.lines.slice(1) }, version: g1.body.version } });
  const l2 = await call(env, 'GET', '/api/budgets/lines?project=GIZ', { cookie: u.emp.cookie });
  assert.deepEqual(l2.body.lines.map((l) => l.code), ['1.1']);
  const log = await call(env, 'GET', '/api/budgets/10/log', { cookie: u.fin.cookie });
  assert.ok(log.body.log.some((x) => x.action === 'budget.approve'));
});

test('الترحيل 0042: بنود القوائم السابقة تصير مسودة موازنة، والمحاسب يُنقل إن كان من المالية', async () => {
  const { readFileSync } = await import('node:fs');
  const { db, env, u } = await world();
  await db.prepare("INSERT INTO projects (id, name) VALUES (11, 'UNDP')").run();
  await db.prepare("UPDATE settings SET value = ? WHERE key = 'po_config'").bind(JSON.stringify({ centers: [], projects: [
    { name: 'GIZ', donor: 'ألمانيا', budgets: ['قرطاسية', '', 'مواصلات'], accountantId: 3 },
    { name: 'undp', budgets: ['ضيافة'], accountantId: 2 },
    { name: 'غير موجود', budgets: ['س'] },
  ], signers: { financeId: 4 } })).run();
  const sql = readFileSync(new URL('../migrations/0042_budgets_from_po_lists.sql', import.meta.url), 'utf8');
  for (const st of sql.split(/;\s*\n/).map((x) => x.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)) await db.prepare(st).run();
  const g = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  assert.equal(g.status, 200, 'المحاسب المنقول يرى موازنة مشروعه');
  assert.equal(g.body.status, 'draft');
  assert.deepEqual(g.body.budget.lines.map((l) => [l.code, l.name, l.po]), [['1.1', 'قرطاسية', true], ['1.3', 'مواصلات', true]]);
  assert.equal(g.body.budget.meta.donor, 'ألمانيا');
  const p11 = await db.prepare('SELECT accountant_id AS a FROM projects WHERE id = 11').first();
  assert.equal(p11.a, null, 'موظف خارج المالية لا يُنقل محاسباً');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM project_budgets').first()).n, 2);
});

test('نقل البنود السابقة من القوائم وطلبات الشراء كبنود منفصلة لكل مشروع، ومحاسب المشروع في تعبئة الطلب', async () => {
  const { db, env, u } = await world();
  await db.prepare("UPDATE settings SET value = ? WHERE key = 'po_config'").bind(JSON.stringify({ centers: [], projects: [{ name: 'GIZ', donor: 'د', budgets: ['قرطاسية'] }], signers: { financeId: 4 } })).run();
  await db.prepare("UPDATE projects SET accountant_id = 3, name_ar = 'أصوات الصمود' WHERE id = 10").run();
  await db.prepare("INSERT INTO employee_projects (employee_id, funder, project_id, share, from_date, to_date) VALUES (2, 'GIZ', 10, 1, '2020-01-01', '2099-12-31')").run();
  const mk = (project, budget) => call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: { meta: { project, budget }, items: [], sig: [] } } });
  await mk('أصوات الصمود', 'مواصلات'); await mk('GIZ', '1.1 قرطاسية'); await mk('GIZ', 'ضيافة'); await mk('مجهول', 'س');
  const l = await call(env, 'GET', '/api/budgets', { cookie: u.fin.cookie });
  assert.equal(l.status, 200, JSON.stringify(l.body)); assert.equal(l.body.imported.added, 3);
  const g = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  assert.deepEqual(g.body.budget.lines.map((x) => x.name).sort(), ['ضيافة', 'قرطاسية', 'مواصلات']);
  const again = await call(env, 'POST', '/api/budgets/import-history', { cookie: u.fin.cookie });
  assert.equal(again.body.added, 0, 'لا تكرار');
  const pre = await call(env, 'GET', '/api/po/prefill', { cookie: u.emp.cookie });
  assert.equal(pre.body.prefill.projectsMine, true);
  assert.deepEqual(pre.body.prefill.projects.map((p) => [p.nameAr, p.accountant]), [['أصوات الصمود', 'موظف ب']]);
});

test('نقل البنود: مطابقة «الممول / العنوان» بالعنوان وحده، وبنود كل مشروع لا تختلط بغيره', async () => {
  const { db, env, u } = await world();
  await db.prepare("INSERT INTO projects (id, name) VALUES (20, 'GIZ / Voices of Survival: Empowering Children'), (21, 'RCDP / Healing Gaza’s Trauma')").run();
  await db.prepare("UPDATE settings SET value = ? WHERE key = 'po_config'").bind(JSON.stringify({ centers: [], projects: [
    { name: 'Voices of Survival: Empowering Children', budgets: ['أ', 'ب'] }, { name: "Healing Gaza's Trauma", budgets: ['ج'] }], signers: { financeId: 4 } })).run();
  await call(env, 'GET', '/api/budgets', { cookie: u.fin.cookie });
  const a = await call(env, 'GET', '/api/budgets/20', { cookie: u.fin.cookie });
  const b = await call(env, 'GET', '/api/budgets/21', { cookie: u.fin.cookie });
  const c = await call(env, 'GET', '/api/budgets/10', { cookie: u.fin.cookie });
  assert.deepEqual(a.body.budget.lines.map((l) => l.name), ['أ', 'ب']);
  assert.deepEqual(b.body.budget.lines.map((l) => l.name), ['ج']);
  assert.equal(c.body.status, 'none'); assert.equal(c.body.budget.lines.length, 0);
});

test('بيانات المشروع الفارغة تُعبّأ من نظام الشؤون الإدارية وتُعلَّم «تلقائي»', async () => {
  const { db, env, u } = await world();
  await db.prepare("UPDATE projects SET name = 'Gesellschaft für Internationale Zusammenarbeit (GIZ)/ Voices of Survival', name_ar = 'أصوات الصمود: تمكين أطفال غزة', donor = 'Gesellschaft für Internationale Zusammenarbeit (GIZ)', accountant_id = 3 WHERE id = 10").run();
  await db.prepare("INSERT INTO employee_projects (employee_id, funder, project_id, share, from_date, to_date) VALUES (2, 'x', 10, 1, '2026-02-01', '2026-11-30')").run();
  const g = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  const m = g.body.budget.meta;
  assert.equal(m.nameEn, 'Voices of Survival');
  assert.equal(m.donorEn, 'Gesellschaft für Internationale Zusammenarbeit (GIZ)');
  assert.equal(m.shortName, 'أصوات الصمود');
  assert.equal(m.start || '', '', 'تواريخ التوزيع ليست تواريخ المشروع'); assert.equal(m.end || '', '');
  assert.ok(g.body.auto.includes('nameEn') && g.body.auto.includes('shortName'));
});

test('الاسم الإنجليزي المنقول في خانة العربي يُنقل إلى خانته', async () => {
  const { db, env, u } = await world();
  await db.prepare("UPDATE projects SET accountant_id = 3 WHERE id = 10").run();
  await db.prepare("INSERT INTO project_budgets (project_id, draft) VALUES (10, ?)").bind(JSON.stringify({ meta: {}, sections: [{ code: '1', name: 'س' }], lines: [{ code: '1.1', section: '1', name: 'External audit', nameEn: '' }, { code: '1.2', section: '1', name: 'ضيافة', nameEn: '' }] })).run();
  const g = await call(env, 'GET', '/api/budgets/10', { cookie: u.acc.cookie });
  assert.deepEqual(g.body.budget.lines.map((l) => [l.name, l.nameEn]), [['', 'External audit'], ['ضيافة', '']]);
});

test('أنواع الصرف: قائمة مشتركة، ونوع جديد يُضاف عند الحفظ، والمسؤول/المالية يعدّلانها', async () => {
  const { env, u } = await world();
  await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.hr.cookie, body: { accountantId: 3 } });
  const k0 = await call(env, 'GET', '/api/budgets/kinds', { cookie: u.emp.cookie });
  assert.ok(k0.body.kinds.includes('خدمات'));
  const b = { ...GOOD, lines: [{ ...GOOD.lines[0], kind: 'تدقيق ومراجعة' }, GOOD.lines[1]] };
  assert.equal((await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: b, version: 0 } })).status, 200);
  const k1 = await call(env, 'GET', '/api/budgets/kinds', { cookie: u.emp.cookie });
  assert.ok(k1.body.kinds.includes('تدقيق ومراجعة'));
  assert.equal((await call(env, 'PUT', '/api/budgets/kinds', { cookie: u.acc.cookie, body: { kinds: ['أ'] } })).status, 403);
  const k2 = await call(env, 'PUT', '/api/budgets/kinds', { cookie: u.fin.cookie, body: { kinds: ['خدمات', ' خدمات ', 'سلع'] } });
  assert.deepEqual(k2.body.kinds, ['خدمات', 'سلع']);
});

test('حدود الشراء: الآلية حسب القيمة، وحدود المشروع المعتمدة تعلو العامة', async () => {
  const { pickMethod, normalizeProc } = await import('../public/js/budget-lib.js');
  const gen = { currency: 'ILS', tiers: [{ max: 1000, method: 'direct', quotes: 1 }, { max: 20000, method: 'rfq', quotes: 3 }, { max: null, method: 'tender' }] };
  assert.equal(pickMethod(1000, 'ILS', gen).method, 'direct');
  assert.equal(pickMethod(1000.5, 'ILS', gen).method, 'rfq');
  assert.equal(pickMethod(99999, 'ILS', gen).method, 'tender');
  assert.equal(pickMethod(300, 'USD', gen, 3.5, 'USD').method, 'rfq', '300$ × 3.5 = 1050₪');
  assert.match(pickMethod(10, 'EUR', gen).error, /سعر صرف/);
  assert.match(pickMethod(10, 'ILS', { tiers: [] }).error, /لم تُحدَّد/);
  assert.equal(normalizeProc({ tiers: [{ max: 'x', method: 'bad' }] }).tiers[0].method, 'direct');

  const { env, u, db } = await world();
  await db.prepare("UPDATE settings SET value = ? WHERE key = 'po_config'").bind(JSON.stringify({ centers: [], projects: [], signers: { financeId: 4 }, procurement: gen })).run();
  await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.hr.cookie, body: { accountantId: 3 } });
  let l = await call(env, 'GET', '/api/budgets/lines?project=GIZ', { cookie: u.emp.cookie });
  assert.equal(l.body.procurement.source, 'general');
  const own = { ...GOOD, meta: { ...GOOD.meta, procurement: { mode: 'custom', currency: 'USD', tiers: [{ max: 500, method: 'direct', quotes: 1 }, { max: null, method: 'tender' }] } } };
  await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: own, version: 0 } });
  await call(env, 'POST', '/api/budgets/10/submit', { cookie: u.acc.cookie });
  await call(env, 'POST', '/api/budgets/10/approve', { cookie: u.fin.cookie });
  l = await call(env, 'GET', '/api/budgets/lines?project=GIZ', { cookie: u.emp.cookie });
  assert.equal(l.body.procurement.source, 'project'); assert.equal(l.body.procurement.currency, 'USD');
});

test('استهلاك الموازنة: المعتمد وقيد الاعتماد لكل بند، ورصيد البند عند قرار الطلب', async () => {
  const { env, u, db } = await world();
  await call(env, 'PUT', '/api/projects/10/accountant', { cookie: u.hr.cookie, body: { accountantId: 3 } });
  await call(env, 'PUT', '/api/budgets/10', { cookie: u.acc.cookie, body: { budget: GOOD, version: 0 } }); // 1.1 = 150 USD
  await call(env, 'POST', '/api/budgets/10/submit', { cookie: u.acc.cookie });
  await call(env, 'POST', '/api/budgets/10/approve', { cookie: u.fin.cookie });
  const mk = async (budget, q, p, status) => {
    const id = (await call(env, 'POST', '/api/po', { cookie: u.emp.cookie, body: { data: { meta: { project: 'GIZ', budget, currency: 'USD' }, items: [{ a: 'x', q, p }], sig: [] } } })).body.id;
    await db.prepare('UPDATE purchase_orders SET status = ? WHERE id = ?').bind(status, id).run();
    return id;
  };
  await mk('1.1 قرطاسية', '1', '100', 'approved');
  await mk('قرطاسية', '1', '30', 'submitted');
  const cur = await mk('1.1', '1', '40', 'submitted');
  const sp = await call(env, 'GET', '/api/budgets/10/spend', { cookie: u.acc.cookie });
  assert.deepEqual(sp.body.lines['1.1'], { approved: 100, pending: 70, count: 3 });
  const c = await call(env, 'GET', `/api/po/${cur}/budget-check`, { cookie: u.fin.cookie });
  assert.equal(c.body.amount, 150); assert.equal(c.body.approved, 100); assert.equal(c.body.pending, 30);
  assert.equal(c.body.remaining, 20); assert.equal(c.body.after, -20); assert.equal(c.body.level, 'over');
  assert.equal((await call(env, 'GET', `/api/po/${cur}/budget-check`, { cookie: u.emp.cookie })).status, 403, 'مقدّم الطلب لا يرى المبالغ');
});
