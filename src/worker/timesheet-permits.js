/**
 * أذونات المغادرة/التأخير المعتمدة بغرض «اعتيادي (سنوي)» تُقيَّد في التايم شيت إجازةً سنوية بساعاتها في يومها
 * (قرار 1 ديسمبر 2026)، سواء سُجّل الخروج على البوابة أم لا: الإذن الموثَّق هو المرجع.
 */
export async function loadAnnualPermits(db, ids, first, last) {
  const rows = (await db.prepare(
    `SELECT employee_id AS e, from_date AS d, SUM(minutes) AS m FROM requests
     WHERE status = 'approved' AND kind IN ('exit', 'late') AND purpose = 'annual' AND from_date BETWEEN ?1 AND ?2
       ${ids ? 'AND employee_id IN (SELECT value FROM json_each(?3))' : ''}
     GROUP BY employee_id, from_date`,
  ).bind(first, last, ...(ids ? [JSON.stringify(ids)] : [])).all()).results;
  return rows;
}

export function applyAnnualPermits(daysBy, rows) {
  for (const r of rows) {
    const day = daysBy.get(r.e)?.[r.d];
    if (day && r.m > 0) day.permitAnnualHours = r.m / 60;
  }
}
