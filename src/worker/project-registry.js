/**
 * سجل المشاريع الموحّد (قرار 6 ديسمبر 2026): مصدر واحد لاسم المشروع بدل كتابته يدوياً في كل جدول.
 *  - يضيف المشاريع ويعدّلها ويدمجها الموارد البشرية والمسؤول (project.manage)، ويطّلع عليها المدير العام.
 *  - توزيع الموظفين يُكتب بالاسم المعتمد ويُربط برقم المشروع (يُطبع في التايم شيت).
 *  - «المشروع الأساسي» في بطاقة الموظف وصف نصي لا يدخل السجل: التحميل على المشاريع (الراتب والتايم شيت) مصدره التوزيع بالنسب وحده.
 *  - العقود ومزوّدو الخدمة والمتطوعون لا يُعاد كتابة نصها أبداً (العقد الموقّع يطبع اسم المشروع كما كُتب):
 *    الاسم القديم يُحفظ «اسماً بديلاً» للمشروع عند الدمج أو إعادة التسمية، ويُعرف مشروعها منه.
 *  - النظام يقترح الأسماء المتشابهة فقط؛ الدمج قرار بشري ويُسجَّل في سجل التدقيق.
 */
import { json, clip, isDate } from './util.js';
import { canContracts } from './authz.js';

const hasArabic = (s) => /[\u0600-\u06FF]/.test(String(s || ''));

/** مفتاح المقارنة: بلا حالة أحرف ولا تشكيل ولا مسافات أو رموز، وتوحيد الألف والتاء المربوطة والياء، وحذف كلمة «مشروع/project». */
export function projectKey(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/(^|[^\p{L}\p{N}])(project|مشروع)(?=$|[^\p{L}\p{N}])/gu, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

/** هل الاسمان متشابهان بما يكفي لاقتراح دمجهما؟ */
export function similar(a, b) {
  const x = projectKey(a);
  const y = projectKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length >= 3 && l.includes(s)) return true;
  return s.length >= 5 && lev(x, y) <= (s.length >= 10 ? 2 : 1);
}

/**
 * مجموعات الاقتراح: كل مجموعة مشروعان أو أكثر متشابهة.
 * اسم يصف أكثر من مشروع (مثل «ضمن مشروعين: مشروع أ ومشروع ب») يشبه مشروعين مختلفين؛ لو تُرك لربطهما في مجموعة واحدة
 * فيُقترح دمج مشروعين مختلفين. لذلك يُستبعد كل اسم يشبه اسمين لا يشبه أحدهما الآخر.
 */
export function similarGroups(list) {
  const sim = (a, b) => similar(a.name, b.name) || (a.name_ar && b.name_ar && similar(a.name_ar, b.name_ar));
  const adj = list.map((a, i) => list.map((b, j) => i !== j && sim(a, b)));
  const keys = list.map((p) => projectKey(p.name));
  // يحتوي اسمين متشابهين معه لا يشبه أحدهما الآخر ⇒ يصف أكثر من مشروع
  const bridge = list.map((_, i) => {
    const inside = adj[i].map((x, j) => (x && keys[j].length >= 3 && keys[j].length < keys[i].length && keys[i].includes(keys[j]) ? j : -1)).filter((j) => j >= 0);
    return inside.some((a) => inside.some((b) => a < b && !adj[a][b]));
  });
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (adj[i][j] && !bridge[i] && !bridge[j]) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  list.forEach((p, i) => {
    if (bridge[i]) return;
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(p.id);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}

/** تنظيف بيانات مشروع من المتصفح. */
export function validateProject(b) {
  const name = clip(b?.name, 200);
  if (!name) return { error: 'اسم المشروع مطلوب' };
  const out = {
    name,
    name_ar: clip(b.name_ar, 200) || null,
    donor: clip(b.donor, 200) || null,
    start_date: b.start_date ? String(b.start_date) : null,
    end_date: b.end_date ? String(b.end_date) : null,
    status: b.status === 'closed' ? 'closed' : 'active',
    notes: clip(b.notes, 500) || null,
  };
  if (out.start_date && !isDate(out.start_date)) return { error: 'تاريخ البداية غير صالح' };
  if (out.end_date && !isDate(out.end_date)) return { error: 'تاريخ النهاية غير صالح' };
  if (out.start_date && out.end_date && out.end_date < out.start_date) return { error: 'تاريخ النهاية قبل البداية' };
  return { project: out };
}

// نص مشروع في جدول قديم يتبع المشروع إن طابق اسمه أو أحد أسمائه البديلة (بلا حالة أحرف)
const owns = (col) => `(trim(${col}) = p.name OR EXISTS (SELECT 1 FROM project_aliases a WHERE a.project_id = p.id AND a.alias = trim(${col})))`;
const LIST_SQL = `SELECT p.id, p.name, p.name_ar, p.donor, p.start_date, p.end_date, p.status, p.notes, p.updated_at,
  (SELECT json_group_array(a.alias) FROM project_aliases a WHERE a.project_id = p.id) AS aliases,
  (SELECT COUNT(DISTINCT ep.employee_id) FROM employee_projects ep WHERE ep.project_id = p.id) AS employees,
  (SELECT COUNT(DISTINCT ep.employee_id) FROM employee_projects ep JOIN employees e ON e.id = ep.employee_id AND e.status = 'active'
    WHERE ep.project_id = p.id AND ep.to_date >= ?1 AND ep.from_date <= ?1) AS current,
  (SELECT COALESCE(SUM(ep.share), 0) FROM employee_projects ep JOIN employees e ON e.id = ep.employee_id AND e.status = 'active'
    WHERE ep.project_id = p.id AND ep.to_date >= ?1 AND ep.from_date <= ?1) AS fte,
  (SELECT COUNT(*) FROM employee_projects ep JOIN employees e ON e.id = ep.employee_id AND e.status <> 'active'
    WHERE ep.project_id = p.id AND ep.to_date >= ?1) AS stale,
  (SELECT COUNT(*) FROM contracts x WHERE ${owns('x.project')} AND x.d_from <= ?1 AND x.d_to >= ?1) AS contractsLive,
  (SELECT COUNT(*) FROM providers x WHERE ${owns('x.project')} AND x.active = 1) AS providersLive,
  (SELECT COUNT(*) FROM contracts x WHERE ${owns('x.project')}) AS contracts,
  (SELECT COUNT(*) FROM providers x WHERE ${owns('x.project')}) AS providers,
  (SELECT COUNT(*) FROM volunteers x WHERE ${owns('x.project')}) AS volunteers
  FROM projects p ORDER BY p.status, p.name`;

async function listProjects(db, day) {
  return (await db.prepare(LIST_SQL).bind(day).all()).results.map((p) => ({ ...p, aliases: JSON.parse(p.aliases || '[]') }));
}

/** يجد مشروعاً بالاسم (بلا حالة أحرف) أو بمفتاح المقارنة المطابق تماماً. */
export async function findProject(db, name) {
  const n = String(name ?? '').trim();
  if (!n) return null;
  const exact = await db.prepare('SELECT id, name, status FROM projects WHERE name = ?').bind(n).first();
  if (exact) return exact;
  const alias = await db.prepare('SELECT p.id, p.name, p.status FROM project_aliases a JOIN projects p ON p.id = a.project_id WHERE a.alias = ?').bind(n).first();
  if (alias) return alias;
  const key = projectKey(n);
  if (!key) return null;
  const all = (await db.prepare('SELECT id, name, name_ar, status FROM projects').all()).results;
  // الأسماء في السجل بصيغة «الممول / عنوان المشروع»، والقوائم القديمة وطلبات الشراء تكتب العنوان وحده
  const title = (x) => { const i = String(x || '').lastIndexOf('/'); return i > 0 ? projectKey(x.slice(i + 1)) : ''; };
  return all.find((p) => projectKey(p.name) === key || (p.name_ar && projectKey(p.name_ar) === key))
    || all.find((p) => title(p.name) === key || (title(n) && title(n) === projectKey(p.name)))
    || null;
}

export function registerProjectRoutes(add, { bad, forbidden, notFound, readJson, auditStmt, can, today }) {
  add('GET', '/api/projects', async ({ db, user, env }) => {
    if (!can(user, 'project.read')) return forbidden();
    const projects = await listProjects(db, today(env));
    return json({ ok: true, canManage: can(user, 'project.manage'), canContracts: canContracts(user), projects, similar: similarGroups(projects) });
  });

  // قائمة مختصرة لاختيار المشروع في التوزيع
  add('GET', '/api/projects/options', async ({ db, user }) => {
    if (!can(user, 'project.read') && !can(user, 'employee.update')) return forbidden();
    const r = await db.prepare('SELECT id, name, name_ar, donor, status FROM projects ORDER BY name').all();
    return json({ ok: true, projects: r.results, canManage: can(user, 'project.manage') });
  });

  // تفاصيل مشروع: من عليه ومتى (مع ما قبله وبعده لكل موظف)، والعقود ومزوّدو الخدمة والمتطوعون المرتبطون به
  add('GET', '/api/projects/:id', async ({ db, user, params, env }) => {
    if (!can(user, 'project.read')) return forbidden();
    const id = Number(params.id);
    const p = (await listProjects(db, today(env))).find((x) => x.id === id);
    if (!p) return notFound('المشروع');
    const own = (col) => `(trim(${col}) = ?1 COLLATE NOCASE OR EXISTS (SELECT 1 FROM project_aliases a WHERE a.project_id = ?2 AND a.alias = trim(${col})))`;
    const allocations = (await db.prepare(`SELECT ep.employee_id AS employeeId, e.code, e.name, e.job_title AS jobTitle, e.status AS employeeStatus, e.photo_url AS photo,
        ep.share, ep.from_date AS "from", ep.to_date AS "to"
      FROM employee_projects ep JOIN employees e ON e.id = ep.employee_id WHERE ep.project_id = ? ORDER BY e.name, ep.from_date`).bind(id).all()).results;
    const ids = [...new Set(allocations.map((a) => a.employeeId))];
    const others = ids.length ? (await db.prepare(`SELECT ep.employee_id AS employeeId, ep.funder, ep.share, ep.from_date AS "from", ep.to_date AS "to",
        q.id AS projectId, q.name_ar AS nameAr, q.donor
      FROM employee_projects ep LEFT JOIN projects q ON q.id = ep.project_id
      WHERE ep.employee_id IN (SELECT value FROM json_each(?1)) AND (ep.project_id IS NULL OR ep.project_id <> ?2) ORDER BY ep.from_date`).bind(JSON.stringify(ids), id).all()).results : [];
    const providers = (await db.prepare(`SELECT x.id, x.code, x.name, x.service, x.contract_start AS "from", x.contract_end AS "to", x.active, c.name AS center
      FROM providers x LEFT JOIN centers c ON c.id = x.center_id WHERE ${own('x.project')} ORDER BY x.contract_end DESC, x.name`).bind(p.name, id).all()).results;
    const volunteers = (await db.prepare(`SELECT x.id, x.name, x.active, c.name AS center FROM volunteers x LEFT JOIN centers c ON c.id = x.center_id
      WHERE ${own('x.project')} ORDER BY x.name`).bind(p.name, id).all()).results;
    // العقود لمن له صلاحية العقود فقط، وبلا أي بيانات مالية أو شخصية
    const contracts = canContracts(user) ? (await db.prepare(`SELECT x.id, x.seq, x.name, x.service, x.d_from AS "from", x.d_to AS "to", x.status
      FROM contracts x WHERE ${own('x.project')} ORDER BY x.d_from DESC, x.seq DESC`).bind(p.name, id).all()).results : null;
    return json({ ok: true, today: today(env), project: p, allocations, others, providers, volunteers, contracts });
  });

  add('POST', '/api/projects', async ({ request, db, user }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const v = validateProject(body);
    if (v.error) return bad(v.error);
    const dup = await findProject(db, v.project.name);
    if (dup) return bad(`يوجد مشروع بنفس الاسم أو اسم مطابق له: «${dup.name}». اختره بدل إنشاء مشروع جديد.`);
    const p = v.project;
    const r = await db
      .prepare('INSERT INTO projects (name, name_ar, donor, start_date, end_date, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(p.name, p.name_ar, p.donor, p.start_date, p.end_date, p.status, p.notes)
      .run();
    const id = r.meta.last_row_id;
    await auditStmt(db, user, 'project.create', 'project', id, { name: p.name }).run();
    return json({ ok: true, project: { id, ...p } });
  });

  add('PUT', '/api/projects/:id', async ({ request, db, user, params }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const id = Number(params.id);
    const cur = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
    if (!cur) return notFound('المشروع');
    const { body, error } = await readJson(request);
    if (error) return error;
    const v = validateProject(body);
    if (v.error) return bad(v.error);
    const p = v.project;
    const renamed = p.name !== cur.name;
    if (renamed && p.name.toLowerCase() !== cur.name.toLowerCase()) {
      const dup = await findProject(db, p.name);
      if (dup && dup.id !== id) return bad(`الاسم «${dup.name}» موجود لمشروع آخر. استخدم «دمج» بدل إعادة التسمية.`);
    }
    await db.batch([
      db.prepare("UPDATE projects SET name = ?, name_ar = ?, donor = ?, start_date = ?, end_date = ?, status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(p.name, p.name_ar, p.donor, p.start_date, p.end_date, p.status, p.notes, id),
      ...(renamed ? [
        db.prepare('UPDATE employee_projects SET funder = ? WHERE project_id = ?').bind(p.name, id),
        db.prepare('DELETE FROM project_aliases WHERE alias = ?').bind(p.name),
        ...(p.name.toLowerCase() !== cur.name.toLowerCase() ? [db.prepare('INSERT OR IGNORE INTO project_aliases (alias, project_id) VALUES (?, ?)').bind(cur.name, id)] : []),
      ] : []),
      auditStmt(db, user, 'project.update', 'project', id, renamed ? { from: cur.name, to: p.name } : { name: p.name }),
    ]);
    return json({ ok: true, project: { id, ...p } });
  });

  // دمج: كل ما يشير إلى المشاريع المدمجة يصبح يشير إلى المشروع المعتمد، ثم تُحذف المدمجة.
  add('POST', '/api/projects/merge', async ({ request, db, user }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const into = Number(body.into);
    const from = [...new Set((Array.isArray(body.from) ? body.from : []).map(Number))].filter((x) => Number.isInteger(x) && x !== into);
    if (!Number.isInteger(into) || !from.length) return bad('اختر المشروع المعتمد ومشروعاً واحداً على الأقل لدمجه فيه');
    if (from.length > 50) return bad('الحد الأقصى 50 مشروعاً في الدمج الواحد');
    const target = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(into).first();
    if (!target) return notFound('المشروع المعتمد');
    const rows = (await db.prepare('SELECT * FROM projects WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(from)).all()).results;
    if (rows.length !== from.length) return notFound('أحد المشاريع المدمجة');
    const fill = (k) => target[k] || rows.find((r) => r[k])?.[k] || null;
    // الاسم العربي: إن لم يكن للمعتمد اسم عربي وكان أحد المدمجين اسمه عربياً يصبح هو الاسم العربي
    const nameAr = target.name_ar || (hasArabic(target.name) ? null : rows.find((r) => hasArabic(r.name))?.name) || fill('name_ar');
    const ids = JSON.stringify(from);
    await db.batch([
      db.prepare('UPDATE employee_projects SET project_id = ?1, funder = ?2 WHERE project_id IN (SELECT value FROM json_each(?3))').bind(into, target.name, ids),
      db.prepare('UPDATE project_aliases SET project_id = ? WHERE project_id IN (SELECT value FROM json_each(?))').bind(into, ids),
      ...rows.map((r) => db.prepare('INSERT OR IGNORE INTO project_aliases (alias, project_id) VALUES (?, ?)').bind(r.name, into)),
      db.prepare('DELETE FROM project_aliases WHERE alias = ?').bind(target.name),
      db.prepare('DELETE FROM projects WHERE id IN (SELECT value FROM json_each(?))').bind(ids),
      db.prepare("UPDATE projects SET name_ar = ?, donor = ?, start_date = ?, end_date = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(nameAr, fill('donor'), fill('start_date'), fill('end_date'), into),
      auditStmt(db, user, 'project.merge', 'project', into, { into: target.name, merged: rows.map((r) => r.name) }),
    ]);
    return json({ ok: true, merged: rows.length });
  });

  // الحذف لمشروع غير مستخدم في أي مكان فقط
  add('DELETE', '/api/projects/:id', async ({ db, user, params, env }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const id = Number(params.id);
    const p = (await listProjects(db, today(env))).find((x) => x.id === id);
    if (!p) return notFound('المشروع');
    if (p.employees + p.contracts + p.providers + p.volunteers > 0) return bad('المشروع مستخدم؛ لا يُحذف. أغلقه أو ادمجه في مشروع آخر.');
    await db.batch([db.prepare('DELETE FROM projects WHERE id = ?').bind(id), auditStmt(db, user, 'project.delete', 'project', id, { name: p.name })]);
    return json({ ok: true });
  });
}
