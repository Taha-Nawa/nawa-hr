/**
 * موازنات المشاريع (بوابة النوى الرقمية).
 * - المحاسبون: موظفو دائرة الشؤون المالية والإدارية الفعّالون (من الهيكلية). الموارد البشرية أو المسؤول يُسند محاسب كل مشروع.
 * - محاسب المشروع وحده (والمسؤول) يبني الموازنة ويعدّلها ويرسلها للاعتماد.
 * - الاعتماد أو الإرجاع بملاحظة: مدير/ة الشؤون الإدارية والمالية (خانة الاعتماد في إعدادات طلب الشراء) أو المسؤول.
 * - المبالغ: يراها محاسب المشروع والمالية والمديرة التنفيذية والمدير العام (director) والمسؤول فقط.
 *   الموارد البشرية ترى المشاريع وحالة موازناتها ومحاسبيها بلا أرقام، ومقدّم طلب الشراء يرى أسماء البنود المعتمدة فقط.
 * - طلبات الشراء تأخذ بنود الصرف من آخر نسخة معتمدة، فتعديل موازنة معتمدة لا يوقف الطلبات حتى تُعتمد النسخة الجديدة.
 */
import { json, clip } from './util.js';
import { can } from './authz.js';
import { loadConfig } from './po.js';
import { findProject } from './project-registry.js';
import { normalizeBudget, totals, issues, poLines, isFinanceDept } from '../../public/js/budget-lib.js';

const EMPTY = { meta: {}, sections: [], lines: [] };
const parse = (s) => { try { const v = JSON.parse(s || '{}'); return { ...EMPTY, ...v }; } catch { return { ...EMPTY }; } };

async function access(db, user) {
  const cfg = await loadConfig(db);
  const emp = user.employeeId;
  const approver = user.role === 'admin' || (emp != null && emp === cfg.signers.financeId);
  const viewer = approver || user.role === 'director' || (emp != null && emp === cfg.signers.edId);
  return { emp, approver, viewer, manage: can(user, 'project.manage') };
}
const rights = (a, p) => {
  const mine = a.emp != null && p.accountant_id === a.emp;
  return { mine, see: a.viewer || mine, edit: mine || a.approver, approve: a.approver };
};

async function accountants(db) {
  const rows = (await db.prepare("SELECT id, name, name_en AS nameEn, job_title AS title, department FROM employees WHERE status = 'active' ORDER BY name").all()).results;
  return rows.filter((r) => isFinanceDept(r.department)).map(({ department, ...r }) => r);
}

export function registerBudgetRoutes(add, kit) {
  const { bad, forbidden, notFound, readJson, auditStmt } = kit;

  add('GET', '/api/budgets/accountants', async ({ db, user }) => {
    const a = await access(db, user);
    if (!a.manage && !a.viewer) return forbidden();
    return json({ ok: true, accountants: await accountants(db) });
  });

  // إسناد محاسب المشروع (من دائرة الشؤون المالية والإدارية فقط)
  add('PUT', '/api/projects/:id/accountant', async ({ request, db, user, params }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const id = Number(params.id);
    const p = await db.prepare('SELECT id, name, accountant_id FROM projects WHERE id = ?').bind(id).first();
    if (!p) return notFound('المشروع');
    const { body, error } = await readJson(request);
    if (error) return error;
    const aid = body.accountantId == null || body.accountantId === '' ? null : Number(body.accountantId);
    if (aid != null && !(await accountants(db)).some((x) => x.id === aid)) return bad('المحاسب يجب أن يكون موظفاً فعّالاً في دائرة الشؤون المالية والإدارية');
    await db.batch([
      db.prepare("UPDATE projects SET accountant_id = ?, updated_at = datetime('now') WHERE id = ?").bind(aid, id),
      auditStmt(db, user, 'project.accountant', 'project', id, { from: p.accountant_id, to: aid }),
    ]);
    return json({ ok: true });
  });

  add('GET', '/api/budgets', async ({ db, user }) => {
    const a = await access(db, user);
    const rows = (await db.prepare(`SELECT p.id, p.name, p.name_ar, p.donor, p.status AS projectStatus, p.accountant_id, e.name AS accountant,
        b.status, b.draft, b.approved, b.updated_at, b.updated_by, b.approved_at
      FROM projects p LEFT JOIN employees e ON e.id = p.accountant_id LEFT JOIN project_budgets b ON b.project_id = p.id ORDER BY p.status, p.name`).all()).results;
    const list = rows.map((r) => {
      const rt = rights(a, r);
      if (!rt.see && !a.manage) return null;
      const d = parse(r.draft);
      const out = {
        id: r.id, name: r.name_ar || r.name, code: r.name, donor: r.donor, projectStatus: r.projectStatus,
        accountantId: r.accountant_id, accountant: r.accountant || null, status: r.status || 'none', hasApproved: !!r.approved,
        updatedAt: r.updated_at, approvedAt: r.approved_at, mine: rt.mine, lines: d.lines.length,
      };
      if (rt.see) { const t = totals(d); Object.assign(out, { sum: t.sum, total: d.meta.total ?? null, diff: t.diff, currency: d.meta.currency || '' }); }
      return out;
    }).filter(Boolean);
    return json({ ok: true, budgets: list, approver: a.approver, viewer: a.viewer, manage: a.manage, accountant: list.some((x) => x.mine) });
  });

  // بنود الصرف المعتمدة لطلب الشراء (أسماء بلا مبالغ) ومحاسب المشروع — لأي مستخدم مسجّل
  add('GET', '/api/budgets/lines', async ({ db, request }) => {
    const name = (clip(new URL(request.url).searchParams.get('project') || '', 200) || '').trim();
    if (!name) return json({ ok: true, project: null, lines: [] });
    const p = await findProject(db, name);
    if (!p) return json({ ok: true, project: null, lines: [] });
    const r = await db.prepare(`SELECT b.approved, e.name AS accountant, e.name_en AS accountantEn FROM projects p
      LEFT JOIN project_budgets b ON b.project_id = p.id LEFT JOIN employees e ON e.id = p.accountant_id WHERE p.id = ?`).bind(p.id).first();
    const ap = r?.approved ? parse(r.approved) : null;
    return json({ ok: true, project: { id: p.id, name: p.name }, approved: !!ap, lines: ap ? poLines(ap) : [], accountant: r?.accountant ? { name: r.accountant, nameEn: r.accountantEn || '' } : null });
  });

  const load = (db, id) => db.prepare(`SELECT p.id, p.name, p.name_ar, p.donor, p.start_date, p.end_date, p.accountant_id, e.name AS accountant, e.email AS accountantEmail,
      b.status, b.draft, b.approved, b.version, b.return_note, b.submitted_at, b.submitted_by, b.approved_at, b.approved_by, b.updated_at, b.updated_by
    FROM projects p LEFT JOIN employees e ON e.id = p.accountant_id LEFT JOIN project_budgets b ON b.project_id = p.id WHERE p.id = ?`).bind(id).first();

  add('GET', '/api/budgets/:id', async ({ db, user, params }) => {
    const a = await access(db, user);
    const r = await load(db, Number(params.id));
    if (!r) return notFound('المشروع');
    const rt = rights(a, r);
    if (!rt.see) return forbidden();
    let draft = parse(r.draft);
    if (!r.status) { // موازنة لم تبدأ: تُعبّأ من سجل المشاريع
      draft = { ...EMPTY, meta: { nameAr: r.name_ar || r.name, donor: r.donor || '', start: r.start_date || '', end: r.end_date || '', accountantEmail: r.accountantEmail || '' } };
    }
    return json({
      ok: true,
      project: { id: r.id, name: r.name_ar || r.name, code: r.name, accountantId: r.accountant_id, accountant: r.accountant },
      budget: draft, approved: r.approved ? parse(r.approved) : null,
      status: r.status || 'none', version: r.version || 0, returnNote: r.return_note || '',
      submittedAt: r.submitted_at, submittedBy: r.submitted_by, approvedAt: r.approved_at, approvedBy: r.approved_by, updatedAt: r.updated_at, updatedBy: r.updated_by,
      canEdit: rt.edit, canApprove: rt.approve,
    });
  });

  add('PUT', '/api/budgets/:id', async ({ request, db, user, params }) => {
    const a = await access(db, user);
    const id = Number(params.id);
    const r = await load(db, id);
    if (!r) return notFound('المشروع');
    if (!rights(a, r).edit) return forbidden();
    const { body, error } = await readJson(request, 512 * 1024);
    if (error) return error;
    const v = normalizeBudget(body.budget);
    if (v.error) return bad(v.error);
    if (r.status && Number(body.version) !== r.version) return bad('عُدّلت الموازنة من جهاز أو شخص آخر. أعد فتحها ثم عدّل.', 409);
    const data = JSON.stringify(v.budget);
    // أي تعديل يعيد الموازنة مسودة؛ النسخة المعتمدة السابقة تبقى لطلبات الشراء حتى يُعتمد الجديد
    await db.batch([
      r.status
        ? db.prepare("UPDATE project_budgets SET draft = ?, status = 'draft', version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE project_id = ?").bind(data, user.email, id)
        : db.prepare('INSERT INTO project_budgets (project_id, draft, updated_by) VALUES (?, ?, ?)').bind(id, data, user.email),
      auditStmt(db, user, 'budget.save', 'project', id, { lines: v.budget.lines.length, ...(body.source ? { source: clip(String(body.source), 40) } : {}) }),
    ]);
    return json({ ok: true, version: r.status ? r.version + 1 : 1, status: 'draft', budget: v.budget });
  });

  add('POST', '/api/budgets/:id/submit', async ({ db, user, params }) => {
    const a = await access(db, user);
    const id = Number(params.id);
    const r = await load(db, id);
    if (!r || !r.status) return notFound('الموازنة');
    if (!rights(a, r).edit) return forbidden();
    if (r.status === 'submitted') return bad('الموازنة مرسلة للاعتماد بالفعل');
    const list = issues(parse(r.draft));
    if (list.length) return json({ ok: false, error: 'لا يمكن الإرسال قبل استكمال الموازنة', issues: list }, 400);
    await db.batch([
      db.prepare("UPDATE project_budgets SET status = 'submitted', submitted_at = datetime('now'), submitted_by = ?, return_note = NULL, version = version + 1 WHERE project_id = ?").bind(user.email, id),
      auditStmt(db, user, 'budget.submit', 'project', id, null),
    ]);
    return json({ ok: true });
  });

  add('POST', '/api/budgets/:id/approve', async ({ db, user, params }) => {
    const a = await access(db, user);
    const id = Number(params.id);
    const r = await load(db, id);
    if (!r || !r.status) return notFound('الموازنة');
    if (!a.approver) return forbidden();
    if (r.status !== 'submitted') return bad('تُعتمد الموازنة بعد أن يرسلها المحاسب');
    const d = parse(r.draft);
    const list = issues(d);
    if (list.length) return json({ ok: false, error: 'الموازنة غير مكتملة', issues: list }, 400);
    await db.batch([
      db.prepare("UPDATE project_budgets SET status = 'approved', approved = draft, approved_at = datetime('now'), approved_by = ?, version = version + 1 WHERE project_id = ?").bind(user.email, id),
      // تواريخ المشروع وبياناته في السجل من الموازنة المعتمدة (ما كان فارغاً منها)
      db.prepare(`UPDATE projects SET start_date = COALESCE(NULLIF(?, ''), start_date), end_date = COALESCE(NULLIF(?, ''), end_date),
          name_ar = COALESCE(NULLIF(name_ar, ''), NULLIF(?, '')), donor = COALESCE(NULLIF(donor, ''), NULLIF(?, '')), updated_at = datetime('now') WHERE id = ?`)
        .bind(d.meta.start || '', d.meta.end || '', d.meta.nameAr || '', d.meta.donor || '', id),
      auditStmt(db, user, 'budget.approve', 'project', id, { lines: d.lines.length }),
    ]);
    return json({ ok: true });
  });

  add('POST', '/api/budgets/:id/return', async ({ request, db, user, params }) => {
    const a = await access(db, user);
    const id = Number(params.id);
    const r = await load(db, id);
    if (!r || !r.status) return notFound('الموازنة');
    if (!a.approver) return forbidden();
    if (r.status !== 'submitted') return bad('لا توجد موازنة مرسلة لإرجاعها');
    const { body, error } = await readJson(request);
    if (error) return error;
    const note = (clip(String(body.note || ''), 1000) || '').trim();
    if (!note) return bad('اكتب سبب الإرجاع ليعرف المحاسب ما المطلوب');
    await db.batch([
      db.prepare("UPDATE project_budgets SET status = 'returned', return_note = ?, version = version + 1 WHERE project_id = ?").bind(note, id),
      auditStmt(db, user, 'budget.return', 'project', id, { note }),
    ]);
    return json({ ok: true });
  });

  add('GET', '/api/budgets/:id/log', async ({ db, user, params }) => {
    const a = await access(db, user);
    const r = await load(db, Number(params.id));
    if (!r) return notFound('المشروع');
    if (!rights(a, r).see) return forbidden();
    const rows = (await db.prepare("SELECT actor, action, detail, at FROM audit_log WHERE entity = 'project' AND entity_id = ? AND action LIKE 'budget.%' ORDER BY id DESC LIMIT 100").bind(String(r.id)).all()).results;
    return json({ ok: true, log: rows });
  });
}
