/**
 * واجهة الإدارة (بجلسة كوكي). كل معالج يبدأ بالتفويض عبر authz.js ويكتب سجل تدقيق مع كل تعديل.
 * لا يصل أي شيء إلى القاعدة قبل التحقق من الدور والنطاق.
 */
import { json, isDate, clip, randomToken, sha256hex, localDate, nowOf } from './util.js';
import {
  ssoConfig, verifyIdToken, emailOf, issueNonce, consumeNonce, createSession, cookieHeader, currentUser, destroySession,
  userForEmail, readCookie, COOKIE,
} from './auth.js';
import { can, canReadEmployee, employeeScope, ROLES } from './authz.js';
import { loadWorkSettings, validateWorkSettings } from './settings.js';
import { ingestMoves, MAX_MOVES } from './gate.js';
import { recomputeSlice, tzOf } from './close.js';
import { validateAllocations, replaceStatements } from './projects.js';
import { timesheetReport } from './reports.js';
import { loadLinks, validateLinks, visibleTo } from './links.js';
import { registerRequestRoutes } from './requests.js';
import { registerBalanceRoutes } from './balances.js';
import { registerEmergencyRoutes } from './emergency.js';
import { registerTimesheetSettings } from './timesheet-settings.js';
import { registerMailStatus } from './mail-status.js';
import { registerUserBulk } from './users-bulk.js';
import { registerGateRoutes } from './gates.js';
import { registerVolunteerRoutes } from './volunteers.js';
import { registerProviderRoutes } from './providers.js';
import { registerContractRoutes } from './contracts.js';
import { registerMaternityRoutes } from './maternity.js';
import { registerSpecialLeaveRoutes } from './special-leaves.js';
import { registerDeputyRoutes } from './deputies.js';
import { registerDashboardRoutes } from './dashboard.js';
import { registerAnnouncementRoutes } from './announcements.js';
import { registerUnclosedRoutes } from './unclosed.js';
import { registerExceptionRoutes } from './exceptions.js';
import { validLat, validLng } from '../engine/geo.js';
import { registerInsightRoutes } from './insights.js';
import { registerReportHeaderRoutes } from './report-header.js';
import { registerSheetRoutes } from './sheets.js';
import { registerBackupRoutes } from './backup.js';
import { registerMonthlyReportRoutes } from './monthly-report.js';
import { registerWorkLogRoutes } from './work-log.js';
import { registerManualRoutes } from './manual.js';
import { registerOrgRoutes, closeAccessStatements } from './org.js';
import { registerPlanRoutes } from './plans.js';
import { registerPortalRoutes } from './portal.js';
import { registerPoRoutes } from './po.js';
import { registerProjectRoutes, findProject } from './project-registry.js';
import { registerBudgetRoutes } from './budgets.js';
import { registerNaseejRoutes } from './naseej.js';
import { registerMailPrefRoutes } from './mail-prefs.js';
import { registerLoginRoutes, resetLoginStatements, DEVICE_COOKIE, clearDeviceCookie } from './login.js';

const MAX_BODY = 64 * 1024;
const MAX_RANGE_DAYS = 366;

const forbidden = () => json({ ok: false, error: 'لا تملك صلاحية هذا الإجراء' }, 403);
const notFound = (what = 'العنصر') => json({ ok: false, error: `${what} غير موجود` }, 404);
const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

function auditStmt(db, user, action, entity, entityId, detail) {
  return db
    .prepare('INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(user?.email || 'system', action, entity ?? null, entityId == null ? null : String(entityId), detail == null ? null : JSON.stringify(detail).slice(0, 2000));
}

async function readJson(request, limit = MAX_BODY) {
  const ct = request.headers.get('content-type') || '';
  if (!ct.includes('application/json')) return { error: bad('نوع المحتوى يجب أن يكون JSON', 415) };
  const text = await request.text();
  if (text.length > limit) return { error: bad('الطلب أكبر من المسموح', 413) };
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? { body: v } : { error: bad('صيغة الطلب غير صالحة') };
  } catch {
    return { error: bad('صيغة الطلب غير صالحة') };
  }
}

const isUnique = (e) => /UNIQUE/i.test(String(e?.message || e));
const isForeignKey = (e) => /FOREIGN KEY/i.test(String(e?.message || e));
const badRef = () => bad('المركز أو المدير أو الموظف المشار إليه غير موجود');

const CENTER_KINDS = ['center', 'point'];
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{1,19}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------- المسارات
const routes = [];
const add = (method, pattern, handler, { auth = true } = {}) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler, auth });

registerRequestRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerBalanceRoutes(add, { bad, forbidden, readJson, auditStmt });
registerEmergencyRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerTimesheetSettings(add, { bad, forbidden, readJson, auditStmt });
registerMailStatus(add, { forbidden, auditStmt });
registerUserBulk(add, { bad, forbidden, readJson, auditStmt });
registerGateRoutes(add, { forbidden });
registerVolunteerRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerProviderRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerContractRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerMaternityRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerSpecialLeaveRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerDeputyRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerDashboardRoutes(add, { bad, forbidden });
registerAnnouncementRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerUnclosedRoutes(add, { bad, readJson, auditStmt });
registerExceptionRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerInsightRoutes(add, { bad, forbidden, readJson, auditStmt });
registerReportHeaderRoutes(add, { bad, forbidden, auditStmt });
registerSheetRoutes(add, { bad });
registerBackupRoutes(add, { bad, readJson, auditStmt });
registerMonthlyReportRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerWorkLogRoutes(add, { bad, forbidden, notFound, readJson });
registerManualRoutes(add, { bad, forbidden, readJson, auditStmt });
registerOrgRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerPlanRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerPortalRoutes(add, { bad, forbidden, readJson, auditStmt, can });
registerPoRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerProjectRoutes(add, { bad, forbidden, notFound, readJson, auditStmt, can, today: (env) => localDate(tzOf(env), nowOf(env)) });
registerBudgetRoutes(add, { bad, forbidden, notFound, readJson, auditStmt });
registerNaseejRoutes(add, { bad, forbidden, readJson, auditStmt, can });
registerMailPrefRoutes(add, { bad, readJson });
const { establish } = registerLoginRoutes(add, { bad, readJson, auditStmt });

/** يُرجع Response أو null إن لم يطابق أي مسار. */
export async function handleApi(request, env, url, execCtx) {
  const route = routes.find((r) => r.method === request.method && r.re.test(url.pathname));
  if (!route) {
    return routes.some((r) => r.re.test(url.pathname)) ? json({ ok: false, error: 'طريقة غير مدعومة' }, 405) : null;
  }
  const params = url.pathname.match(route.re).groups || {};

  // حماية CSRF للتعديلات: الأصل يجب أن يطابق نطاقنا (الكوكي SameSite=Lax تكمّلها).
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (!origin || origin !== url.origin) return json({ ok: false, error: 'أصل الطلب غير مسموح' }, 403);
  }

  // defer: عمل يكمل بعد الرد (إرسال بريد). بلا waitUntil (الاختبارات) يُعاد الوعد ليُنتظر.
  const defer = (p) => (execCtx?.waitUntil ? void execCtx.waitUntil(p) : p);
  const ctx = { request, env, db: env.DB, url, params, user: null, defer };
  if (route.auth) {
    ctx.user = await currentUser(env.DB, request, localDate(tzOf(env), nowOf(env)));
    if (!ctx.user) return json({ ok: false, error: 'سجّل الدخول أولاً' }, 401);
  }
  return route.handler(ctx);
}

// ---------------------------------------------------------------- الدخول
add('POST', '/api/auth/start', async ({ env, db }) => {
  const cfg = ssoConfig(env);
  if (!cfg) return bad('الدخول الموحّد غير مُعدّ بعد', 503);
  return json({ ok: true, nonce: await issueNonce(db), tenant: cfg.tenant, clientId: cfg.clientId });
}, { auth: false });

add('POST', '/api/auth/session', async (ctx) => {
  const { request, env, db } = ctx;
  const cfg = ssoConfig(env);
  if (!cfg) return bad('الدخول الموحّد غير مُعدّ بعد', 503);
  const { body, error } = await readJson(request);
  if (error) return error;
  let claims;
  try {
    claims = await verifyIdToken(body.idToken, cfg);
  } catch (e) {
    console.warn('login rejected:', e.message);
    return bad('تعذّر التحقق من حساب Microsoft', 401);
  }
  if (!(await consumeNonce(db, claims.nonce))) return bad('انتهت صلاحية طلب الدخول، أعد المحاولة', 401);
  const email = emailOf(claims);
  const user = email && (await userForEmail(db, email));
  // نذكر للشخص البريد الذي أرجعته Microsoft (هو بريده هو، موثَّق بالتوكن) ليعرف المسؤول ما يُسجَّل بالضبط
  if (!user) return json({ ok: false, error: `حسابك${email ? ` (⁦${email}⁩)` : ''} غير مسجّل في النظام، راجع الموارد البشرية`, code: 'not_registered', email: email || null }, 403);
  return establish(ctx, user, 'microsoft', { remember: body.remember === true });
}, { auth: false });

add('POST', '/api/auth/logout', async ({ request, db }) => {
  await destroySession(db, request);
  const res = json({ ok: true });
  res.headers.append('set-cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  // الجهاز المتذكَّر: يبقى لكن لا يدخل تلقائياً بعد خروج صريح («متابعة كـ…»)، أو يُنسى كلياً إن طُلب ذلك.
  const dev = readCookie(request, DEVICE_COOKIE);
  if (dev && dev.length >= 32 && dev.length <= 200) {
    let forget = false;
    try {
      forget = (await request.json()).forget === true;
    } catch { /* بلا جسم */ }
    const th = await sha256hex(dev);
    if (forget) {
      await db.prepare('DELETE FROM trusted_devices WHERE token_hash = ?').bind(th).run();
      res.headers.append('set-cookie', clearDeviceCookie());
    } else {
      await db.prepare('UPDATE trusted_devices SET auto = 0 WHERE token_hash = ?').bind(th).run();
    }
  }
  return res;
}, { auth: false });

add('GET', '/api/me', async ({ user, db }) => {
  const { hasPin, ...rest } = user;
  // من ينوب عنهم اليوم (أسماؤهم للافتتاحية في الواجهة)
  const acting = rest.actingFor?.length ? (await db.prepare('SELECT id, name FROM employees WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(rest.actingFor)).all()).results : [];
  return json({ ok: true, user: { ...rest, actingFor: acting, pin: !!hasPin } });
});

// ---------------------------------------------------------------- الموظفون
const EMP_COLS = `e.id, e.code, e.name, e.email, e.center_id AS centerId, c.name AS center, e.manager_id AS managerId,
  e.status, e.photo_url AS photo, e.start_date AS startDate, e.end_date AS endDate,
  e.job_title AS jobTitle, e.department, e.contract_type AS contractType, e.project, e.manager_label AS managerLabel,
  e.name_en AS nameEn, e.job_title_en AS jobTitleEn, e.department_en AS departmentEn, e.manager_label_en AS managerLabelEn, c.name_en AS centerEn`;
const TEXT_FIELDS = {
  jobTitle: 'job_title', department: 'department', contractType: 'contract_type', project: 'project', managerLabel: 'manager_label',
  nameEn: 'name_en', jobTitleEn: 'job_title_en', departmentEn: 'department_en', managerLabelEn: 'manager_label_en',
};

add('GET', '/api/employees', async ({ db, user }) => {
  const scope = employeeScope(user);
  const r = await db
    .prepare(`SELECT ${EMP_COLS} FROM employees e LEFT JOIN centers c ON c.id = e.center_id WHERE ${scope.sql} ORDER BY e.code`)
    .bind(...scope.params)
    .all();
  return json({ ok: true, employees: r.results });
});

add('POST', '/api/employees', async ({ request, db, user }) => {
  if (!can(user, 'employee.create')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const code = clip(body.code, 20);
  const name = clip(body.name, 120);
  const email = clip(body.email, 200);
  const card = clip(body.card, 120);
  if (!code || !CODE_RE.test(code)) return bad('الكود غير صالح (حروف وأرقام وشرطة، 2–20)');
  if (!name || name.length < 2) return bad('الاسم مطلوب');
  if (email && !EMAIL_RE.test(email)) return bad('البريد غير صالح');
  const centerId = body.centerId ?? null;
  const managerId = body.managerId ?? null;
  const photo = body.photo === undefined ? null : PATCHABLE.photo(body.photo);
  if (photo === undefined) return bad('رابط الصورة يجب أن يبدأ بـ https://');
  const stmts = [
    db.prepare(
      `INSERT INTO employees (code, name, email, center_id, manager_id, start_date, job_title, department, contract_type, project, manager_label,
                              name_en, job_title_en, department_en, manager_label_en, photo_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(code, name, email, centerId, managerId, isDate(body.startDate) ? body.startDate : null,
      clip(body.jobTitle, 120), clip(body.department, 120), clip(body.contractType, 60), clip(body.project, 300), clip(body.managerLabel, 200),
      clip(body.nameEn, 120), clip(body.jobTitleEn, 120), clip(body.departmentEn, 120), clip(body.managerLabelEn, 200), photo),
  ];
  if (card) stmts.push(db.prepare('INSERT INTO badges (card, employee_id) VALUES (?, (SELECT id FROM employees WHERE code = ?))').bind(card, code));
  stmts.push(auditStmt(db, user, 'employee.create', 'employee', code, { name, email, card: !!card }));
  try {
    await db.batch(stmts);
  } catch (e) {
    if (isUnique(e)) return bad('الكود أو البريد أو البطاقة مستخدمة من قبل', 409);
    return isForeignKey(e) ? badRef() : Promise.reject(e);
  }
  const row = await db.prepare(`SELECT ${EMP_COLS} FROM employees e LEFT JOIN centers c ON c.id = e.center_id WHERE e.code = ?`).bind(code).first();
  return json({ ok: true, employee: row }, 201);
});

const PATCHABLE = {
  name: (v) => (clip(v, 120)?.length >= 2 ? clip(v, 120) : undefined),
  email: (v) => (v === null || v === '' ? null : EMAIL_RE.test(String(v)) ? clip(v, 200) : undefined),
  centerId: (v) => (v === null || Number.isInteger(v) ? v : undefined),
  managerId: (v) => (v === null || Number.isInteger(v) ? v : undefined),
  status: (v) => (v === 'active' || v === 'inactive' ? v : undefined),
  photo: (v) => (v === null || v === '' ? null : /^https:\/\//.test(String(v)) ? clip(v, 500) : undefined),
  startDate: (v) => (v === null || isDate(v) ? v : undefined),
  endDate: (v) => (v === null || isDate(v) ? v : undefined),
  jobTitle: (v) => (v === null ? null : clip(v, 120)),
  department: (v) => (v === null ? null : clip(v, 120)),
  contractType: (v) => (v === null ? null : clip(v, 60)),
  project: (v) => (v === null ? null : clip(v, 300)),
  managerLabel: (v) => (v === null ? null : clip(v, 200)),
  nameEn: (v) => (v === null ? null : clip(v, 120)),
  jobTitleEn: (v) => (v === null ? null : clip(v, 120)),
  departmentEn: (v) => (v === null ? null : clip(v, 120)),
  managerLabelEn: (v) => (v === null ? null : clip(v, 200)),
};
const COLUMN = { name: 'name', email: 'email', centerId: 'center_id', managerId: 'manager_id', status: 'status', photo: 'photo_url', startDate: 'start_date', endDate: 'end_date', ...TEXT_FIELDS };

add('PATCH', '/api/employees/:id', async ({ request, db, user, params }) => {
  if (!can(user, 'employee.update')) return forbidden();
  const id = Number(params.id);
  const { body, error } = await readJson(request);
  if (error) return error;
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(body)) {
    if (!(k in PATCHABLE)) return bad(`الحقل غير قابل للتعديل: ${k}`);
    const clean = PATCHABLE[k](v);
    if (clean === undefined) return bad(`قيمة غير صالحة: ${k}`);
    sets.push(`${COLUMN[k]} = ?`);
    vals.push(clean);
  }
  if (!sets.length) return bad('لا تعديلات');
  if (body.managerId === id) return bad('لا يمكن أن يكون الموظف مديراً لنفسه');
  if (Number.isInteger(body.managerId)) {
    // سلسلة المديرين لا تدور: الموظف لا يجوز أن يكون فوق مديره (مباشرة أو غير مباشرة)
    const loop = await db
      .prepare(
        `WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT e.manager_id FROM employees e JOIN up ON e.id = up.id WHERE e.manager_id IS NOT NULL)
         SELECT 1 AS x FROM up WHERE id = ?`,
      )
      .bind(body.managerId, id)
      .first();
    if (loop) return bad('هذا التعيين يُنشئ حلقة في سلسلة المديرين');
  }
  const before = await db.prepare('SELECT * FROM employees WHERE id = ?').bind(id).first();
  if (!before) return notFound('الموظف');
  try {
    await db.batch([
      db.prepare(`UPDATE employees SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id),
      // غير فعّال ⇒ لا وصول: يُغلق الحساب والجلسات والبطاقات حتى لو عُطّل الموظف من نموذج التعديل لا من «إجراء وظيفي»
      ...(body.status === 'inactive' && before.status === 'active' ? closeAccessStatements(db, id) : []),
      auditStmt(db, user, 'employee.update', 'employee', id, { changed: Object.keys(body) }),
    ]);
  } catch (e) {
    if (isUnique(e)) return bad('البريد مستخدم من قبل', 409);
    return isForeignKey(e) ? badRef() : Promise.reject(e);
  }
  const row = await db.prepare(`SELECT ${EMP_COLS} FROM employees e LEFT JOIN centers c ON c.id = e.center_id WHERE e.id = ?`).bind(id).first();
  return json({ ok: true, employee: row });
});

add('GET', '/api/employees/:id/projects', async ({ db, user, params }) => {
  const id = Number(params.id);
  const target = await db.prepare('SELECT id, manager_id FROM employees WHERE id = ?').bind(id).first();
  if (!target) return notFound('الموظف');
  if (!canReadEmployee(user, target)) return forbidden();
  const r = await db
    .prepare('SELECT funder, share, from_date AS "from", to_date AS "to" FROM employee_projects WHERE employee_id = ? ORDER BY from_date, funder')
    .bind(id)
    .all();
  return json({ ok: true, allocations: r.results });
});

add('PUT', '/api/employees/:id/projects', async ({ request, db, user, params }) => {
  if (!can(user, 'employee.update')) return forbidden();
  const id = Number(params.id);
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!(await db.prepare('SELECT 1 AS x FROM employees WHERE id = ?').bind(id).first())) return notFound('الموظف');
  const v = validateAllocations(body.allocations);
  if (v.error) return bad(v.error);
  // المشروع يُختار من سجل المشاريع: يُكتب باسمه المعتمد ويُربط برقمه
  for (const r of v.rows) {
    const p = await findProject(db, r.funder);
    if (!p) return bad(`المشروع «${r.funder}» غير موجود في سجل المشاريع. أضفه أولاً من «المشاريع» أو اختره من القائمة.`);
    r.funder = p.name;
    r.projectId = p.id;
  }
  await db.batch([...replaceStatements(db, id, v.rows), auditStmt(db, user, 'employee.projects', 'employee', id, { rows: v.rows.length })]);
  return json({ ok: true, allocations: v.rows });
});

add('GET', '/api/employees/:id/days', async ({ db, user, params, url }) => {
  const id = Number(params.id);
  const target = await db.prepare('SELECT id, manager_id FROM employees WHERE id = ?').bind(id).first();
  if (!target) return notFound('الموظف');
  if (!canReadEmployee(user, target)) return forbidden();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!isDate(from) || !isDate(to) || from > to) return bad('المدى الزمني غير صالح');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 >= MAX_RANGE_DAYS) return bad(`المدى الأقصى ${MAX_RANGE_DAYS} يوماً`);
  const r = await db
    .prepare(
      `SELECT date, day_type AS dayType, check_in AS checkIn, exit_first AS exitFirst, return_last AS returnLast, departure, source,
              presence_hours AS presenceHours, exit_hours AS exitHours, net_hours AS netHours, required_hours AS requiredHours,
              approved_hours AS approvedHours, late_minutes AS lateMinutes, early_leave_minutes AS earlyLeaveMinutes,
              deficit_hours AS deficitHours, overtime_hours AS overtimeHours, status, alert
       FROM daily_results WHERE employee_id = ? AND date BETWEEN ? AND ? ORDER BY date`,
    )
    .bind(id, from, to)
    .all();
  return json({ ok: true, days: r.results });
});

// ---------------------------------------------------------------- التقارير
add('GET', '/api/reports/timesheet', timesheetReport);

// ---------------------------------------------------------------- المراكز
add('GET', '/api/centers', async ({ db }) => {
  const r = await db.prepare('SELECT id, name, name_en AS nameEn, kind, active, lat, lng, radius_m AS radiusM FROM centers ORDER BY name').all();
  return json({ ok: true, centers: r.results });
});

add('POST', '/api/centers', async ({ request, db, user }) => {
  if (!can(user, 'center.manage')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const name = clip(body.name, 120);
  if (!name || name.length < 2) return bad('اسم المركز مطلوب');
  const kind = body.kind === undefined ? 'center' : body.kind;
  if (!CENTER_KINDS.includes(kind)) return bad('النوع: مركز أو نقطة تعليمية');
  let id;
  try {
    const [r] = await db.batch([db.prepare('INSERT INTO centers (name, kind) VALUES (?, ?)').bind(name, kind), auditStmt(db, user, 'center.create', 'center', name, { kind })]);
    id = r.meta.last_row_id;
  } catch (e) {
    return isUnique(e) ? bad('المركز موجود من قبل', 409) : Promise.reject(e);
  }
  return json({ ok: true, center: { id, name, kind, active: 1 } }, 201);
});

add('PATCH', '/api/centers/:id', async ({ request, db, user, params }) => {
  if (!can(user, 'center.manage')) return forbidden();
  const id = Number(params.id);
  const { body, error } = await readJson(request);
  if (error) return error;
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !['name', 'nameEn', 'kind', 'lat', 'lng', 'radiusM', 'active'].includes(k))) return bad('الحقول المسموحة: name و nameEn و kind و lat و lng و radiusM و active');
  const sets = [];
  const vals = [];
  if ('name' in body) {
    const name = clip(body.name, 120);
    if (!name || name.length < 2) return bad('اسم المركز مطلوب');
    sets.push('name = ?');
    vals.push(name);
  }
  if ('kind' in body) {
    if (!CENTER_KINDS.includes(body.kind)) return bad('النوع: مركز أو نقطة تعليمية');
    sets.push('kind = ?');
    vals.push(body.kind);
  }
  if ('nameEn' in body) {
    sets.push('name_en = ?');
    vals.push(body.nameEn === null ? null : clip(body.nameEn, 120));
  }
  if ('lat' in body || 'lng' in body) {
    // الموقع يُضبط معاً: إما الاثنان صالحان أو الاثنان null (إلغاء)
    if (body.lat === null && body.lng === null) sets.push('lat = NULL', 'lng = NULL');
    else if (validLat(body.lat) && validLng(body.lng)) {
      sets.push('lat = ?', 'lng = ?');
      vals.push(body.lat, body.lng);
    } else return bad('إحداثيات غير صالحة');
  }
  if ('active' in body) {
    sets.push('active = ?');
    vals.push(body.active ? 1 : 0);
  }
  if ('radiusM' in body) {
    const r = Number(body.radiusM);
    if (!Number.isInteger(r) || r < 30 || r > 2000) return bad('نصف القطر بين 30 و2000 متر');
    sets.push('radius_m = ?');
    vals.push(r);
  }
  if (!(await db.prepare('SELECT 1 AS x FROM centers WHERE id = ?').bind(id).first())) return notFound('المركز');
  try {
    await db.batch([db.prepare(`UPDATE centers SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id), auditStmt(db, user, 'center.update', 'center', id, { changed: keys })]);
  } catch (e) {
    return isUnique(e) ? bad('الاسم مستخدم لمركز آخر', 409) : Promise.reject(e);
  }
  return json({ ok: true, center: await db.prepare('SELECT id, name, name_en AS nameEn, kind, active FROM centers WHERE id = ?').bind(id).first() });
});

// ---------------------------------------------------------------- البطاقات
add('POST', '/api/badges', async ({ request, db, user }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const card = clip(body.card, 120);
  if (!card || !Number.isInteger(body.employeeId)) return bad('البطاقة والموظف مطلوبان');
  if (!(await db.prepare('SELECT 1 AS x FROM employees WHERE id = ?').bind(body.employeeId).first())) return notFound('الموظف');
  try {
    await db.batch([
      db.prepare('INSERT INTO badges (card, employee_id) VALUES (?, ?)').bind(card, body.employeeId),
      auditStmt(db, user, 'badge.add', 'badge', card, { employeeId: body.employeeId }),
    ]);
  } catch (e) {
    return isUnique(e) ? bad('البطاقة مسجّلة من قبل', 409) : Promise.reject(e);
  }
  return json({ ok: true }, 201);
});

add('GET', '/api/employees/:id/badges', async ({ db, user, params }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const r = await db
    .prepare('SELECT card, status, created_at AS createdAt FROM badges WHERE employee_id = ? ORDER BY created_at, card')
    .bind(Number(params.id))
    .all();
  return json({ ok: true, badges: r.results });
});

// بطاقة الموظف للطباعة: تعرض البطاقة السارية (أو لا شيء)، والإصدار يُلغي القديمة ويُنشئ جديدة برمز عشوائي غير قابل للتخمين.
// بطاقات عدة موظفين دفعة واحدة للطباعة (ids=1,2,3؛ بلا ids = كل الفعّالين). من لا بطاقة سارية له يُذكر في missing ولا تصدر له هنا.
add('GET', '/api/employees/cards', async ({ db, user, url }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const raw = url.searchParams.get('ids');
  const ids = raw ? [...new Set(raw.split(',').map(Number))] : null;
  if (ids && (ids.length > 400 || ids.some((n) => !Number.isInteger(n) || n <= 0))) return bad('قائمة الموظفين غير صالحة (حتى 400)');
  const rows = (await db.prepare(
    `SELECT e.id, e.code, e.name, e.job_title AS jobTitle, c.name AS center,
            (SELECT card FROM badges b WHERE b.employee_id = e.id AND b.status = 'active' ORDER BY b.created_at DESC, b.rowid DESC LIMIT 1) AS card
     FROM employees e LEFT JOIN centers c ON c.id = e.center_id
     WHERE e.status = 'active' ${ids ? 'AND e.id IN (SELECT value FROM json_each(?))' : ''} ORDER BY e.code`,
  ).bind(...(ids ? [JSON.stringify(ids)] : [])).all()).results;
  return json({ ok: true, cards: rows.filter((r) => r.card), missing: rows.filter((r) => !r.card).map((r) => ({ id: r.id, name: r.name })) });
});

add('GET', '/api/employees/:id/card', async ({ db, user, params }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const id = Number(params.id);
  const e = await db.prepare('SELECT e.id, e.code, e.name, e.name_en AS nameEn, e.job_title AS jobTitle, e.photo_url AS photo, e.status, c.name AS center FROM employees e LEFT JOIN centers c ON c.id = e.center_id WHERE e.id = ?').bind(id).first();
  if (!e) return notFound('الموظف');
  const card = await db.prepare("SELECT card FROM badges WHERE employee_id = ? AND status = 'active' ORDER BY created_at DESC, rowid DESC").bind(id).first('card');
  return json({ ok: true, employee: e, card: card || null });
});

add('POST', '/api/employees/:id/card', async ({ db, user, params }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const id = Number(params.id);
  const e = await db.prepare('SELECT code, status FROM employees WHERE id = ?').bind(id).first();
  if (!e) return notFound('الموظف');
  if (e.status !== 'active') return bad('الموظف غير فعّال: لا تصدر له بطاقة', 409);
  const card = `${e.code}-${randomToken(6)}`;
  await db.batch([
    db.prepare("UPDATE badges SET status = 'revoked' WHERE employee_id = ? AND status = 'active'").bind(id),
    db.prepare('INSERT INTO badges (card, employee_id) VALUES (?, ?)').bind(card, id),
    auditStmt(db, user, 'badge.reissue', 'employee', id, { card }),
  ]);
  return json({ ok: true, card }, 201);
});

add('POST', '/api/badges/:card/revoke', async ({ db, user, params }) => {
  if (!can(user, 'badge.manage')) return forbidden();
  const card = decodeURIComponent(params.card);
  const [r] = await db.batch([
    db.prepare("UPDATE badges SET status = 'revoked' WHERE card = ?").bind(card),
    auditStmt(db, user, 'badge.revoke', 'badge', card, null),
  ]);
  return r.meta.changes ? json({ ok: true }) : notFound('البطاقة');
});

// ---------------------------------------------------------------- الإعدادات
add('GET', '/api/settings', async ({ db, user }) => {
  if (!can(user, 'settings.read')) return forbidden();
  return json({ ok: true, work: await loadWorkSettings(db) });
});

add('PUT', '/api/settings/work', async ({ request, db, user }) => {
  if (!can(user, 'settings.write')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!validateWorkSettings(body)) return bad('الإعدادات غير صالحة (الدوام، السماحية، أيام الأسبوع السبعة، أنواع الإجازات)');
  const clean = {
    start: body.start, end: body.end, toleranceMinutes: body.toleranceMinutes,
    ...(Number.isFinite(body.earlyToleranceMinutes) ? { earlyToleranceMinutes: body.earlyToleranceMinutes } : {}),
    weekdays: body.weekdays, leaveTypes: body.leaveTypes,
    ...(Number.isFinite(body.monthlyExitCapHours) ? { monthlyExitCapHours: body.monthlyExitCapHours } : {}),
  };
  await db.batch([
    db
      .prepare("INSERT INTO settings (key, value) VALUES ('work', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
      .bind(JSON.stringify(clean)),
    auditStmt(db, user, 'settings.work', 'settings', 'work', clean),
  ]);
  // تغيير القواعد يغيّر نتائج الأيام المحسوبة سابقاً؛ إعادة الحساب الشاملة خطوة منفصلة (المرحلة 2).
  return json({ ok: true, needsRecompute: true });
});

// ---------------------------------------------------------------- الروابط
add('GET', '/api/links', async ({ db, user }) => {
  const all = await loadLinks(db);
  const canManage = can(user, 'links.manage');
  return json({ ok: true, canManage, links: canManage ? all : all.filter((l) => visibleTo(user.role, l)) });
});

add('PUT', '/api/links', async ({ request, db, user }) => {
  if (!can(user, 'links.manage')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const v = validateLinks(body.links);
  if (v.error) return bad(v.error);
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('links', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(JSON.stringify(v.links)),
    auditStmt(db, user, 'links.update', 'settings', 'links', { count: v.links.length }),
  ]);
  return json({ ok: true, links: v.links });
});

// ---------------------------------------------------------------- الأجهزة
add('GET', '/api/devices', async ({ db, user }) => {
  if (!can(user, 'device.manage')) return forbidden();
  const r = await db.prepare('SELECT d.id, d.name, d.center_id AS centerId, c.name AS center, d.active, d.last_seen AS lastSeen, d.last_ping AS lastPing FROM devices d LEFT JOIN centers c ON c.id = d.center_id ORDER BY d.id').all();
  return json({ ok: true, devices: r.results });
});

add('POST', '/api/devices', async ({ request, db, user }) => {
  if (!can(user, 'device.manage')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const id = clip(body.id, 20)?.toUpperCase();
  if (!id || !/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(id)) return bad('معرّف الجهاز غير صالح (مثل DEV-01)');
  const token = randomToken(24);
  try {
    await db.batch([
      db.prepare('INSERT INTO devices (id, name, center_id, token_hash) VALUES (?, ?, ?, ?)').bind(id, clip(body.name, 120), body.centerId ?? null, await sha256hex(token)),
      auditStmt(db, user, 'device.create', 'device', id, null),
    ]);
  } catch (e) {
    return isUnique(e) ? bad('معرّف الجهاز مستخدم', 409) : Promise.reject(e);
  }
  // الرمز يظهر هذه المرة فقط ولا يمكن استرجاعه لاحقاً (نخزّن بصمته).
  return json({ ok: true, device: { id }, token }, 201);
});

add('POST', '/api/devices/:id/rotate', async ({ db, user, params }) => {
  if (!can(user, 'device.manage')) return forbidden();
  const token = randomToken(24);
  const [r] = await db.batch([
    db.prepare('UPDATE devices SET token_hash = ?, active = 1 WHERE id = ?').bind(await sha256hex(token), params.id),
    auditStmt(db, user, 'device.rotate', 'device', params.id, null),
  ]);
  return r.meta.changes ? json({ ok: true, token }) : notFound('الجهاز');
});

add('POST', '/api/devices/:id/deactivate', async ({ db, user, params }) => {
  if (!can(user, 'device.manage')) return forbidden();
  const [r] = await db.batch([db.prepare('UPDATE devices SET active = 0 WHERE id = ?').bind(params.id), auditStmt(db, user, 'device.deactivate', 'device', params.id, null)]);
  return r.meta.changes ? json({ ok: true }) : notFound('الجهاز');
});

// ---------------------------------------------------------------- المستخدمون
add('GET', '/api/users', async ({ db, user }) => {
  if (!can(user, 'user.manage')) return forbidden();
  const r = await db.prepare('SELECT id, email, role, employee_id AS employeeId, active, medical, contracts FROM users ORDER BY email').all();
  return json({ ok: true, users: r.results });
});

add('POST', '/api/users', async ({ request, db, user }) => {
  if (!can(user, 'user.manage')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const email = clip(body.email, 200)?.toLowerCase();
  if (!email || !EMAIL_RE.test(email)) return bad('البريد غير صالح');
  if (!ROLES.includes(body.role)) return bad('الدور غير صالح');
  try {
    await db.batch([
      db.prepare('INSERT INTO users (email, role, employee_id, medical, contracts) VALUES (?, ?, ?, ?, ?)').bind(email, body.role, body.employeeId ?? null, body.medical === true ? 1 : 0, body.contracts === true ? 1 : 0),
      auditStmt(db, user, 'user.create', 'user', email, { role: body.role, medical: body.medical === true, contracts: body.contracts === true }),
    ]);
  } catch (e) {
    if (isUnique(e)) return bad('المستخدم مسجّل من قبل', 409);
    return isForeignKey(e) ? badRef() : Promise.reject(e);
  }
  return json({ ok: true }, 201);
});

add('PATCH', '/api/users/:id', async ({ request, db, user, params }) => {
  if (!can(user, 'user.manage')) return forbidden();
  const id = Number(params.id);
  const { body, error } = await readJson(request);
  if (error) return error;
  const target = await db.prepare('SELECT id, role, active, employee_id AS employeeId, medical, contracts FROM users WHERE id = ?').bind(id).first();
  if (!target) return notFound('المستخدم');
  const role = body.role ?? target.role;
  const active = body.active === undefined ? target.active : body.active ? 1 : 0;
  const medical = body.medical === undefined ? target.medical : body.medical ? 1 : 0; // يؤكّد الأوراق الطبية للإجازات المرضية
  const contracts = body.contracts === undefined ? target.contracts : body.contracts ? 1 : 0; // يدير وحدة العقود
  if (!ROLES.includes(role)) return bad('الدور غير صالح');
  // لا نسمح بترك النظام بلا مسؤول فعّال.
  const losesAdmin = target.role === 'admin' && target.active === 1 && (role !== 'admin' || active === 0);
  if (losesAdmin) {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").first('n');
    if (n <= 1) return bad('لا يمكن إزالة آخر مسؤول فعّال', 409);
  }
  await db.batch([
    db.prepare('UPDATE users SET role = ?, active = ?, employee_id = ?, medical = ?, contracts = ? WHERE id = ?').bind(role, active, body.employeeId === undefined ? target.employeeId : body.employeeId, medical, contracts, id),
    // إيقاف الحساب أو تغيير الدور يُنهي جلساته فوراً
    ...(active === 0 || role !== target.role ? [db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)] : []),
    ...(active === 0 ? [db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').bind(id)] : []),
    auditStmt(db, user, 'user.update', 'user', id, { role, active, medical, contracts }),
  ]);
  return json({ ok: true });
});

// إعادة ضبط دخول مستخدم (نسي PIN أو فُقد جهازه): تُحذف PIN وأجهزته وجلساته، ويدخل بعدها بـ Microsoft أو رمز البريد.
add('POST', '/api/users/:id/reset-login', async ({ db, user, params }) => {
  if (!can(user, 'user.manage')) return forbidden();
  const id = Number(params.id);
  const target = await db.prepare('SELECT id, email FROM users WHERE id = ?').bind(id).first();
  if (!target) return notFound('المستخدم');
  await db.batch([...resetLoginStatements(db, id), auditStmt(db, user, 'user.reset-login', 'user', id, null)]);
  return json({ ok: true });
});

// ---------------------------------------------------------------- التدقيق
add('GET', '/api/audit', async ({ db, user, url }) => {
  if (!can(user, 'audit.read')) return forbidden();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 500);
  const r = await db.prepare('SELECT id, at, actor, action, entity, entity_id AS entityId, detail FROM audit_log ORDER BY id DESC LIMIT ?').bind(limit).all();
  return json({ ok: true, entries: r.results });
});

// ---------------------------------------------------------------- لوحة اليوم
const DAY_COLS = `r.status, r.check_in AS checkIn, r.exit_first AS exitFirst, r.return_last AS returnLast, r.departure,
  r.net_hours AS netHours, r.late_minutes AS lateMinutes, r.deficit_hours AS deficitHours, r.overtime_hours AS overtimeHours, r.alert`;

add('GET', '/api/day', async ({ db, user, url }) => {
  const date = url.searchParams.get('date');
  if (!isDate(date)) return bad('التاريخ غير صالح');
  const scope = employeeScope(user);
  const r = await db
    .prepare(
      `SELECT e.id, e.code, e.name, c.name AS center, e.department, ${DAY_COLS},
         (SELECT m.type FROM movements m WHERE m.employee_id = e.id AND m.date = ?1 ORDER BY m.time DESC, m.iso DESC LIMIT 1) AS lastType,
         (SELECT m.time FROM movements m WHERE m.employee_id = e.id AND m.date = ?1 ORDER BY m.time DESC, m.iso DESC LIMIT 1) AS lastTime
       FROM employees e LEFT JOIN centers c ON c.id = e.center_id
       LEFT JOIN daily_results r ON r.employee_id = e.id AND r.date = ?1
       WHERE e.status = 'active' AND ${scope.sql} ORDER BY e.code`,
    )
    .bind(date, ...scope.params)
    .all();
  // ساعات الدوام (بداية ونهاية وسماح) لتعرف اللوحة: هل الدوام جارٍ أم انتهى، ومتى يُعدّ الوصول تأخراً. ليست بيانات حساسة.
  const w = await loadWorkSettings(db);
  const work = w ? { start: w.start, end: w.end, toleranceMinutes: w.toleranceMinutes } : null;
  return json({ ok: true, date, work, rows: r.results });
});

// ---------------------------------------------------------------- العطل الرسمية
add('GET', '/api/holidays', async ({ db, url }) => {
  const year = Number(url.searchParams.get('year'));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return bad('السنة غير صالحة');
  const r = await db.prepare('SELECT date, name FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date').bind(`${year}-01-01`, `${year}-12-31`).all();
  return json({ ok: true, year, holidays: r.results });
});

add('PUT', '/api/holidays', async ({ request, db, user }) => {
  if (!can(user, 'holiday.write')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const year = body.year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return bad('السنة غير صالحة');
  if (!Array.isArray(body.holidays) || body.holidays.length > 60) return bad('قائمة العطل غير صالحة (60 يوماً كحد أقصى)');
  const seen = new Set();
  const list = [];
  for (const h of body.holidays) {
    if (!isDate(h?.date) || !h.date.startsWith(`${year}-`)) return bad(`تاريخ عطلة غير صالح: ${h?.date}`);
    if (seen.has(h.date)) return bad(`تاريخ مكرر: ${h.date}`);
    seen.add(h.date);
    list.push({ date: h.date, name: clip(h.name, 120) });
  }
  await db.batch([
    db.prepare('DELETE FROM holidays WHERE date BETWEEN ? AND ?').bind(`${year}-01-01`, `${year}-12-31`),
    db.prepare("INSERT INTO holidays (date, name) SELECT json_extract(value,'$.date'), json_extract(value,'$.name') FROM json_each(?) WHERE true").bind(JSON.stringify(list)),
    auditStmt(db, user, 'holidays.set', 'holidays', year, { count: list.length }),
  ]);
  return json({ ok: true, count: list.length, needsRecompute: true });
});

// ---------------------------------------------------------------- إعادة الحساب (شرائح)
add('POST', '/api/recompute', async ({ request, env, user }) => {
  if (!can(user, 'recompute.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const offset = body.offset ?? 0;
  if (!isDate(body.from) || !isDate(body.to) || body.from > body.to) return bad('المدى الزمني غير صالح');
  if (daysBetweenSafe(body.from, body.to) > MAX_RANGE_DAYS) return bad(`المدى الأقصى ${MAX_RANGE_DAYS} يوماً`);
  if (!Number.isInteger(offset) || offset < 0) return bad('الإزاحة غير صالحة');
  const r = await recomputeSlice(env, { from: body.from, to: body.to, offset });
  if (r.error === 'settings_missing') return bad('أدخل إعدادات الدوام أولاً', 409);
  if (offset === 0) await auditStmt(env.DB, user, 'recompute', 'range', `${body.from}..${body.to}`, null).run();
  return json({ ok: true, ...r });
});

const daysBetweenSafe = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

// ---------------------------------------------------------------- الاستيراد (من إكسل عبر المتصفح)
const IMPORT_MAX_ROWS = 100;

add('POST', '/api/import/employees', async ({ request, db, user }) => {
  if (!can(user, 'import.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > IMPORT_MAX_ROWS) return bad(`الصفوف مطلوبة (1–${IMPORT_MAX_ROWS})`);

  const good = [];
  const rejected = [];
  const seenCodes = new Set();
  for (const [i, r] of body.rows.entries()) {
    const code = clip(r?.code, 20);
    const name = clip(r?.name, 120);
    const nameEn = clip(r?.nameEn, 120);
    const email = clip(r?.email, 200);
    let why = null;
    if (!code || !CODE_RE.test(code)) why = 'كود غير صالح';
    else if (seenCodes.has(code.toLowerCase())) why = 'كود مكرر في الملف';
    else if ((name || nameEn || '').length < 2) why = 'اسم مفقود';
    else if (email && !EMAIL_RE.test(email)) why = 'بريد غير صالح';
    if (why) {
      rejected.push({ row: i + 1, code: code || null, reason: why });
      continue;
    }
    seenCodes.add(code.toLowerCase());
    good.push({
      code, name, email,
      center: clip(r.center, 120) ?? clip(r.centerEn, 120), centerEn: clip(r.centerEn, 120),
      jobTitle: clip(r.jobTitle, 120), department: clip(r.department, 120), contractType: clip(r.contractType, 60),
      project: clip(r.project, 300), managerLabel: clip(r.managerLabel, 200),
      nameEn, jobTitleEn: clip(r.jobTitleEn, 120), departmentEn: clip(r.departmentEn, 120), managerLabelEn: clip(r.managerLabelEn, 200),
      startDate: isDate(r.startDate) ? r.startDate : null,
      card: clip(r.card, 120),
    });
  }
  if (good.length) {
    const json1 = JSON.stringify(good);
    const centerMap = new Map();
    for (const g of good) if (g.center) centerMap.set(g.center, g.centerEn || centerMap.get(g.center) || null);
    const centers = JSON.stringify([...centerMap].map(([name, nameEn]) => ({ name, nameEn })));
    // المركز يُطابَق بالاسم الأساسي أو الإنجليزي؛ لا يُنشأ مركز جديد إلا إن لم يطابق أيٌّ منهما.
    const centerId = (n, ne) =>
      `(SELECT c.id FROM centers c WHERE c.name = ${n} OR c.name_en = ${n} OR (${ne} IS NOT NULL AND c.name_en = ${ne}) ORDER BY (c.name = ${n}) DESC LIMIT 1)`;
    // الصفوف التي فيها اسم عربي تحدّث الاسم؛ التي بلا اسم عربي (ملف إنجليزي فقط) لا تمسّ الاسم الموجود.
    const upsert = (withName) =>
      db.prepare(
        `INSERT INTO employees (code, name, email, center_id, start_date, job_title, department, contract_type, project, manager_label,
                                name_en, job_title_en, department_en, manager_label_en)
         SELECT json_extract(j.value,'$.code'), COALESCE(json_extract(j.value,'$.name'), json_extract(j.value,'$.nameEn')), json_extract(j.value,'$.email'),
                ${centerId("json_extract(j.value,'$.center')", "json_extract(j.value,'$.centerEn')")}, json_extract(j.value,'$.startDate'),
                json_extract(j.value,'$.jobTitle'), json_extract(j.value,'$.department'), json_extract(j.value,'$.contractType'),
                json_extract(j.value,'$.project'), json_extract(j.value,'$.managerLabel'),
                json_extract(j.value,'$.nameEn'), json_extract(j.value,'$.jobTitleEn'), json_extract(j.value,'$.departmentEn'),
                json_extract(j.value,'$.managerLabelEn')
         FROM json_each(?) j WHERE json_extract(j.value,'$.name') IS ${withName ? 'NOT ' : ''}NULL
         ON CONFLICT(code) DO UPDATE SET ${withName ? 'name = excluded.name, ' : ''}center_id = COALESCE(excluded.center_id, employees.center_id),
           job_title = COALESCE(excluded.job_title, employees.job_title), department = COALESCE(excluded.department, employees.department),
           contract_type = COALESCE(excluded.contract_type, employees.contract_type),
           project = COALESCE(excluded.project, employees.project), manager_label = COALESCE(excluded.manager_label, employees.manager_label),
           start_date = COALESCE(excluded.start_date, employees.start_date), email = COALESCE(excluded.email, employees.email),
           name_en = COALESCE(excluded.name_en, employees.name_en), job_title_en = COALESCE(excluded.job_title_en, employees.job_title_en),
           department_en = COALESCE(excluded.department_en, employees.department_en),
           manager_label_en = COALESCE(excluded.manager_label_en, employees.manager_label_en)`,
      );
    try {
      await db.batch([
        db.prepare(
          `INSERT INTO centers (name, name_en)
           SELECT json_extract(j.value,'$.name'), json_extract(j.value,'$.nameEn') FROM json_each(?) j
           WHERE ${centerId("json_extract(j.value,'$.name')", "json_extract(j.value,'$.nameEn')")} IS NULL`,
        ).bind(centers),
        db.prepare(
          `UPDATE centers SET name_en = (SELECT json_extract(j.value,'$.nameEn') FROM json_each(?1) j WHERE json_extract(j.value,'$.name') = centers.name)
           WHERE name_en IS NULL AND name IN (SELECT json_extract(value,'$.name') FROM json_each(?1) WHERE json_extract(value,'$.nameEn') IS NOT NULL)`,
        ).bind(centers),
        upsert(true).bind(json1),
        upsert(false).bind(json1),
        db.prepare(
          `INSERT OR IGNORE INTO badges (card, employee_id)
           SELECT json_extract(j.value,'$.card'), e.id FROM json_each(?) j JOIN employees e ON e.code = json_extract(j.value,'$.code')
           WHERE json_extract(j.value,'$.card') IS NOT NULL`,
        ).bind(json1),
        auditStmt(db, user, 'import.employees', 'employees', null, { rows: good.length, rejected: rejected.length }),
      ]);
    } catch (e) {
      return isUnique(e) ? bad('بريد مكرر بين موظفين مختلفين', 409) : Promise.reject(e);
    }
  }
  return json({ ok: true, imported: good.length, rejected });
});

// الاسم للمطابقة: أحرف وأرقام فقط بحروف صغيرة (يتجاوز الشرطات والفراغات والنقاط واختلاف حالة الأحرف)
const nameKey = (v) => String(v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// «اسم المدير – المسمى» كما في إكسل: الاسم هو ما قبل الشرطة الطويلة أو " - "
// (الشرطة العادية قد تكون داخل الاسم نفسه مثل «Al - Faleet»، فلا نقسم عليها إلا إن لم توجد الشرطة الطويلة)
const managerNameOf = (label) => {
  const t = String(label || '');
  return /[–—]/.test(t) ? t.split(/[–—]/)[0] : t.split(/\s-\s/)[0];
};

add('POST', '/api/import/managers', async ({ request, db, user }) => {
  if (!can(user, 'import.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  const replace = body.replace === true;
  const all = (await db.prepare('SELECT id, code, name, name_en, manager_id, manager_label, manager_label_en FROM employees').all()).results;
  const byKey = new Map();
  for (const e of all) {
    for (const k of new Set([nameKey(e.name), nameKey(e.name_en)])) {
      if (!k) continue;
      if (!byKey.has(k)) byKey.set(k, new Set());
      byKey.get(k).add(e.id);
    }
  }
  const managerOf = new Map(all.map((e) => [e.id, e.manager_id]));
  const unmatched = [];
  const changes = [];
  for (const e of all.sort((a, b) => a.code.localeCompare(b.code))) {
    const label = e.manager_label_en || e.manager_label;
    if (!label) continue;
    if (e.manager_id != null && !replace) continue;
    const ids = byKey.get(nameKey(managerNameOf(label)));
    if (!ids || ids.size !== 1) {
      unmatched.push({ code: e.code, label, reason: ids ? 'اسم المدير يطابق أكثر من موظف' : 'المدير ليس موظفاً في النظام' });
      continue;
    }
    const mgr = [...ids][0];
    if (mgr === e.id) {
      unmatched.push({ code: e.code, label, reason: 'الموظف مدير نفسه' });
      continue;
    }
    if (managerOf.get(e.id) === mgr) continue;
    // لا حلقات: إن كان e فوق المدير الجديد في السلسلة فلا نربط
    let up = mgr;
    let loop = false;
    for (let i = 0; up != null && i < 100; i++) {
      if (up === e.id) { loop = true; break; }
      up = managerOf.get(up);
    }
    if (loop) {
      unmatched.push({ code: e.code, label, reason: 'يُنشئ حلقة في سلسلة المديرين' });
      continue;
    }
    managerOf.set(e.id, mgr);
    changes.push({ e: e.id, m: mgr });
  }
  if (changes.length) {
    const j = JSON.stringify(changes);
    await db.batch([
      db.prepare(
        `UPDATE employees SET manager_id = (SELECT json_extract(j.value,'$.m') FROM json_each(?1) j WHERE json_extract(j.value,'$.e') = employees.id)
         WHERE id IN (SELECT json_extract(value,'$.e') FROM json_each(?1))`,
      ).bind(j),
      auditStmt(db, user, 'import.managers', 'employees', null, { changed: changes.length, unmatched: unmatched.length, replace }),
    ]);
  }
  return json({ ok: true, linked: changes.length, unmatched });
});

add('POST', '/api/import/projects', async ({ request, db, user }) => {
  if (!can(user, 'import.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > IMPORT_MAX_ROWS) return bad(`الصفوف مطلوبة (1–${IMPORT_MAX_ROWS})`);
  // صفوف كل موظف يجب أن تصل في نفس الدفعة: توزيعه القديم يُستبدل كاملاً بما في الدفعة.
  const groups = new Map();
  const rejected = [];
  for (const r of body.rows) {
    const code = clip(r?.code, 20);
    if (!code) {
      rejected.push({ code: null, reason: 'كود الموظف مفقود' });
      continue;
    }
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push({ funder: r.funder, share: r.share, from: r.from, to: r.to });
  }
  const known = new Set(
    (await db.prepare('SELECT code FROM employees WHERE code IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...groups.keys()])).all()).results.map((x) => x.code),
  );
  const good = [];
  for (const [code, rows] of groups) {
    if (!known.has(code)) {
      rejected.push({ code, reason: 'الموظف غير موجود' });
      continue;
    }
    const v = validateAllocations(rows);
    if (v.error) rejected.push({ code, reason: v.error });
    else for (const x of v.rows) good.push({ code, ...x });
  }
  // ربط كل صف بسجل المشاريع؛ الاسم غير الموجود يُضاف للسجل تلقائياً ويُبلَّغ به (ليُراجع ويُدمج إن كان تكراراً)
  const created = [];
  const seenP = new Map();
  for (const g of good) {
    let p = seenP.get(g.funder.toLowerCase()) || (await findProject(db, g.funder));
    if (!p) {
      const r = await db.prepare('INSERT INTO projects (name) VALUES (?)').bind(g.funder).run();
      p = { id: r.meta.last_row_id, name: g.funder };
      created.push(g.funder);
    }
    seenP.set(g.funder.toLowerCase(), p);
    g.funder = p.name;
    g.projectId = p.id;
  }
  const codes = [...new Set(good.map((g) => g.code))];
  if (codes.length) {
    await db.batch([
      db.prepare('DELETE FROM employee_projects WHERE employee_id IN (SELECT id FROM employees WHERE code IN (SELECT value FROM json_each(?)))').bind(JSON.stringify(codes)),
      db
        .prepare(
          `INSERT INTO employee_projects (employee_id, funder, share, from_date, to_date, project_id)
           SELECT e.id, json_extract(j.value,'$.funder'), json_extract(j.value,'$.share'), json_extract(j.value,'$.from'), json_extract(j.value,'$.to'), json_extract(j.value,'$.projectId')
           FROM json_each(?) j JOIN employees e ON e.code = json_extract(j.value,'$.code') WHERE true`,
        )
        .bind(JSON.stringify(good)),
      auditStmt(db, user, 'import.projects', 'employee_projects', null, { employees: codes.length, rows: good.length, rejected: rejected.length, newProjects: created.length }),
    ]);
  }
  return json({ ok: true, employees: codes.length, rows: good.length, rejected, newProjects: created });
});

add('POST', '/api/import/badges', async ({ request, db, user }) => {
  if (!can(user, 'import.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > IMPORT_MAX_ROWS) return bad(`الصفوف مطلوبة (1–${IMPORT_MAX_ROWS})`);
  const good = [];
  const rejected = [];
  const seen = new Set();
  for (const [i, r] of body.rows.entries()) {
    const card = clip(r?.card, 120);
    const code = clip(r?.code, 20);
    const status = r?.status === 'revoked' ? 'revoked' : 'active';
    let why = null;
    if (!card) why = 'محتوى البطاقة مفقود';
    else if (!code) why = 'كود الموظف مفقود';
    else if (seen.has(card)) why = 'بطاقة مكررة في الملف';
    if (why) {
      rejected.push({ row: i + 1, card: card || null, reason: why });
      continue;
    }
    seen.add(card);
    good.push({ card, code, status });
  }
  let imported = 0;
  if (good.length) {
    // البطاقة المسجّلة سابقاً تُحدَّث حالتها فقط (إلغاء)، ولا تُنقل من موظف لآخر بصمت.
    const [ins] = await db.batch([
      db.prepare(
        `INSERT OR IGNORE INTO badges (card, employee_id, status)
         SELECT json_extract(j.value,'$.card'), e.id, json_extract(j.value,'$.status')
         FROM json_each(?) j JOIN employees e ON e.code = json_extract(j.value,'$.code') WHERE true`,
      ).bind(JSON.stringify(good)),
      db.prepare(
        `UPDATE badges SET status = 'revoked' WHERE card IN (SELECT json_extract(value,'$.card') FROM json_each(?) WHERE json_extract(value,'$.status') = 'revoked')`,
      ).bind(JSON.stringify(good)),
    ]);
    imported = ins.meta.changes;
    const known = new Set((await db.prepare('SELECT code FROM employees WHERE code IN (SELECT json_extract(value,\'$.code\') FROM json_each(?))').bind(JSON.stringify(good)).all()).results.map((x) => x.code));
    for (const g of good) if (!known.has(g.code)) rejected.push({ row: null, card: g.card, reason: `الموظف غير موجود: ${g.code}` });
  }
  await auditStmt(db, user, 'import.badges', 'badges', null, { imported, rejected: rejected.length }).run();
  return json({ ok: true, imported, rejected });
});

add('POST', '/api/import/movements', async ({ request, db, user }) => {
  if (!can(user, 'import.run')) return forbidden();
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > MAX_MOVES) return bad(`الصفوف مطلوبة (1–${MAX_MOVES})`);
  const out = await ingestMoves(db, 'IMPORT', body.rows);
  await auditStmt(db, user, 'import.movements', 'movements', null, { saved: out.saved, skipped: out.skipped, rejected: out.rejected?.length || 0 }).run();
  return json(out);
});
