/**
 * تفضيلات بريد التنبيهات لكل مستخدم (يضبطها من «حسابي والأمان»):
 * - gates: تنبيه انقطاع البوابات — on (مرة لكل انقطاع) | off
 * - providers: عدم حضور المزوّدين — instant (عند حدوثه) | digest (ملخص واحد ظهراً) | off
 * الافتراضي: المسؤول يتلقى ملخصاً يومياً لعدم الحضور، والموارد البشرية والمشرفون فوراً.
 * تُحفظ في settings.mail_prefs بمفتاح البريد.
 */
import { json } from './util.js';

const KEY = 'mail_prefs';
export const DEFAULTS = (role) => ({ gates: 'on', providers: role === 'admin' ? 'digest' : 'instant' });
const clean = (p, role) => {
  const d = DEFAULTS(role);
  return {
    gates: ['on', 'off'].includes(p?.gates) ? p.gates : d.gates,
    providers: ['instant', 'digest', 'off'].includes(p?.providers) ? p.providers : d.providers,
  };
};

async function all(db) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(KEY).first();
  try { const v = JSON.parse(r?.value || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/** دالة تُرجع تفضيلات بريد معيّن (حسب دوره للافتراضي). */
export async function prefsLoader(db) {
  const map = await all(db);
  return (email, role) => clean(map[String(email || '').toLowerCase()], role);
}

export function registerMailPrefRoutes(add, { bad, readJson }) {
  add('GET', '/api/account/mail-prefs', async ({ db, user }) => {
    const get = await prefsLoader(db);
    // من يصله أيّ من التنبيهين أصلاً: المسؤول للبوابات، والموارد البشرية والمسؤول والمشرفون لعدم الحضور
    const supervisor = user.employeeId != null && !!(await db.prepare('SELECT 1 FROM providers WHERE supervisor_id = ? LIMIT 1').bind(user.employeeId).first().catch(() => null));
    return json({ ok: true, prefs: get(user.email, user.role), applies: { gates: user.role === 'admin', providers: ['admin', 'hr'].includes(user.role) || supervisor } });
  });
  add('PUT', '/api/account/mail-prefs', async ({ request, db, user }) => {
    const { body, error } = await readJson(request);
    if (error) return error;
    if (!body || typeof body !== 'object') return bad('بيانات غير صالحة');
    const map = await all(db);
    const k = String(user.email).toLowerCase();
    map[k] = clean({ ...(map[k] || {}), ...body }, user.role);
    await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(KEY, JSON.stringify(map)).run();
    return json({ ok: true, prefs: map[String(user.email).toLowerCase()] });
  });
}
