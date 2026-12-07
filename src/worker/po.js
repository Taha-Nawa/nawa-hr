/**
 * طلب شراء / خدمة (تطبيق داخل البوابة) — المرحلة أ: المسودات على الخادم، والتعبئة التلقائية من نظام الشؤون الإدارية، والطباعة بالنموذج المعتمد.
 *
 * - القوائم (المشاريع والممولون وبنود الصرف ومحاسب كل مشروع، والمراكز) وأسماء خانات الاعتماد في settings.po_config،
 *   تُدخل من الشاشة لا من الشيفرة (المستودع علني). يعدّلها من يملك po.config.
 * - المسودة يراها ويعدّلها: صاحبها، ومسؤوله المباشر (ومن ينوب عنه)، والمسؤول. version يكشف تعارض الحفظ بين طرفين.
 * - المرحلتان ب (الملاحظات والإشارات والإشعارات) وج (مسار الاعتماد والترقيم) تُبنيان فوق هذا الجدول.
 */
import { json, clip, isDate, localDate, nowOf } from './util.js';
import { can, managedIds } from './authz.js';
import { tzOf } from './close.js';
import { mailerFor, logMailFailure } from './mail.js';
import { findProject } from './project-registry.js';
import { normalizeProc } from '../../public/js/budget-lib.js';

const KEY = 'po_config';
const MAX_DATA = 60 * 1024;
const CURRENCIES = ['ILS', 'USD', 'JOD', 'EUR'];

export const EMPTY_CONFIG = {
  centers: [],
  projects: [], // { name, donor, budgets: [], accountantId (موظف من الهيكلية), accountant: { name, nameEn, email } (اسم احتياطي) }
  // خانة الشؤون الإدارية والمالية والمديرة التنفيذية: موظفان من الهيكلية (financeId/edId)، والاسم المكتوب احتياطي فقط
  signers: { financeId: null, edId: null, financeTitle: 'مدير/ة الشؤون الإدارية والمالية', financeTitleEn: 'Administrative and Financial Affairs Manager', financeName: '', financeNameEn: '', financeEmail: '', edEmail: '' },
  // سلسلة الاعتماد: لكل خطوة auto (المسؤول المباشر من الهيكلية، محاسب المشروع من سجل المشاريع، والمالية والتنفيذية من خانتي الاعتماد أعلاه)
  // أو person (شخص بديل محدد) أو skip (بلا اعتماد في هذه الخطوة)
  chain: { manager: { mode: 'auto', id: null }, accountant: { mode: 'auto', id: null }, finance: { mode: 'auto', id: null }, ed: { mode: 'auto', id: null } },
};
export const STEPS = ['manager', 'accountant', 'finance', 'ed'];

const str = (v, n) => clip(typeof v === 'string' ? v : v == null ? '' : String(v), n) || '';
const idOf = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const email = (v) => { const s = str(v, 200).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ''; };

/** يُرجع { config } منظّفة أو { error } */
export function validateConfig(input) {
  if (!input || typeof input !== 'object') return { error: 'الإعدادات مطلوبة' };
  const centers = (Array.isArray(input.centers) ? input.centers : []).map((c) => str(c, 120)).filter(Boolean).slice(0, 50);
  if (!Array.isArray(input.projects)) return { error: 'قائمة المشاريع مطلوبة' };
  if (input.projects.length > 100) return { error: 'الحد الأقصى 100 مشروع' };
  const projects = [];
  for (const [i, p] of input.projects.entries()) {
    const name = str(p?.name, 300);
    if (!name) continue;
    const budgets = (Array.isArray(p.budgets) ? p.budgets : String(p.budgets || '').split('\n')).map((b) => str(b, 300)).filter(Boolean);
    if (budgets.length > 200) return { error: `المشروع ${i + 1}: الحد الأقصى 200 بند` };
    const a = p.accountant || {};
    projects.push({ name, donor: str(p.donor, 200), budgets, accountantId: idOf(p.accountantId), accountant: { name: str(a.name, 120), nameEn: str(a.nameEn, 120), email: email(a.email) } });
  }
  const s = input.signers || {};
  const d = EMPTY_CONFIG.signers;
  const signers = {
    financeId: idOf(s.financeId), edId: idOf(s.edId),
    financeTitle: str(s.financeTitle, 120) || d.financeTitle, financeTitleEn: str(s.financeTitleEn, 120) || d.financeTitleEn,
    financeName: str(s.financeName, 120), financeNameEn: str(s.financeNameEn, 120), financeEmail: email(s.financeEmail), edEmail: email(s.edEmail),
  };
  const ci = input.chain && typeof input.chain === 'object' ? input.chain : {};
  const chain = Object.fromEntries(STEPS.map((k) => {
    const c = ci[k] || {};
    const mode = ['auto', 'person', 'skip'].includes(c.mode) ? c.mode : 'auto';
    const id = idOf(c.id);
    return [k, { mode: mode === 'person' && !id ? 'auto' : mode, id: mode === 'person' ? id : null }];
  }));
  const procurement = normalizeProc(input.procurement);
  return { config: { centers, projects, signers, chain, procurement } };
}

/** الموظفون المعنيون بالطلب من الهيكلية: محاسبو المشاريع، والشؤون الإدارية والمالية، والمديرة التنفيذية — بأسمائهم ومسمياتهم الحالية. */
async function resolvePeople(db, cfg) {
  const ids = [...new Set([cfg.signers.financeId, cfg.signers.edId, ...cfg.projects.map((p) => p.accountantId)].filter(Boolean))];
  if (!ids.length) return {};
  const rows = (await db.prepare(`SELECT id, name, name_en, job_title, job_title_en FROM employees WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
  return Object.fromEntries(rows.map((r) => [r.id, { id: r.id, name: r.name || '', nameEn: r.name_en || '', title: r.job_title || '', titleEn: r.job_title_en || '' }]));
}

/** الإعدادات كما يستعملها النموذج: أسماء المحاسبين وخانة الشؤون الإدارية والمالية تُحل من الهيكلية، وإلا يبقى الاسم المكتوب. */
export function resolved(cfg, people) {
  const fin = people[cfg.signers.financeId];
  const ed = people[cfg.signers.edId];
  return {
    ...cfg,
    projects: cfg.projects.map((p) => {
      const a = people[p.accountantId];
      return a ? { ...p, accountant: { ...p.accountant, name: a.name, nameEn: a.nameEn } } : p;
    }),
    signers: {
      ...cfg.signers,
      financeName: fin?.name || cfg.signers.financeName, financeNameEn: fin?.nameEn || cfg.signers.financeNameEn,
      financeTitle: fin?.title || cfg.signers.financeTitle, financeTitleEn: fin?.titleEn || cfg.signers.financeTitleEn,
      edName: ed?.name || '', edNameEn: ed?.nameEn || '',
    },
  };
}

export async function loadConfig(db) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = '${KEY}'`).first();
  if (!row) return structuredClone(EMPTY_CONFIG);
  try { return validateConfig(JSON.parse(row.value)).config ?? structuredClone(EMPTY_CONFIG); } catch { return structuredClone(EMPTY_CONFIG); }
}

/** مجموع الأصناف من بيانات النموذج نفسها (لا يُوثق بمجموع يرسله المتصفح) */
export function totalOf(data) {
  const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : 0; };
  return Math.round((Array.isArray(data?.items) ? data.items : []).reduce((s, it) => s + num(it?.q) * num(it?.p), 0) * 100) / 100;
}

/** هل يرى المستخدم الطلب؟ صاحبه، ومسؤول صاحبه المباشر (ومن ينوب عنه)، والمسؤول. */
function ownerSide(user, po, emp) {
  if (!user || !po) return false;
  if (user.role === 'admin' || po.requester_id === user.id) return true;
  return emp?.manager_id != null && managedIds(user).includes(emp.manager_id);
}
/** الموظف نفسه ومن ينوب عنهم اليوم (أي دور، لا المدراء فقط) — لمعرفة معتمِد الخطوة. */
const selfIds = (user) => [...(user?.employeeId != null ? [user.employeeId] : []), ...(user?.actingFor || [])];
export const chainOf = (po) => { try { const c = JSON.parse(po?.chain || 'null'); return Array.isArray(c) ? c : []; } catch { return []; } };
/** هل المستخدم معتمِد هذه الخطوة؟ الشخص نفسه أو من ينوب عنه اليوم، والمسؤول دائماً. */
export const actsFor = (user, step) => !!step && (user.role === 'admin' || (step.employeeId != null && selfIds(user).includes(step.employeeId)));
/** هل يرى المستخدم الطلب؟ صاحبه، ومسؤوله المباشر (ومن ينوب عنه)، ومعتمِدو سلسلته بعد تقديمه، والمسؤول. */
export function canSee(user, po, emp) {
  if (ownerSide(user, po, emp)) return true;
  return chainOf(po).some((st) => st.employeeId != null && selfIds(user).includes(st.employeeId));
}
const canEdit = (user, po, emp) => po.status === 'draft' && ownerSide(user, po, emp);

const SELECT = `SELECT p.*, e.manager_id, e.name AS employee_name, u.email AS requester_email
  FROM purchase_orders p JOIN users u ON u.id = p.requester_id LEFT JOIN employees e ON e.id = p.employee_id`;

function view(user, row) {
  return {
    id: row.id, number: row.number, status: row.status, title: row.title, project: row.project, plannedDate: row.planned_date,
    total: row.total, currency: row.currency, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
    requester: row.employee_name || row.requester_email, mine: row.requester_id === user.id, canEdit: canEdit(user, row, row),
    step: row.step, chain: chainOf(row).map(({ email: _e, ...x }) => x), returnNote: row.return_note, submittedAt: row.submitted_at, decidedAt: row.decided_at,
    canAct: row.status === 'submitted' && actsFor(user, chainOf(row).find((x) => x.key === row.step)),
    canSubmit: row.status === 'draft' && (row.requester_id === user.id || user.role === 'admin'),
  };
}

function cleanData(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'بيانات الطلب غير صالحة' };
  const text = JSON.stringify(input);
  if (text.length > MAX_DATA) return { error: 'الطلب أكبر من المسموح' };
  if (input.items != null && (!Array.isArray(input.items) || input.items.length > 200)) return { error: 'عدد الأصناف أكبر من المسموح' };
  return { data: input, text };
}

export function registerPoRoutes(add, kit) {
  const { bad, forbidden, notFound, readJson, auditStmt } = kit;

  // config: القوائم كما خُزنت (لشاشة الإعدادات)، form: نفسها بأسماء محلولة من الهيكلية (للنموذج)، people: الموظفون للاختيار (للمسؤول)
  add('GET', '/api/po/config', async ({ db, user }) => {
    const cfg = await loadConfig(db);
    const canManage = can(user, 'po.config');
    const form = resolved(cfg, await resolvePeople(db, cfg));
    const people = canManage ? (await db.prepare("SELECT id, name, job_title AS title FROM employees WHERE status = 'active' ORDER BY name").all()).results : undefined;
    // «الموازنات» تظهر في قائمة التطبيق لمن له علاقة بها: المسؤول والمدير العام والموارد البشرية والمالية والتنفيذية ومحاسبو المشاريع
    const emp = user.employeeId;
    const budgets = can(user, 'project.manage') || ['admin', 'director'].includes(user.role)
      || (emp != null && (emp === cfg.signers.financeId || emp === cfg.signers.edId
        || !!(await db.prepare('SELECT 1 FROM projects WHERE accountant_id = ? LIMIT 1').bind(emp).first())));
    return json({ ok: true, canManage, budgets, config: canManage ? cfg : form, form, people });
  });

  add('PUT', '/api/po/config', async ({ request, db, user }) => {
    if (!can(user, 'po.config')) return forbidden();
    const { body, error } = await readJson(request, 256 * 1024);
    if (error) return error;
    const v = validateConfig(body.config);
    if (v.error) return bad(v.error);
    await db.batch([
      db.prepare(`INSERT INTO settings (key, value) VALUES ('${KEY}', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).bind(JSON.stringify(v.config)),
      auditStmt(db, user, 'po.config', 'settings', KEY, { projects: v.config.projects.length }),
    ]);
    return json({ ok: true, config: v.config });
  });

  // بيانات التعبئة التلقائية: الموظف ومسماه ومركزه، ومسؤوله المباشر، وممولو مشاريعه النافذة اليوم.
  add('GET', '/api/po/prefill', async ({ env, db, user }) => {
    const out = { name: '', nameEn: '', title: '', titleEn: '', center: '', centerEn: '', manager: null, funders: [], centers: [] };
    // المراكز من الهيكلية (جدول المراكز) لا من قائمة منفصلة
    out.centers = (await db.prepare('SELECT name FROM centers WHERE active = 1 ORDER BY name').all()).results.map((r) => r.name);
    // مشاريع الطلب من سجل المشاريع الموحّد: مشاريع الموظف النافذة اليوم (من توزيع المشاريع)، ومن لا توزيع له يرى المشاريع الفعّالة كلها.
    // مع كل مشروع ممولُه ومحاسبُه من السجل (المحاسب يُسند في «موازنات المشاريع»).
    const today0 = localDate(tzOf(env), nowOf(env));
    const PSQL = `SELECT p.id, p.name, p.name_ar AS nameAr, p.donor, a.name AS accountant, a.name_en AS accountantEn FROM projects p LEFT JOIN employees a ON a.id = p.accountant_id`;
    const regMine = user.employeeId == null ? [] : (await db.prepare(`${PSQL} WHERE p.id IN (SELECT project_id FROM employee_projects WHERE employee_id = ? AND ? BETWEEN from_date AND to_date) ORDER BY p.name`).bind(user.employeeId, today0).all()).results;
    out.projects = regMine.length ? regMine : (await db.prepare(`${PSQL} WHERE p.status = 'active' ORDER BY p.name`).all()).results;
    out.projectsMine = regMine.length > 0;
    if (user.employeeId == null) return json({ ok: true, prefill: out });
    const e = await db.prepare(`SELECT e.name, e.name_en, e.job_title, e.job_title_en, e.manager_id, c.name AS center, c.name_en AS center_en
      FROM employees e LEFT JOIN centers c ON c.id = e.center_id WHERE e.id = ?`).bind(user.employeeId).first();
    if (e) {
      Object.assign(out, { name: e.name || '', nameEn: e.name_en || '', title: e.job_title || '', titleEn: e.job_title_en || '', center: e.center || '', centerEn: e.center_en || '' });
      if (e.manager_id != null) {
        const m = await db.prepare('SELECT name, name_en, job_title, job_title_en FROM employees WHERE id = ?').bind(e.manager_id).first();
        if (m) out.manager = { name: m.name || '', nameEn: m.name_en || '', title: m.job_title || '', titleEn: m.job_title_en || '' };
      }
      const today = localDate(tzOf(env), nowOf(env));
      out.funders = (await db.prepare('SELECT DISTINCT funder FROM employee_projects WHERE employee_id = ? AND ? BETWEEN from_date AND to_date ORDER BY share DESC')
        .bind(user.employeeId, today).all()).results.map((r) => r.funder);
    }
    return json({ ok: true, prefill: out });
  });

  // قائمة الطلبات: طلباتي + طلبات فريقي (كمسؤول مباشر أو نائب) — والمسؤول يرى الكل.
  add('GET', '/api/po', async ({ db, user }) => {
    const team = managedIds(user), me = selfIds(user);
    const where = user.role === 'admin' ? '1 = 1' : `(p.requester_id = ?${team.length ? ` OR e.manager_id IN (${team.map(() => '?').join(',')})` : ''}${me.length ? `
      OR (p.chain IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(p.chain) j WHERE json_extract(j.value, '$.employeeId') IN (${me.map(() => '?').join(',')})))` : ''})`;
    const params = user.role === 'admin' ? [] : [user.id, ...team, ...me];
    const rows = (await db.prepare(`${SELECT} WHERE ${where} ORDER BY COALESCE(p.planned_date, '9999'), p.updated_at DESC LIMIT 500`).bind(...params).all()).results;
    return json({ ok: true, orders: rows.map((r) => view(user, r)) });
  });

  add('POST', '/api/po', async ({ request, db, user }) => {
    const { body, error } = await readJson(request);
    if (error) return error;
    const c = cleanData(body.data || {});
    if (c.error) return bad(c.error);
    const planned = body.plannedDate ? String(body.plannedDate) : null;
    if (planned && !isDate(planned)) return bad('تاريخ التنفيذ المخطط غير صالح');
    const meta = c.data.meta || {};
    const r = await db.prepare(`INSERT INTO purchase_orders (requester_id, employee_id, title, project, planned_date, total, currency, data, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(user.id, user.employeeId ?? null, str(body.title, 160) || null, str(meta.project, 300) || null, planned,
      totalOf(c.data), CURRENCIES.includes(meta.currency) ? meta.currency : 'ILS', c.text, user.email).run();
    return json({ ok: true, id: r.meta.last_row_id });
  });

  async function load(db, id) {
    return db.prepare(`${SELECT} WHERE p.id = ?`).bind(Number(id) || 0).first();
  }

  add('GET', '/api/po/:id', async ({ db, user, params }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    let data = {};
    try { data = JSON.parse(row.data); } catch { /* يبقى فارغاً */ }
    return json({ ok: true, order: { ...view(user, row), data } });
  });

  add('PUT', '/api/po/:id', async ({ request, db, user, params }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    if (!canEdit(user, row, row)) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const c = cleanData(body.data);
    if (c.error) return bad(c.error);
    const planned = body.plannedDate ? String(body.plannedDate) : null;
    if (planned && !isDate(planned)) return bad('تاريخ التنفيذ المخطط غير صالح');
    const meta = c.data.meta || {};
    const r = await db.prepare(`UPDATE purchase_orders SET data = ?, title = ?, project = ?, planned_date = ?, total = ?, currency = ?,
      version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE id = ? AND version = ? AND status = 'draft'`)
      .bind(c.text, str(body.title, 160) || null, str(meta.project, 300) || null, planned, totalOf(c.data), CURRENCIES.includes(meta.currency) ? meta.currency : 'ILS',
        user.email, row.id, Number(body.version) || 0).run();
    if (!r.meta.changes) {
      const now = await load(db, row.id);
      return json({ ok: false, conflict: true, error: 'عدّل شخص آخر هذا الطلب للتو. حُدّثت نسختك بآخر تعديلاته.', version: now.version, updatedBy: now.updated_by }, 409);
    }
    return json({ ok: true, version: row.version + 1 });
  });

  add('DELETE', '/api/po/:id', async ({ db, user, params }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    if (row.status !== 'draft' || (row.requester_id !== user.id && user.role !== 'admin')) return forbidden();
    await db.batch([
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').bind(row.id),
      auditStmt(db, user, 'po.delete', 'purchase_orders', row.id, { title: row.title }),
    ]);
    return json({ ok: true });
  });

  // ------------------------------------------------------------ سلسلة الاعتماد
  const STEP_LBL = { manager: 'المسؤول المباشر', accountant: 'محاسب المشروع', finance: 'الشؤون الإدارية والمالية', ed: 'المديرة التنفيذية' };
  const empOf = (db, id) => (id ? db.prepare('SELECT e.id, e.name, e.job_title AS title, COALESCE(NULLIF(e.email, \'\'), u.email) AS email, e.status FROM employees e LEFT JOIN users u ON u.employee_id = e.id AND u.active = 1 WHERE e.id = ?').bind(id).first() : null);

  /** لقطة السلسلة لحظة التقديم: معتمِد كل خطوة حسب الإعدادات، وتُتخطّى الخطوة الفارغة أو التي معتمِدها مقدّم الطلب أو معتمِد الخطوة السابقة نفسه. */
  async function buildChain(db, row, data) {
    const cfg = await loadConfig(db);
    const proj = data?.meta?.project ? await findProject(db, data.meta.project) : null;
    const acc = proj ? (await db.prepare('SELECT accountant_id AS a FROM projects WHERE id = ?').bind(proj.id).first())?.a : null;
    const autoId = { manager: row.manager_id, accountant: acc, finance: cfg.signers.financeId, ed: cfg.signers.edId };
    const chain = [];
    let prev = null;
    for (const key of STEPS) {
      const c = cfg.chain?.[key] || { mode: 'auto' };
      const id = c.mode === 'skip' ? null : c.mode === 'person' ? c.id : autoId[key];
      const e = id ? await empOf(db, id) : null;
      const st = { key, label: STEP_LBL[key], employeeId: e?.status === 'active' ? e.id : null, name: e?.name || '', title: e?.title || '', email: e?.email || '', status: 'pending', at: null, note: '' };
      if (c.mode === 'skip') Object.assign(st, { status: 'skipped', note: 'بلا اعتماد في هذه الخطوة حسب الإعدادات' });
      else if (!st.employeeId) Object.assign(st, { status: 'skipped', note: key === 'accountant' ? 'لا محاسب مسند لمشروع الطلب' : 'لم يُحدَّد معتمِد لهذه الخطوة' });
      else if (st.employeeId === row.employee_id) Object.assign(st, { status: 'skipped', note: 'المعتمِد هو مقدّم الطلب' });
      else if (prev && st.employeeId === prev) Object.assign(st, { status: 'skipped', note: 'المعتمِد نفسه في الخطوة السابقة' });
      if (st.status === 'pending') prev = st.employeeId;
      chain.push(st);
    }
    return chain;
  }

  async function nextNumber(db, year) {
    const r = await db.prepare("SELECT MAX(CAST(substr(number, 9) AS INTEGER)) AS n FROM purchase_orders WHERE number LIKE ?").bind(`PO-${year}-%`).first();
    return `PO-${year}-${String((r?.n || 0) + 1).padStart(4, '0')}`;
  }

  // البريد (إن كان مضبوطاً): للمعتمِد التالي عند وصول الطلب إليه، ولمقدّم الطلب عند الإرجاع أو الرفض أو الاعتماد النهائي.
  function notify(ctx, to, subject, linesArr, poId) {
    const mailer = mailerFor(ctx.env);
    if (!mailer || !to) return undefined;
    const url = `${new URL(ctx.url).origin}/#/po/${poId}`;
    const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7"><p><b>${esc(subject)}</b></p>${linesArr.map(([k, v]) => `<div>${esc(k)}: ${esc(v)}</div>`).join('')}<p><a href="${url}">فتح الطلب في بوابة النوى الرقمية</a></p></div>`;
    const text = `${subject}\n${linesArr.map(([k, v]) => `${k}: ${v}`).join('\n')}\n${url}`;
    const job = mailer.send({ to, subject, html, text }).catch((e) => logMailFailure(ctx.db, 'po.notify', poId, e).catch(() => {}));
    return ctx.defer ? ctx.defer(job) : job;
  }
  // الطلب يُسمّى بعنوانه في البريد (والرقم في التفاصيل)، وبرقمه فقط إن لم يكن له عنوان
  const nameOf = (row) => (String(row.title || '').trim() ? `«${String(row.title).trim()}»` : row.number || `#${row.id}`);
  const summary = (row) => [['رقم الطلب', row.number || `#${row.id}`], ['العنوان', row.title || '—'], ['المشروع', row.project || '—'], ['مقدّم الطلب', row.employee_name || row.requester_email], ['الإجمالي', `${row.total} ${row.currency}`]];
  const ev = (db, id, kind, step, user, note) => db.prepare('INSERT INTO po_events (po_id, kind, step, actor, actor_name, note) VALUES (?, ?, ?, ?, ?, ?)').bind(id, kind, step, user.email, user.employeeName || user.email, note || null);

  add('POST', '/api/po/:id/submit', async ({ db, user, params, env, url, defer }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    if (row.status !== 'draft' || (row.requester_id !== user.id && user.role !== 'admin')) return forbidden();
    let data = {};
    try { data = JSON.parse(row.data); } catch { /* فارغ */ }
    const items = (data.items || []).filter((it) => it && (it.a || '').trim());
    const missing = [];
    if (!(data.meta?.project || '').trim()) missing.push('اسم المشروع');
    if (!(data.meta?.budget || '').trim()) missing.push('بند الصرف');
    if (!items.length) missing.push('صنف واحد على الأقل');
    if (!(row.total > 0)) missing.push('الكمية والسعر (الإجمالي صفر)');
    if (missing.length) return bad(`أكمل قبل الإرسال: ${missing.join('، ')}`);
    const chain = await buildChain(db, row, data);
    const first = chain.find((x) => x.status === 'pending');
    // لا يُعتمد طلب دون أي معتمِد: إن تُخطّيت كل الخطوات فالإعدادات ناقصة
    if (!first) return bad('لا يوجد معتمِد لأي خطوة في سلسلة الاعتماد لهذا الطلب. راجع «سلسلة الاعتماد» في إعدادات طلب الشراء أو محاسب المشروع.');
    const year = (row.submitted_at || new Date().toISOString()).slice(0, 4);
    const number = row.number || await nextNumber(db, year);
    const done = !first;
    await db.batch([
      db.prepare(`UPDATE purchase_orders SET status = ?, chain = ?, step = ?, number = ?, submitted_at = datetime('now'), decided_at = ?, return_note = NULL,
        version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE id = ? AND status = 'draft'`)
        .bind(done ? 'approved' : 'submitted', JSON.stringify(chain), first?.key || null, number, done ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, user.email, row.id),
      ev(db, row.id, 'submit', null, user, null),
      auditStmt(db, user, 'po.submit', 'purchase_orders', row.id, { number }),
    ]);
    const ctx = { env, db, url, defer };
    const fresh = await load(db, row.id);
    if (first) notify(ctx, first.email, `طلب الشراء ${nameOf(fresh)} بانتظار اعتمادك (${first.label})`, summary(fresh), row.id);
    return json({ ok: true, number, status: done ? 'approved' : 'submitted', step: first?.key || null });
  });

  add('POST', '/api/po/:id/decide', async ({ request, db, user, params, env, url, defer }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    if (row.status !== 'submitted') return bad('الطلب ليس بانتظار الاعتماد');
    const chain = chainOf(row);
    const i = chain.findIndex((x) => x.key === row.step);
    const st = chain[i];
    if (!actsFor(user, st)) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const action = body.action;
    const note = (clip(String(body.note || ''), 1000) || '').trim();
    if (!['approve', 'return', 'reject'].includes(action)) return bad('إجراء غير معروف');
    if (action !== 'approve' && !note) return bad(action === 'return' ? 'اكتب ما المطلوب تعديله' : 'اكتب سبب الرفض');
    // خطوة المحاسب: يقرّر هل يسمح بند الموازنة بالصرف؛ لا يُعتمد الطلب والبند لا يسمح
    if (st.key === 'accountant') {
      if (action === 'approve' && body.budgetOk !== true) return bad('أكّد أن بند الموازنة يسمح بالصرف قبل الاعتماد، وإن لم يسمح فأرجع الطلب أو ارفضه');
      st.budgetOk = action === 'approve' ? true : body.budgetOk === true ? true : false;
    }
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const ctx = { env, db, url, defer };
    const by = user.employeeName || user.email;
    Object.assign(st, { status: action === 'approve' ? 'approved' : action === 'return' ? 'returned' : 'rejected', at: now, note, by });
    let status = 'submitted', step = st.key, next = null;
    if (action === 'approve') {
      next = chain.slice(i + 1).find((x) => x.status === 'pending');
      if (next) step = next.key; else { status = 'approved'; step = null; }
    } else if (action === 'return') {
      status = 'draft'; step = null;
    } else { status = 'rejected'; step = null; }
    const r = await db.batch([
      db.prepare(`UPDATE purchase_orders SET status = ?, step = ?, chain = ?, return_note = ?, decided_at = ?, version = version + 1, updated_at = datetime('now'), updated_by = ?
        WHERE id = ? AND status = 'submitted' AND step = ?`)
        .bind(status, step, JSON.stringify(chain), action === 'return' ? note : null, status === 'submitted' || status === 'draft' ? null : now, user.email, row.id, row.step),
      ev(db, row.id, action, st.key, user, note),
      auditStmt(db, user, `po.${action}`, 'purchase_orders', row.id, { step: st.key }),
    ]);
    if (!r[0]?.meta?.changes) return bad('تغيّرت حالة الطلب للتو. حدّث الصفحة.', 409);
    const fresh = await load(db, row.id);
    const reqEmail = row.requester_email;
    if (next) notify(ctx, next.email, `طلب الشراء ${nameOf(fresh)} بانتظار اعتمادك (${next.label})`, summary(fresh), row.id);
    if (status === 'approved') notify(ctx, reqEmail, `اعتُمد طلب الشراء ${nameOf(fresh)}`, summary(fresh), row.id);
    if (action === 'return') notify(ctx, reqEmail, `أُرجع طلب الشراء ${nameOf(fresh)} للتعديل`, [...summary(fresh), ['من', `${by} (${st.label})`], ['المطلوب', note]], row.id);
    if (action === 'reject') notify(ctx, reqEmail, `رُفض طلب الشراء ${nameOf(fresh)}`, [...summary(fresh), ['من', `${by} (${st.label})`], ['السبب', note]], row.id);
    return json({ ok: true, status, step });
  });

  // ملاحظة على الطلب من أي طرف فيه (مقدّمه، مسؤوله، معتمِدوه) دون تغيير حالته
  add('POST', '/api/po/:id/note', async ({ request, db, user, params }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    const { body, error } = await readJson(request);
    if (error) return error;
    const note = (clip(String(body.note || ''), 1000) || '').trim();
    if (!note) return bad('اكتب الملاحظة');
    const st = chainOf(row).find((x) => actsFor(user, x) && user.role !== 'admin') || null;
    await db.batch([ev(db, row.id, 'note', st?.key || null, user, note)]);
    return json({ ok: true });
  });

  add('GET', '/api/po/:id/events', async ({ db, user, params }) => {
    const row = await load(db, params.id);
    if (!row || !canSee(user, row, row)) return notFound('الطلب');
    const rows = (await db.prepare('SELECT kind, step, actor_name AS name, note, at FROM po_events WHERE po_id = ? ORDER BY id').bind(row.id).all()).results;
    return json({ ok: true, events: rows });
  });
}
