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

const KEY = 'po_config';
const MAX_DATA = 60 * 1024;
const CURRENCIES = ['ILS', 'USD', 'JOD', 'EUR'];

export const EMPTY_CONFIG = {
  centers: [],
  projects: [], // { name, donor, budgets: [], accountantId (موظف من الهيكلية), accountant: { name, nameEn, email } (اسم احتياطي) }
  // خانة الشؤون الإدارية والمالية والمديرة التنفيذية: موظفان من الهيكلية (financeId/edId)، والاسم المكتوب احتياطي فقط
  signers: { financeId: null, edId: null, financeTitle: 'مدير/ة الشؤون الإدارية والمالية', financeTitleEn: 'Administrative and Financial Affairs Manager', financeName: '', financeNameEn: '', financeEmail: '', edEmail: '' },
};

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
  return { config: { centers, projects, signers } };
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
export function canSee(user, po, emp) {
  if (!user || !po) return false;
  if (user.role === 'admin' || po.requester_id === user.id) return true;
  return emp?.manager_id != null && managedIds(user).includes(emp.manager_id);
}
const canEdit = (user, po, emp) => po.status === 'draft' && canSee(user, po, emp);

const SELECT = `SELECT p.*, e.manager_id, e.name AS employee_name, u.email AS requester_email
  FROM purchase_orders p JOIN users u ON u.id = p.requester_id LEFT JOIN employees e ON e.id = p.employee_id`;

function view(user, row) {
  return {
    id: row.id, number: row.number, status: row.status, title: row.title, project: row.project, plannedDate: row.planned_date,
    total: row.total, currency: row.currency, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
    requester: row.employee_name || row.requester_email, mine: row.requester_id === user.id, canEdit: canEdit(user, row, row),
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
    const team = managedIds(user);
    const where = user.role === 'admin' ? '1 = 1' : `(p.requester_id = ? ${team.length ? `OR e.manager_id IN (${team.map(() => '?').join(',')})` : ''})`;
    const params = user.role === 'admin' ? [] : [user.id, ...team];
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
}
