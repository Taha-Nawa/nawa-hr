/**
 * سجل المشاريع الموحّد (قرار 6 ديسمبر 2026): مصدر واحد لاسم المشروع بدل كتابته يدوياً في كل جدول.
 *  - يضيف المشاريع ويعدّلها ويدمجها الموارد البشرية والمسؤول (project.manage)، ويطّلع عليها المدير العام.
 *  - الاسم المعتمد يُنسخ نصاً إلى الجداول القديمة (توزيع الموظفين، العقود، مزوّدو الخدمة، المتطوعون، بطاقة الموظف)
 *    عند إعادة التسمية أو الدمج، فتبقى التقارير والتايم شيت تقرأ كما كانت.
 *  - النظام يقترح الأسماء المتشابهة فقط؛ الدمج قرار بشري ويُسجَّل في سجل التدقيق.
 */
import { json, clip, isDate } from './util.js';

/** الجداول النصية التي تحمل اسم المشروع (اسم الجدول ← العمود). ثابتة لا تأتي من المستخدم. */
const TEXT_SOURCES = [
  ['contracts', 'project'],
  ['providers', 'project'],
  ['volunteers', 'project'],
  ['employees', 'project'],
];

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

/** مجموعات الاقتراح: كل مجموعة مشروعان أو أكثر متشابهة (اتحاد-بحث على الأزواج). */
export function similarGroups(list) {
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (similar(list[i].name, list[j].name) || (list[i].name_ar && list[j].name_ar && similar(list[i].name_ar, list[j].name_ar))) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  list.forEach((p, i) => {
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

const LIST_SQL = `SELECT p.id, p.name, p.name_ar, p.donor, p.start_date, p.end_date, p.status, p.notes, p.updated_at,
  (SELECT COUNT(DISTINCT ep.employee_id) FROM employee_projects ep WHERE ep.project_id = p.id) AS employees,
  (SELECT COUNT(DISTINCT ep.employee_id) FROM employee_projects ep WHERE ep.project_id = p.id AND ep.to_date >= ?1 AND ep.from_date <= ?1) AS current,
  (SELECT COUNT(*) FROM contracts x WHERE trim(x.project) = p.name) AS contracts,
  (SELECT COUNT(*) FROM providers x WHERE trim(x.project) = p.name) AS providers,
  (SELECT COUNT(*) FROM volunteers x WHERE trim(x.project) = p.name) AS volunteers,
  (SELECT COUNT(*) FROM employees x WHERE trim(x.project) = p.name) AS cards
  FROM projects p ORDER BY p.status, p.name`;

/** جمل نسخ اسم جديد إلى كل الجداول القديمة: من اسم (أو مشروع) قديم إلى الاسم المعتمد. */
function renameStatements(db, fromId, fromName, toId, toName) {
  return [
    db.prepare('UPDATE employee_projects SET project_id = ?1, funder = ?2 WHERE project_id = ?3').bind(toId, toName, fromId),
    ...TEXT_SOURCES.map(([t, c]) => db.prepare(`UPDATE ${t} SET ${c} = ?1 WHERE trim(${c}) = ?2 COLLATE NOCASE`).bind(toName, fromName)),
  ];
}

/** يجد مشروعاً بالاسم (بلا حالة أحرف) أو بمفتاح المقارنة المطابق تماماً. */
export async function findProject(db, name) {
  const n = String(name ?? '').trim();
  if (!n) return null;
  const exact = await db.prepare('SELECT id, name, status FROM projects WHERE name = ?').bind(n).first();
  if (exact) return exact;
  const key = projectKey(n);
  if (!key) return null;
  const all = (await db.prepare('SELECT id, name, name_ar, status FROM projects').all()).results;
  return all.find((p) => projectKey(p.name) === key || (p.name_ar && projectKey(p.name_ar) === key)) || null;
}

export function registerProjectRoutes(add, { bad, forbidden, notFound, readJson, auditStmt, can, today }) {
  add('GET', '/api/projects', async ({ db, user, env }) => {
    if (!can(user, 'project.read')) return forbidden();
    const projects = (await db.prepare(LIST_SQL).bind(today(env)).all()).results;
    return json({ ok: true, canManage: can(user, 'project.manage'), projects, similar: similarGroups(projects) });
  });

  // قائمة مختصرة لاختيار المشروع في التوزيع
  add('GET', '/api/projects/options', async ({ db, user }) => {
    if (!can(user, 'project.read') && !can(user, 'employee.update')) return forbidden();
    const r = await db.prepare('SELECT id, name, name_ar, donor, status FROM projects ORDER BY name').all();
    return json({ ok: true, projects: r.results, canManage: can(user, 'project.manage') });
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
      ...(renamed ? renameStatements(db, id, cur.name, id, p.name) : []),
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
    await db.batch([
      ...rows.flatMap((r) => renameStatements(db, r.id, r.name, into, target.name)),
      db.prepare('DELETE FROM projects WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(from)),
      db.prepare("UPDATE projects SET name_ar = ?, donor = ?, start_date = ?, end_date = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(fill('name_ar'), fill('donor'), fill('start_date'), fill('end_date'), into),
      auditStmt(db, user, 'project.merge', 'project', into, { into: target.name, merged: rows.map((r) => r.name) }),
    ]);
    return json({ ok: true, merged: rows.length });
  });

  // الحذف لمشروع غير مستخدم في أي مكان فقط
  add('DELETE', '/api/projects/:id', async ({ db, user, params, env }) => {
    if (!can(user, 'project.manage')) return forbidden();
    const id = Number(params.id);
    const p = (await db.prepare(LIST_SQL).bind(today(env)).all()).results.find((x) => x.id === id);
    if (!p) return notFound('المشروع');
    if (p.employees + p.contracts + p.providers + p.volunteers + p.cards > 0) return bad('المشروع مستخدم؛ لا يُحذف. أغلقه أو ادمجه في مشروع آخر.');
    await db.batch([db.prepare('DELETE FROM projects WHERE id = ?').bind(id), auditStmt(db, user, 'project.delete', 'project', id, { name: p.name })]);
    return json({ ok: true });
  });
}
