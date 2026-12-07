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
import { loadConfig, chainOf, actsFor } from './po.js';
import { findProject } from './project-registry.js';
import { normalizeBudget, totals, issues, poLines, isFinanceDept, KINDS, lineTotal } from '../../public/js/budget-lib.js';

const HIST_KEY = 'budgets_history_v1';
const bare = (t) => String(t || '').replace(/^\s*[\d٠-٩]+(?:[.\-][\d٠-٩]+)*\s*[-–—:]?\s*/, '').replace(/\s+/g, ' ').trim();
const norm = (t) => bare(t).toLowerCase();
const isLatin = (t) => /[A-Za-z]/.test(t || '') && !/[\u0600-\u06FF]/.test(t || '');

/**
 * بنود الصرف السابقة لكل مشروع كبنود منفصلة في مسودة موازنته: من قوائم إعدادات طلب الشراء القديمة، ومن «بند الصرف»
 * المكتوب في طلبات الشراء السابقة. يُضاف ما ليس موجوداً فقط (بالاسم)، في قسم «للمراجعة»، ولا تُمسّ موازنة مرسلة أو معتمدة.
 */
export async function importHistory(db, actor = 'system') {
  const cfg = await loadConfig(db);
  const want = new Map(); // projectId → Set(names)
  const addName = (pid, name, source) => {
    const b = bare(name);
    if (!b) return;
    if (!want.has(pid)) want.set(pid, new Map());
    const m = want.get(pid);
    if (!m.has(b.toLowerCase())) m.set(b.toLowerCase(), { name: b, source });
  };
  for (const cp of cfg.projects) {
    const p = await findProject(db, cp.name);
    if (p) for (const n of cp.budgets) addName(p.id, n, 'قوائم الإعدادات السابقة');
  }
  const pos = (await db.prepare("SELECT project, json_extract(data, '$.meta.project') AS mp, json_extract(data, '$.meta.budget') AS bl FROM purchase_orders WHERE json_valid(data)").all()).results;
  const cache = new Map();
  for (const o of pos) {
    const name = String(o.mp || o.project || '').trim();
    if (!name || !String(o.bl || '').trim()) continue;
    if (!cache.has(name)) cache.set(name, await findProject(db, name));
    const p = cache.get(name);
    if (p) for (const n of String(o.bl).split(/\n|،\s*(?=\S)/)) addName(p.id, n, 'طلبات الشراء السابقة');
  }
  let added = 0, projects = 0, skipped = 0;
  const stmts = [];
  for (const [pid, names] of want) {
    const r = await db.prepare('SELECT p.name, p.name_ar, p.donor, b.status, b.draft FROM projects p LEFT JOIN project_budgets b ON b.project_id = p.id WHERE p.id = ?').bind(pid).first();
    if (!r) continue;
    if (r.status === 'submitted' || r.status === 'approved') { skipped++; continue; }
    const d = r.status ? parse(r.draft) : { ...blank(), meta: { nameAr: r.name_ar || r.name, donor: r.donor || '' } };
    d.sections = Array.isArray(d.sections) ? d.sections : []; d.lines = Array.isArray(d.lines) ? d.lines : [];
    const have = new Set(d.lines.flatMap((l) => [norm(l.name), norm(l.nameEn)]).filter(Boolean));
    const fresh = [...names.values()].filter((x) => !have.has(x.name.toLowerCase()));
    if (!fresh.length) continue;
    let sec = d.sections.find((x) => /للمراجعة/.test(x.name || ''));
    if (!sec) {
      const next = Math.max(0, ...d.sections.map((x) => parseInt(x.code, 10)).filter(Number.isFinite)) + 1;
      sec = { code: String(next), name: 'بنود منقولة من القوائم وطلبات الشراء السابقة — للمراجعة', nameEn: '' };
      d.sections.push(sec);
    }
    let n = Math.max(0, ...d.lines.filter((l) => l.section === sec.code).map((l) => parseInt(String(l.code).split('.').pop(), 10)).filter(Number.isFinite));
    for (const x of fresh) {
      const en = isLatin(x.name);
      d.lines.push({ code: `${sec.code}.${++n}`, section: sec.code, name: en ? '' : x.name, nameEn: en ? x.name : '', kind: '', po: true, unit: '', qty: null, months: null, unitCost: null, share: null, center: '', closed: false, notes: `منقول من ${x.source}` });
    }
    added += fresh.length; projects++;
    const data = JSON.stringify(d);
    stmts.push(r.status
      ? db.prepare("UPDATE project_budgets SET draft = ?, version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE project_id = ?").bind(data, actor, pid)
      : db.prepare('INSERT INTO project_budgets (project_id, draft, updated_by) VALUES (?, ?, ?)').bind(Number(pid), data, actor));
    stmts.push(db.prepare("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (?, 'budget.history', 'project', ?, ?)").bind(actor, String(pid), JSON.stringify({ added: fresh.length })));
  }
  stmts.push(db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(HIST_KEY, JSON.stringify({ at: new Date().toISOString(), added, projects })));
  await db.batch(stmts);
  return { added, projects, skipped };
}
// نسخة جديدة في كل مرة: الكائن الفارغ مشترك ولا يجوز أن تُضاف بنود مشروع إلى مصفوفته
const blank = () => ({ meta: {}, sections: [], lines: [] });
const parse = (s) => { try { const v = JSON.parse(s || '{}'); return { ...blank(), ...v }; } catch { return blank(); } };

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

/**
 * بيانات المشروع المعروفة في نظام الشؤون الإدارية، لتعبئة الحقول الفارغة في الموازنة تلقائياً:
 * الاسم الإنجليزي والممول بالإنجليزية من اسم السجل («الممول / العنوان»)، والاسم المختصر من الاسم العربي،
 * والشريك والتواريخ من عقود المشروع (وتوزيع الموظفين عليه)، والمراكز من مراكز موظفيه الحاليين.
 */
export async function knownMeta(db, p, today = new Date().toISOString().slice(0, 10)) {
  const out = {};
  const latin = (t) => /[A-Za-z]/.test(t || '') && !/[\u0600-\u06FF]/.test(t || '');
  const i = (p.name || '').lastIndexOf('/');
  const title = i > 0 ? p.name.slice(i + 1).trim() : p.name;
  const donorPart = i > 0 ? p.name.slice(0, i).trim() : '';
  if (latin(title)) out.nameEn = title;
  if (latin(p.donor)) out.donorEn = p.donor; else if (latin(donorPart)) out.donorEn = donorPart;
  if (p.name_ar) out.shortName = p.name_ar.split(/[:：]/)[0].replace(/^مشروع\s+/, '').trim().slice(0, 60);
  const own = `(trim(c.project) = ?1 COLLATE NOCASE OR EXISTS (SELECT 1 FROM project_aliases a WHERE a.project_id = ?2 AND a.alias = trim(c.project)))`;
  try {
    const c = await db.prepare(`SELECT MIN(NULLIF(c.d_from, '')) AS f, MAX(NULLIF(c.d_to, '')) AS t,
        (SELECT c2.partner FROM contracts c2 WHERE (trim(c2.project) = ?1 COLLATE NOCASE OR EXISTS (SELECT 1 FROM project_aliases a WHERE a.project_id = ?2 AND a.alias = trim(c2.project)))
           AND trim(COALESCE(c2.partner, '')) <> '' GROUP BY c2.partner ORDER BY COUNT(*) DESC LIMIT 1) AS partner
      FROM contracts c WHERE ${own}`).bind(p.name, p.id).first();
    if (c?.partner) out.partner = c.partner.trim();
    if (c?.f) out.start = c.f.slice(0, 10);
    if (c?.t) out.end = c.t.slice(0, 10);
  } catch { /* جدول العقود */ }
  // تواريخ توزيع الموظفين افتراضية غالباً (بداية السنة ونهاية مفتوحة)، فالتواريخ من عقود المشروع أو من سجل المشاريع فقط
  if (p.start_date) out.start = p.start_date;
  if (p.end_date) out.end = p.end_date;
  const cs = (await db.prepare(`SELECT DISTINCT c.name FROM employee_projects ep JOIN employees e ON e.id = ep.employee_id AND e.status = 'active'
      JOIN centers c ON c.id = e.center_id WHERE ep.project_id = ? AND ? BETWEEN ep.from_date AND ep.to_date ORDER BY c.name`).bind(p.id, today).all()).results.map((r) => r.name);
  if (cs.length) out.centers = cs.join('، ');
  return out;
}

// أنواع الصرف: قائمة واحدة مشتركة لكل الموازنات (settings.budget_kinds)، تبدأ بأنواع القالب المعتمد.
// المحاسب يضيف نوعاً جديداً من لوحة البند فيُحفظ في القائمة مع الموازنة، والمسؤول يرتّبها ويحذف من إعدادات طلب الشراء.
const KINDS_KEY = 'budget_kinds';
const cleanKinds = (list) => [...new Set((Array.isArray(list) ? list : []).map((k) => String(k ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 80);
export async function loadKinds(db) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(KINDS_KEY).first();
  try { const v = cleanKinds(JSON.parse(r?.value || 'null')); return v.length ? v : [...KINDS]; } catch { return [...KINDS]; }
}
const saveKinds = (db, list) => db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(KINDS_KEY, JSON.stringify(cleanKinds(list)));

// ---- استهلاك الموازنة: ما صُرف على كل بند من طلبات الشراء المعتمدة، وما هو قيد الاعتماد
/** بند الموازنة الذي يشير إليه «بند الصرف» في الطلب: بالرمز في أوله، أو بالاسم العربي أو الإنجليزي. */
export function matchLine(lines, text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const code = (t.match(/^([\d٠-٩]+(?:[.\-][\d٠-٩]+)*)/) || [])[1];
  if (code) { const l = lines.find((x) => x.code === code); if (l) return l; }
  const n = norm(t);
  return lines.find((x) => norm(x.name) === n || norm(x.nameEn) === n) || null;
}
/** قيمة الطلب بعملة الموازنة (بسعر الصرف المعتمد للشيكل)، أو null إن تعذّر التحويل. */
export function inBudgetCurrency(total, cur, meta) {
  const bc = meta?.currency || 'ILS';
  if (!cur || cur === bc) return total;
  const fx = Number(meta?.fx) || 0;
  if (fx > 0 && cur === 'ILS') return total / fx;
  return null;
}
const LEVEL_NEAR = 0.1; // يُعدّ البند «قارب على النفاد» إن بقي منه أقل من 10%
export const levelOf = (amount, after) => (after < -0.005 ? 'over' : amount > 0 && after < amount * LEVEL_NEAR ? 'near' : 'ok');

/** لكل بند: المعتمد (صُرف) وقيد الاعتماد، مع الطلبات التي تعذّر تحويل عملتها. exclude: طلب لا يُحسب (الطلب قيد القرار). */
export async function spendOf(db, projectId, budget, exclude = null) {
  const out = {}; let unconverted = 0;
  const rows = (await db.prepare("SELECT id, status, total, currency, project, data FROM purchase_orders WHERE status IN ('approved', 'submitted')").all()).results;
  const cache = new Map();
  for (const r of rows) {
    if (exclude != null && r.id === exclude) continue;
    let d = {}; try { d = JSON.parse(r.data || '{}'); } catch { /* */ }
    const name = String(d.meta?.project || r.project || '').trim();
    if (!cache.has(name)) cache.set(name, name ? await findProject(db, name) : null);
    if (cache.get(name)?.id !== projectId) continue;
    const l = matchLine(budget.lines || [], d.meta?.budget);
    if (!l) continue;
    const v = inBudgetCurrency(Number(r.total) || 0, r.currency, budget.meta);
    if (v == null) { unconverted++; continue; }
    const s = (out[l.code] ||= { approved: 0, pending: 0, count: 0 });
    s[r.status === 'approved' ? 'approved' : 'pending'] += v; s.count++;
  }
  for (const s of Object.values(out)) { s.approved = Math.round(s.approved * 100) / 100; s.pending = Math.round(s.pending * 100) / 100; }
  return { lines: out, unconverted };
}

async function accountants(db) {
  const rows = (await db.prepare("SELECT id, name, name_en AS nameEn, job_title AS title, department FROM employees WHERE status = 'active' ORDER BY name").all()).results;
  return rows.filter((r) => isFinanceDept(r.department)).map(({ department, ...r }) => r);
}

export function registerBudgetRoutes(add, kit) {
  const { bad, forbidden, notFound, readJson, auditStmt } = kit;

  add('GET', '/api/budgets/kinds', async ({ db }) => json({ ok: true, kinds: await loadKinds(db) }));
  add('PUT', '/api/budgets/kinds', async ({ request, db, user }) => {
    const a = await access(db, user);
    if (!a.approver && user.role !== 'admin') return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const kinds = cleanKinds(body.kinds);
    if (!kinds.length) return bad('أبقِ نوع صرف واحداً على الأقل');
    await db.batch([saveKinds(db, kinds), auditStmt(db, user, 'budget.kinds', 'settings', KINDS_KEY, { count: kinds.length })]);
    return json({ ok: true, kinds });
  });

  // ما ينتظر المستخدم في تطبيق طلب الشراء (للعدّاد على بطاقة البوابة والقائمة الجانبية)
  add('GET', '/api/po-inbox', async ({ db, user }) => {
    const subs = (await db.prepare("SELECT step, chain FROM purchase_orders WHERE status = 'submitted'").all()).results;
    const pending = subs.filter((r) => actsFor(user, chainOf(r).find((x) => x.key === r.step))).length;
    const returned = (await db.prepare("SELECT COUNT(*) AS n FROM purchase_orders WHERE requester_id = ? AND status = 'draft' AND return_note IS NOT NULL").bind(user.id).first())?.n || 0;
    const a = await access(db, user);
    const toApprove = a.approver ? (await db.prepare("SELECT COUNT(*) AS n FROM project_budgets WHERE status = 'submitted'").first())?.n || 0 : 0;
    const back = a.emp != null ? (await db.prepare("SELECT COUNT(*) AS n FROM project_budgets b JOIN projects p ON p.id = b.project_id WHERE b.status = 'returned' AND p.accountant_id = ?").bind(a.emp).first())?.n || 0 : 0;
    return json({ ok: true, pending, returned, budgets: toApprove + back, total: pending + returned + toApprove + back });
  });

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

  // نقل البنود السابقة: يجري تلقائياً مرة واحدة عند أول فتح للقائمة من المسؤول أو المالية، ويمكن إعادته يدوياً (لا يكرر ما نُقل)
  add('POST', '/api/budgets/import-history', async ({ db, user }) => {
    const a = await access(db, user);
    if (!a.approver && !a.manage) return forbidden();
    return json({ ok: true, ...(await importHistory(db, user.email)) });
  });

  add('GET', '/api/budgets', async ({ db, user }) => {
    const a = await access(db, user);
    let imported = null;
    if ((a.approver || a.manage) && !(await db.prepare('SELECT 1 FROM settings WHERE key = ?').bind(HIST_KEY).first())) imported = await importHistory(db, user.email);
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
    return json({ ok: true, budgets: list, approver: a.approver, viewer: a.viewer, manage: a.manage, accountant: list.some((x) => x.mine), imported });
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
    // حدود الشراء الفعّالة: الخاصة بالمشروع من موازنته المعتمدة، وإلا العامة من إعدادات طلب الشراء
    const own = ap?.meta?.procurement?.mode === 'custom' && ap.meta.procurement.tiers?.length;
    const cfg = await loadConfig(db);
    const procurement = own ? ap.meta.procurement : cfg.procurement;
    return json({
      ok: true, project: { id: p.id, name: p.name }, approved: !!ap, lines: ap ? poLines(ap) : [], accountant: r?.accountant ? { name: r.accountant, nameEn: r.accountantEn || '' } : null,
      procurement: { ...procurement, source: own ? 'project' : 'general' }, fx: ap?.meta?.fx ?? null, budgetCurrency: ap?.meta?.currency || null,
    });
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
      draft = { ...blank(), meta: { nameAr: r.name_ar || r.name, donor: r.donor || '', start: r.start_date || '', end: r.end_date || '', accountantEmail: r.accountantEmail || '' } };
    }
    // الحقول الفارغة تُعبّأ مما يعرفه نظام الشؤون الإدارية (وتُحفظ مع أول حفظ)، وتُعلَّم «تلقائي» ليراجعها المحاسب
    const auto = [];
    if (r.status !== 'approved' && r.status !== 'submitted') {
      const known = { ...(await knownMeta(db, r)), ...(r.accountantEmail ? { accountantEmail: r.accountantEmail } : {}), ...(r.donor ? { donor: r.donor } : {}), nameAr: r.name_ar || r.name };
      draft.meta = draft.meta || {};
      for (const [k, v] of Object.entries(known)) if (v && (draft.meta[k] == null || draft.meta[k] === '')) { draft.meta[k] = v; auto.push(k); }
      // بنود منقولة كُتب اسمها الإنجليزي في خانة الاسم العربي: يُنقل إلى خانته الصحيحة
      for (const l of draft.lines || []) {
        if (isLatin(l.name) && (!l.nameEn || l.nameEn === l.name)) { l.nameEn = l.name; l.name = ''; if (!auto.includes('lines')) auto.push('lines'); }
      }
    }
    return json({
      ok: true,
      project: { id: r.id, name: r.name_ar || r.name, code: r.name, accountantId: r.accountant_id, accountant: r.accountant },
      kinds: await loadKinds(db), budget: draft, auto, approved: r.approved ? parse(r.approved) : null,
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
    // أنواع صرف جديدة كتبها المحاسب تُضاف إلى القائمة المشتركة
    const kinds = await loadKinds(db);
    const fresh = [...new Set(v.budget.lines.map((l) => l.kind).filter((k) => k && !kinds.includes(k)))];
    // أي تعديل يعيد الموازنة مسودة؛ النسخة المعتمدة السابقة تبقى لطلبات الشراء حتى يُعتمد الجديد
    await db.batch([
      r.status
        ? db.prepare("UPDATE project_budgets SET draft = ?, status = 'draft', version = version + 1, updated_at = datetime('now'), updated_by = ? WHERE project_id = ?").bind(data, user.email, id)
        : db.prepare('INSERT INTO project_budgets (project_id, draft, updated_by) VALUES (?, ?, ?)').bind(id, data, user.email),
      auditStmt(db, user, 'budget.save', 'project', id, { lines: v.budget.lines.length, ...(body.source ? { source: clip(String(body.source), 40) } : {}) }),
      ...(fresh.length ? [saveKinds(db, [...kinds, ...fresh])] : []),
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

  // المصروف لكل بند (لمن يرى المبالغ)
  add('GET', '/api/budgets/:id/spend', async ({ db, user, params }) => {
    const a = await access(db, user);
    const r = await load(db, Number(params.id));
    if (!r) return notFound('المشروع');
    if (!rights(a, r).see) return forbidden();
    const b = r.approved ? parse(r.approved) : parse(r.draft);
    return json({ ok: true, ...(await spendOf(db, r.id, b)) });
  });

  // رصيد بند الصرف لطلب شراء: للمحاسب والمالية والتنفيذية (ومن يرى المبالغ) عند القرار
  add('GET', '/api/po/:id/budget-check', async ({ db, user, params }) => {
    const po = await db.prepare('SELECT id, status, total, currency, project, data, chain FROM purchase_orders WHERE id = ?').bind(Number(params.id) || 0).first();
    if (!po) return notFound('الطلب');
    let d = {}; try { d = JSON.parse(po.data || '{}'); } catch { /* */ }
    const p = await findProject(db, String(d.meta?.project || po.project || ''));
    const a = await access(db, user);
    const r = p ? await load(db, p.id) : null;
    const inChain = chainOf(po).some((st) => ['accountant', 'finance', 'ed'].includes(st.key) && actsFor(user, st));
    if (!(a.viewer || inChain || (r && rights(a, r).see))) return forbidden();
    if (!p) return json({ ok: true, state: 'noproject', message: 'مشروع الطلب غير موجود في سجل المشاريع' });
    if (!r?.approved) return json({ ok: true, state: 'nobudget', message: 'لا توجد موازنة معتمدة لهذا المشروع بعد' });
    const b = parse(r.approved);
    const line = matchLine(b.lines, d.meta?.budget);
    if (!line) return json({ ok: true, state: 'noline', message: `بند الصرف «${d.meta?.budget || '—'}» غير موجود في الموازنة المعتمدة` });
    const amount = lineTotal(line);
    const sp = (await spendOf(db, p.id, b, po.id)).lines[line.code] || { approved: 0, pending: 0, count: 0 };
    const thisPo = inBudgetCurrency(Number(po.total) || 0, po.currency, b.meta);
    const remaining = Math.round((amount - sp.approved - sp.pending) * 100) / 100;
    const after = thisPo == null ? null : Math.round((remaining - thisPo) * 100) / 100;
    return json({
      ok: true, state: 'ok', currency: b.meta.currency || 'ILS',
      line: { code: line.code, name: line.name || line.nameEn, closed: !!line.closed }, amount, approved: sp.approved, pending: sp.pending, count: sp.count,
      thisPo, remaining, after, level: after == null ? 'unknown' : levelOf(amount, after),
      ...(thisPo == null ? { message: `الطلب بعملة ${po.currency} والموازنة بعملة ${b.meta.currency}، ولا يوجد سعر صرف معتمد للتحويل` } : {}),
    });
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
