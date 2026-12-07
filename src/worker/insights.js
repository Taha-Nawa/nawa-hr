/**
 * لوحات المراجعة للموارد البشرية والإدارة:
 *  - GET /api/insights/funders?month=YYYY-MM : تسوية الممولين — ساعات كل ممول/مشروع في الشهر من التايم شيت نفسه، وعدد موظفيه، وموظفون بتوزيع ناقص.
 *  - GET /api/insights/integrity : سلامة البيانات — نواقص تعطّل التقارير (أسماء إنجليزية، مدير، توزيع المشاريع، بطاقة، بوابة، أيام بلا انصراف).
 * قراءة فقط.
 */
import { loadMaternityMap, applyMatHours } from './maternity.js';
import { loadAnnualPermits, applyAnnualPermits } from './timesheet-permits.js';
import { json, localDate, addDays, nowOf } from './util.js';
import { can, employeeScope, ACTIONS } from './authz.js';
import { tzOf } from './close.js';
import { loadWorkSettings } from './settings.js';
import { toMin } from '../engine/attendance.js';
import { judgeDay } from '../engine/geo.js';
import { matchExits } from '../engine/exit-link.js';
import { workedHoursOf, buildTimesheet, daysInMonth, mergeTimesheetConfig } from '../engine/timesheet.js';

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const EPS = 0.001;
const LATE_N = 3; // مرات التأخر في 30 يوماً التي تستدعي تنبيهاً
const ABSENT_N = 2; // مرات الغياب بلا إجازة في 30 يوماً
const pad2 = (n) => String(n).padStart(2, '0');
const prevMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
};

// المدير المباشر بالإنجليزية مكتوب يدوياً ولا يذكر اسم المدير الفعلي: يتقدّم على المدير الحقيقي في التايم شيت فيُطبع اسم قديم
const STALE_MGR_SQL = `SELECT e.id, e.code, e.name, e.manager_label_en AS label, m.name AS mgr, COALESCE(m.name_en, '') AS mgrEn
  FROM employees e JOIN employees m ON m.id = e.manager_id
  WHERE e.status = 'active' AND COALESCE(TRIM(e.manager_label_en), '') <> ''
    AND (COALESCE(TRIM(m.name_en), '') = '' OR INSTR(LOWER(e.manager_label_en), LOWER(TRIM(m.name_en))) = 0)
  ORDER BY e.code`;

export function registerInsightRoutes(add, { bad, forbidden, readJson, auditStmt }) {
  add('GET', '/api/insights/funders', async ({ db, user, url }) => {
    if (!can(user, 'insights.read')) return forbidden();
    const m = MONTH_RE.exec(url.searchParams.get('month') || '');
    if (!m) return bad('الشهر غير صالح (الصيغة YYYY-MM)');
    const settings = await loadWorkSettings(db);
    if (!settings) return bad('إعدادات الدوام غير مكتملة', 409);
    const year = Number(m[1]);
    const month = Number(m[2]);
    const first = `${m[1]}-${m[2]}-01`;
    const last = `${m[1]}-${m[2]}-${String(daysInMonth(year, month)).padStart(2, '0')}`;
    const dayHours = (toMin(settings.end) - toMin(settings.start)) / 60;

    const [emps, allocs, days, cfgRow] = await db.batch([
      db.prepare(`SELECT id, code, name FROM employees WHERE (start_date IS NULL OR start_date <= ?2) AND (end_date IS NULL OR end_date >= ?1) AND (status = 'active' OR end_date >= ?1) ORDER BY code`).bind(first, last),
      db.prepare('SELECT employee_id AS e, funder, share, from_date AS "from", to_date AS "to" FROM employee_projects WHERE from_date <= ?2 AND to_date >= ?1 ORDER BY employee_id, id').bind(first, last),
      db.prepare(
        `SELECT r.employee_id AS e, r.date, r.day_type AS dayType, r.approved_hours AS approvedHours, r.net_hours AS netHours, r.required_hours AS requiredHours, o.leave_type AS leaveType, x.employee_id IS NOT NULL AS exceptional
         FROM daily_results r
         LEFT JOIN day_overrides o ON o.employee_id = r.employee_id AND o.date = r.date
         LEFT JOIN work_exceptions x ON x.employee_id = r.employee_id AND x.date = r.date AND x.counted = 1
         WHERE r.date BETWEEN ?1 AND ?2`,
      ).bind(first, last),
      db.prepare("SELECT value FROM settings WHERE key = 'timesheet'"),
    ]);
    let config = null;
    try {
      config = mergeTimesheetConfig(cfgRow.results[0] ? JSON.parse(cfgRow.results[0].value) : null);
    } catch {
      config = null;
    }
    const allocBy = new Map();
    for (const a of allocs.results) allocBy.set(a.e, [...(allocBy.get(a.e) || []), a]);
    const daysBy = new Map();
    for (const d of days.results) {
      if (!daysBy.has(d.e)) daysBy.set(d.e, {});
      daysBy.get(d.e)[d.date] = { dayType: d.dayType, approvedHours: d.approvedHours, workedHours: workedHoursOf({ ...d, leaveType: d.leaveType || '' }), leaveType: d.leaveType || '', exceptional: !!d.exceptional };
    }

    applyMatHours(daysBy, await loadMaternityMap(db, emps.results.map((e) => e.id)));
    applyAnnualPermits(daysBy, await loadAnnualPermits(db, null, first, last));

    const byFunder = new Map();
    const problems = [];
    let total = 0;
    for (const e of emps.results) {
      const al = allocBy.get(e.id) || [];
      const ts = buildTimesheet({ year, month, days: daysBy.get(e.id) || {}, allocations: al, dayHours, config, toleranceMinutes: settings.toleranceMinutes });
      const worked = ts.funders.reduce((s, f) => s + f.total, 0);
      if (al.length === 0) {
        if ((daysBy.get(e.id) && Object.values(daysBy.get(e.id)).some((d) => d.workedHours > 0)) || false) problems.push({ id: e.id, code: e.code, name: e.name, issue: 'عمل في الشهر بلا توزيع على مشروع', hours: Math.round(worked * 100) / 100 });
        continue;
      }
      // توزيع لا يبلغ 100% في أي يوم من الشهر؟ (نفحص مجموع النسب النشطة يوماً بيوم)
      let bad100 = false;
      for (const d of ts.dates) {
        const s = al.filter((a) => a.from <= d && d <= a.to).reduce((x, a) => x + a.share, 0);
        if (s > EPS && Math.abs(s - 1) > EPS) { bad100 = true; break; }
      }
      if (bad100) problems.push({ id: e.id, code: e.code, name: e.name, issue: 'مجموع نسب التوزيع لا يساوي 100% في بعض الأيام', hours: Math.round(worked * 100) / 100 });
      for (const f of ts.funders) {
        const cur = byFunder.get(f.funder) || { funder: f.funder, hours: 0, employees: 0 };
        cur.hours += f.total;
        if (f.total > 0) cur.employees += 1;
        byFunder.set(f.funder, cur);
        total += f.total;
      }
    }
    const funders = [...byFunder.values()]
      .map((f) => ({ ...f, hours: Math.round(f.hours * 100) / 100, percent: total ? f.hours / total : 0 }))
      .sort((a, b) => b.hours - a.hours);
    return json({ ok: true, month: `${m[1]}-${m[2]}`, totalHours: Math.round(total * 100) / 100, funders, problems });
  });

  // تصحيح دفعة واحدة: مسح النص الإنجليزي القديم لمن لا يطابق مديره الفعلي، فيُؤخذ تلقائياً من المدير (اسمه ومسمّاه بالإنجليزية)
  add('POST', '/api/insights/fix-mgrlabel', async ({ request, db, user }) => {
    if (!can(user, 'employee.update')) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const want = Array.isArray(body?.ids) ? new Set(body.ids.filter(Number.isInteger)) : null;
    const rows = (await db.prepare(STALE_MGR_SQL).all()).results.filter((r) => !want || want.has(r.id));
    if (!rows.length) return json({ ok: true, fixed: 0 });
    await db.batch([
      ...rows.map((r) => db.prepare('UPDATE employees SET manager_label_en = NULL WHERE id = ?').bind(r.id)),
      auditStmt(db, user, 'employee.mgrlabel.clear', 'employee', null, { ids: rows.map((r) => r.id), labels: rows.map((r) => r.label) }),
    ]);
    return json({ ok: true, fixed: rows.length });
  });

  add('GET', '/api/insights/integrity', async ({ env, db, user }) => {
    if (!can(user, 'insights.read')) return forbidden();
    const today = localDate(tzOf(env), nowOf(env));
    const since = addDays(today, -31);
    const q = async (sql, ...p) => (await db.prepare(sql).bind(...p).all()).results;
    const act = "e.status = 'active'";
    const [noEn, noMgr, noEmail, noBadge, allocs, devices, unclosed, staleMgr] = await Promise.all([
      q(`SELECT e.id, e.code, e.name, CASE WHEN COALESCE(e.name_en,'') = '' THEN 'الاسم بالإنجليزية' ELSE 'المسمى بالإنجليزية' END AS detail FROM employees e WHERE ${act} AND (COALESCE(e.name_en,'') = '' OR COALESCE(e.job_title_en,'') = '') ORDER BY e.code`),
      q(`SELECT e.id, e.code, e.name, '' AS detail FROM employees e WHERE ${act} AND e.manager_id IS NULL ORDER BY e.code`),
      q(`SELECT e.id, e.code, e.name, '' AS detail FROM employees e WHERE ${act} AND COALESCE(e.email,'') = '' ORDER BY e.code`),
      q(`SELECT e.id, e.code, e.name, '' AS detail FROM employees e WHERE ${act} AND NOT EXISTS (SELECT 1 FROM badges b WHERE b.employee_id = e.id AND b.status = 'active') ORDER BY e.code`),
      q(`SELECT e.id, e.code, e.name, COALESCE(ROUND(SUM(p.share) * 100), 0) AS pct FROM employees e
         LEFT JOIN employee_projects p ON p.employee_id = e.id AND p.from_date <= ?1 AND p.to_date >= ?1
         WHERE ${act} GROUP BY e.id HAVING ABS(COALESCE(SUM(p.share), 0) - 1) > ${EPS} ORDER BY e.code`, today),
      q(`SELECT c.id, c.name, MAX(d.last_seen) AS lastSeen FROM centers c
         JOIN employees e ON e.center_id = c.id AND e.status = 'active'
         LEFT JOIN devices d ON d.center_id = c.id AND d.active = 1
         GROUP BY c.id
         HAVING (lastSeen IS NULL OR lastSeen < datetime('now', '-2 day'))
            AND NOT EXISTS (SELECT 1 FROM movements m JOIN employees x ON x.id = m.employee_id WHERE x.center_id = c.id AND m.date >= ?1)
         ORDER BY c.name`, addDays(today, -2)),
      q(`SELECT e.id, e.code, e.name, COUNT(*) AS n FROM daily_results r JOIN employees e ON e.id = r.employee_id
         WHERE r.alert = 'انصراف غير مسجّل' AND r.date >= ?1 AND r.date < ?2 AND e.status = 'active'
         GROUP BY e.id HAVING n >= 3 ORDER BY n DESC`, since, today),
      q(STALE_MGR_SQL),
    ]);
    const emp = (rows, f = (r) => r.detail) => rows.map((r) => ({ id: r.id, name: `${r.code} — ${r.name}`, detail: f(r) }));
    // مغادرات لا تطابق البوابة: إذن أطول مما اعتُمد، أو مسح «خروج» بلا إذن معتمد خلال 10 دقائق من وقته (يقرّر المعتمِد)
    let exitItems = [];
    try {
      const settings = await loadWorkSettings(db);
      const [over, rq, mvs] = await Promise.all([
        q(`SELECT r.id AS rid, e.id, e.code, e.name, r.from_date AS d, r.act_out AS ao, r.act_ret AS ar, r.from_time AS ft, r.to_time AS tt FROM requests r JOIN employees e ON e.id = r.employee_id
           WHERE r.kind = 'exit' AND r.status = 'approved' AND r.act_state = 'over' AND r.from_date >= ?1 AND ${act} ORDER BY r.from_date DESC LIMIT 100`, since),
        q(`SELECT r.employee_id AS e, r.from_date AS d, r.id, r.from_time AS ft, r.to_time AS tt, r.original, r.act_state AS st, r.act_out AS ao, r.act_ret AS ar FROM requests r
           WHERE r.kind = 'exit' AND r.status = 'approved' AND r.from_date >= ?1`, since),
        q(`SELECT m.employee_id AS e, m.date AS d, m.type, m.time FROM movements m JOIN employees e ON e.id = m.employee_id
           WHERE m.type IN ('خروج', 'عودة') AND m.date >= ?1 AND ${act} ORDER BY m.date, m.time`, since),
      ]);
      const dmy = (d) => d.split('-').reverse().join('/');
      for (const o of over) exitItems.push({ id: o.id, name: `${o.code} — ${o.name}`, detail: `${dmy(o.d)}: إذن #${o.rid} اعتُمد ${o.ft}–${o.tt}، والفعلي خرج ${o.ao}${o.ar ? ` وعاد ${o.ar}` : ' ولم يعد'}` });
      const byDay = new Map();
      const slot = (e, d) => { const k = `${e}|${d}`; if (!byDay.has(k)) byDay.set(k, { e, d, reqs: [], outs: [], rets: [], dropO: new Set(), dropR: new Set() }); return byDay.get(k); };
      for (const r of rq) {
        const g = slot(r.e, r.d);
        if (r.st === 'manual') { if (r.ao) g.dropO.add(r.ao); if (r.ar) g.dropR.add(r.ar); continue; }
        let o = null; try { o = r.original ? JSON.parse(r.original) : null; } catch { o = null; }
        g.reqs.push({ id: r.id, from: o?.fromTime || r.ft, to: o?.toTime || r.tt });
      }
      for (const m of mvs) slot(m.e, m.d)[m.type === 'خروج' ? 'outs' : 'rets'].push(m.time);
      const names = new Map((await q(`SELECT e.id, e.code, e.name FROM employees e WHERE ${act}`)).map((x) => [x.id, x]));
      for (const g of byDay.values()) {
        if (!g.outs.length) continue;
        const { unmatched } = matchExits(g.reqs, g.outs.filter((t) => !g.dropO.has(t)), g.rets.filter((t) => !g.dropR.has(t)), { ended: g.d < today, end: settings?.end || '15:00' });
        const n = names.get(g.e);
        if (n) for (const t of unmatched) exitItems.push({ id: n.id, name: `${n.code} — ${n.name}`, detail: `${dmy(g.d)}: خروج ${t} بلا إذن مغادرة معتمد يطابقه` });
      }
      exitItems = exitItems.slice(0, 200);
    } catch (e) {
      if (!/no such column|no such table/.test(String(e?.message || e))) throw e; // الترحيل 0032 لم يُطبَّق بعد
    }
    const checks = [
      { key: 'allocation', title: 'توزيع المشاريع اليوم لا يساوي 100%', why: 'يفسد صفوف الممولين في التايم شيت', level: 'high', items: emp(allocs, (r) => `${r.pct}%`) },
      { key: 'mgrlabel', title: 'المدير المباشر بالإنجليزية لا يطابق المدير الفعلي', why: 'النص المكتوب يدوياً يتقدّم على المدير الحقيقي في التايم شيت، فيُطبع اسم مشرف قديم', level: 'high', fix: can(user, 'employee.update') ? 'mgrlabel' : null,
        items: staleMgr.map((r) => ({ id: r.id, name: `${r.code} — ${r.name}`, detail: `مكتوب: «${r.label}» · المدير الفعلي: ${r.mgr}${r.mgrEn ? '' : ' (بلا اسم إنجليزي في ملفه)'}` })) },
      { key: 'english', title: 'اسم أو مسمى بالإنجليزية ناقص', why: 'يظهر فارغاً في التايم شيت المرسل للممولين', level: 'high', items: emp(noEn) },
      { key: 'unclosed', title: 'أيام متراكمة بلا تسجيل انصراف (3 فأكثر في 31 يوماً)', why: 'تعني نسيان المسح أو بطاقة تالفة', level: 'mid', items: emp(unclosed, (r) => `${r.n} أيام`) },
      { key: 'manager', title: 'بلا مدير مباشر', why: 'لا يصل طلباته أحد للاعتماد', level: 'mid', items: emp(noMgr) },
      { key: 'exitlink', title: 'مغادرة لا تطابق إذنها على البوابة', why: 'يُطبع الإذن مع التايم شيت فيجب أن يطابق الحركة الفعلية؛ قرار الاعتماد للمعتمِد', level: 'mid', items: exitItems },
      { key: 'badge', title: 'بلا بطاقة سارية', why: 'لا يستطيع تسجيل الحضور على البوابة', level: 'mid', items: emp(noBadge) },
      { key: 'gate', title: 'مركز بلا بوابة متصلة منذ يومين', why: 'لا حركات تصل من هذا المركز (لا يُعدّ هنا مركزٌ يمسح موظفوه على بوابة مركز آخر في المبنى نفسه)', level: 'high', items: devices.map((d) => ({ id: d.id, name: d.name, detail: d.lastSeen ? `آخر اتصال ${d.lastSeen}` : 'لا بوابة مرتبطة' })) },
      { key: 'email', title: 'بلا بريد دخول', why: 'لا يستطيع دخول النظام بنفسه', level: 'low', items: emp(noEmail) },
    ];
    return json({ ok: true, checks, total: checks.reduce((s, c) => s + c.items.length, 0) });
  });

  // اتجاهات الشهر لكل مركز مقابل الشهر السابق: نسبة الحضور، التأخر، الغياب، الإضافي
  add('GET', '/api/insights/trends', async ({ db, user, url }) => {
    if (!['manager', 'hr', 'director', 'admin'].includes(user.role)) return forbidden();
    const m = MONTH_RE.exec(url.searchParams.get('month') || '');
    if (!m) return bad('الشهر غير صالح (الصيغة YYYY-MM)');
    const cur = `${m[1]}-${m[2]}`;
    const prev = prevMonth(cur);
    const sc = employeeScope(user, 'e');
    const stats = async (ym) =>
      (
        await db
          .prepare(
            `SELECT COALESCE(c.name, 'بلا مركز') AS center,
                    SUM(CASE WHEN r.day_type = 'عمل' AND r.status IN ('حاضر', 'متأخر') THEN 1 ELSE 0 END) AS present,
                    SUM(CASE WHEN r.day_type = 'عمل' AND r.status = 'غياب' THEN 1 ELSE 0 END) AS absent,
                    SUM(CASE WHEN r.status = 'متأخر' THEN 1 ELSE 0 END) AS late,
                    ROUND(SUM(r.overtime_hours), 1) AS overtime
             FROM daily_results r JOIN employees e ON e.id = r.employee_id LEFT JOIN centers c ON c.id = e.center_id
             WHERE r.date LIKE ? AND ${sc.sql} GROUP BY c.id ORDER BY c.name`,
          )
          .bind(`${ym}-%`, ...sc.params)
          .all()
      ).results;
    const [a, b] = await Promise.all([stats(cur), stats(prev)]);
    const rate = (r) => {
      const base = r.present + r.absent; // الإجازات المعتمدة لا تُحسب غياباً ولا حضوراً
      return base ? r.present / base : null;
    };
    const prevBy = new Map(b.map((r) => [r.center, r]));
    const rows = a.map((r) => {
      const p = prevBy.get(r.center);
      return { center: r.center, rate: rate(r), prevRate: p ? rate(p) : null, late: r.late, prevLate: p?.late ?? null, absent: r.absent, prevAbsent: p?.absent ?? null, overtime: r.overtime || 0, prevOvertime: p?.overtime ?? null };
    });
    return json({ ok: true, month: cur, prev, rows });
  });

  // أنماط تستدعي انتباهاً مبكراً: تأخر متكرر أو غياب متكرر في آخر 30 يوماً (نطاق المدير: فريقه)
  add('GET', '/api/insights/patterns', async ({ env, db, user }) => {
    if (!['manager', 'hr', 'director', 'admin'].includes(user.role)) return forbidden();
    const today = localDate(tzOf(env), nowOf(env));
    const since = addDays(today, -30);
    const sc = employeeScope(user, 'e');
    const rows = (
      await db
        .prepare(
          `SELECT e.id, e.code, e.name, SUM(CASE WHEN r.status = 'متأخر' THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN r.day_type = 'عمل' AND r.status = 'غياب' THEN 1 ELSE 0 END) AS absent
           FROM daily_results r JOIN employees e ON e.id = r.employee_id AND e.status = 'active'
           WHERE r.date > ? AND r.date < ? AND ${sc.sql}
           GROUP BY e.id HAVING late >= ${LATE_N} OR absent >= ${ABSENT_N} ORDER BY absent DESC, late DESC LIMIT 100`,
        )
        .bind(since, today, ...sc.params)
        .all()
    ).results;
    return json({ ok: true, since, thresholds: { late: LATE_N, absent: ABSENT_N }, employees: rows.map((r) => ({ ...r, lateFlag: r.late >= LATE_N, absentFlag: r.absent >= ABSENT_N })) });
  });

  // مصفوفة الصلاحيات الفعلية (من authz.ACTIONS نفسها فلا تنحرف عن الواقع) — قراءة لمن يقرأ سجل التدقيق
  add('GET', '/api/permissions', async ({ user }) => {
    if (!can(user, 'audit.read')) return forbidden();
    return json({ ok: true, actions: ACTIONS });
  });

  // مراجعة المواقع: أيام خرجت فيها حركات الموظف عن نطاق مركزه، أو تباعدت حركاته بعضها عن بعض (نطاق المدير: فريقه)
  add('GET', '/api/insights/locations', async ({ env, db, user, url }) => {
    if (!['manager', 'hr', 'director', 'admin'].includes(user.role)) return forbidden();
    const n = Math.min(31, Math.max(1, Number(url.searchParams.get('days')) || 14));
    const since = addDays(localDate(tzOf(env), nowOf(env)), -n);
    const sc = employeeScope(user, 'e');
    const SRC = [
      { kind: 'employee', sql: `SELECT m.employee_id AS id, e.code, e.name, m.date, m.type, m.time, m.lat, m.lng, m.acc, m.offline, c.name AS center, c.lat AS cLat, c.lng AS cLng, c.radius_m AS radius
         FROM movements m JOIN employees e ON e.id = m.employee_id LEFT JOIN centers c ON c.id = e.center_id
         WHERE m.date >= ? AND ${sc.sql} AND EXISTS (SELECT 1 FROM movements x WHERE x.employee_id = m.employee_id AND x.date = m.date AND x.lat IS NOT NULL)
         ORDER BY m.employee_id, m.date, m.time LIMIT 5000`, params: [since, ...sc.params] },
    ];
    // مزوّدو الخدمة والمتطوعون: للموارد البشرية والمدير العام والمسؤول (لا نطاق مدير لهم)
    if (['hr', 'director', 'admin'].includes(user.role)) {
      SRC.push(
        { kind: 'provider', sql: `SELECT m.provider_id AS id, p.code, p.name, m.date, m.type, m.time, m.lat, m.lng, m.acc, m.offline, c.name AS center, c.lat AS cLat, c.lng AS cLng, c.radius_m AS radius
           FROM provider_movements m JOIN providers p ON p.id = m.provider_id LEFT JOIN centers c ON c.id = p.center_id
           WHERE m.date >= ? AND EXISTS (SELECT 1 FROM provider_movements x WHERE x.provider_id = m.provider_id AND x.date = m.date AND x.lat IS NOT NULL)
           ORDER BY m.provider_id, m.date, m.time LIMIT 3000`, params: [since] },
        { kind: 'volunteer', sql: `SELECT m.volunteer_id AS id, 'VL-' || substr('000' || m.volunteer_id, -3) AS code, v.name, m.date, m.type, m.time, m.lat, m.lng, m.acc, m.offline, c.name AS center, c.lat AS cLat, c.lng AS cLng, c.radius_m AS radius
           FROM volunteer_movements m JOIN volunteers v ON v.id = m.volunteer_id LEFT JOIN centers c ON c.id = v.center_id
           WHERE m.date >= ? AND EXISTS (SELECT 1 FROM volunteer_movements x WHERE x.volunteer_id = m.volunteer_id AND x.date = m.date AND x.lat IS NOT NULL)
           ORDER BY m.volunteer_id, m.date, m.time LIMIT 3000`, params: [since] },
      );
    }
    const days = [];
    for (const src of SRC) {
      const rows = (await db.prepare(src.sql).bind(...src.params).all()).results;
      const groups = new Map();
      for (const r of rows) {
        const k = `${r.id}|${r.date}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      for (const list of groups.values()) {
        const f = list[0];
        const center = f.cLat !== null && f.cLng !== null ? { lat: f.cLat, lng: f.cLng, radius: f.radius || 150 } : null;
        const j = judgeDay(list, center);
        if (!(j.outside || j.spread || j.partial)) continue;
        days.push({
          kind: src.kind, id: f.id, code: f.code, name: f.name, date: f.date, center: f.center || '—', radius: center?.radius ?? 150, noCenterLocation: !center,
          flags: { outside: j.outside, spread: j.spread, partial: j.partial }, maxFromCenter: j.maxFromCenter, maxSpread: j.maxSpread,
          moves: list.map((m) => ({ type: m.type, time: m.time, located: m.lat !== null, offline: !!m.offline, lat: m.lat, lng: m.lng })),
        });
      }
    }
    days.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, 'ar'));
    return json({ ok: true, since, days: days.slice(0, 200), total: days.length });
  });
}
