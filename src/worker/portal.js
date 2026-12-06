/**
 * «بوابة النوى الرقمية»: المدخل الواحد لكل أنظمة نوى وأدواتها بعد الدخول.
 * البوابة تملك الدخول (نفس طرق دخول النظام)، ونظام الشؤون الإدارية تطبيق داخلها.
 *
 * القائمة تُخزَّن في جدول settings (المفتاح 'portal_apps') ويعدّلها المسؤول من شاشة «إدارة البوابة».
 * لكل تطبيق: الأدوار التي تراه + استثناءات بالبريد (allow يُظهره لشخص بعينه، deny يخفيه عنه).
 * الفلترة في الخادم: من لا يحق له التطبيق لا يصله اسمه ولا رابطه أصلاً.
 * الروابط الخاصة (أدوات claude.ai، جداول Google) تُضاف من الشاشة لا من الشيفرة لأن المستودع عام.
 */
import { clip, randomToken, json } from './util.js';
import { ROLES } from './authz.js';

export const CATEGORIES = [
  ['hr', 'الموارد البشرية والإدارة'],
  ['proj', 'المشاريع والمتابعة'],
  ['fin', 'المالية والمشتريات والعقود'],
  ['media', 'التواصل والإعلام'],
  ['know', 'المعرفة والتدريب'],
  ['it', 'البنية التقنية'],
];
const CAT_IDS = CATEGORIES.map(([id]) => id);
export const STATUSES = ['ready', 'dev', 'doc'];
export const MAX_APPS = 80;
const MAX_EXCEPTIONS = 100;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INTERNAL_RE = /^#\/[a-z0-9/_-]{0,80}$/;

/** نظام الشؤون الإدارية: تطبيق داخلي ثابت لا يُحذف (يمكن تعديل وصفه وترتيبه فقط). */
export const HR_APP = {
  id: 'hr', name: 'نظام نوى للشؤون الإدارية', desc: 'الحضور والانصراف والطلبات والإجازات والتقارير والتايم شيت والعقود.',
  category: 'hr', kind: 'internal', url: '#/today', status: 'ready', roles: [...ROLES], allow: [], deny: [], active: true,
};

/** روابط عامة غير حساسة تظهر قبل أي تعديل. الروابط الخاصة تُضاف من الشاشة. */
export const DEFAULT_APPS = [
  HR_APP,
  { id: 'gate', name: 'بوابة تسجيل الحضور', desc: 'صفحة جهاز المدخل في المراكز: مسح بطاقات QR للموظفين والمتطوعين ومزوّدي الخدمة.', category: 'hr', kind: 'external', url: 'https://nawa-hr.nawa-attendance.workers.dev/gate/', status: 'ready', roles: ['hr', 'director', 'admin'], allow: [], deny: [], active: true },
  { id: 'naseej', name: 'نسيج', desc: 'نظام نوى للمتابعة والتقييم وتتبّع المشاريع: الجلسات والمستفيدون ولوحة القيادة والاستبيانات.', category: 'proj', kind: 'external', url: 'https://naseej.nawaculture.workers.dev/', status: 'ready', roles: ['hr', 'director', 'admin'], allow: [], deny: [], active: true },
  { id: 'website', name: 'موقع نوى', desc: 'الموقع الرسمي للجمعية.', category: 'media', kind: 'external', url: 'https://nawaculture.org/', status: 'ready', roles: [...ROLES], allow: [], deny: [], active: true },
  { id: 'facebook', name: 'صفحة نوى على فيسبوك', desc: 'الصفحة الرسمية للجمعية.', category: 'media', kind: 'external', url: 'https://www.facebook.com/NAWAAssociation', status: 'ready', roles: [...ROLES], allow: [], deny: [], active: true },
  { id: 'instagram', name: 'نوى على إنستغرام', desc: 'الحساب الرسمي للجمعية.', category: 'media', kind: 'external', url: 'https://www.instagram.com/nawaforcultureandarts', status: 'ready', roles: [...ROLES], allow: [], deny: [], active: true },
  { id: 'library', name: 'نظام إدارة المكتبة', desc: 'نظام المكتبة الداخلي للمراكز.', category: 'it', kind: 'external', url: 'https://lib.nawaculture.org/', status: 'ready', roles: ['hr', 'director', 'admin'], allow: [], deny: [], active: true },
];

const norm = (e) => String(e || '').trim().toLowerCase();

/** هل يرى المستخدم هذا التطبيق؟ الاستبعاد بالبريد يغلب كل شيء، ثم الإضافة بالبريد، ثم الدور. */
export function visibleTo(user, app) {
  if (!user || !app.active) return false;
  const email = norm(user.email);
  if (app.deny.includes(email)) return false;
  if (app.allow.includes(email)) return true;
  return app.roles.includes(user.role);
}

function cleanUrl(kind, v) {
  const s = String(v ?? '').trim();
  if (kind === 'internal') return INTERNAL_RE.test(s) ? s : null;
  if (s.length === 0 || s.length > 600 || /\s/.test(s)) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

function cleanEmails(list, n, what) {
  if (list == null) return { emails: [] };
  if (!Array.isArray(list)) return { error: `التطبيق ${n}: قائمة ${what} غير صالحة` };
  const out = [...new Set(list.map(norm).filter(Boolean))];
  if (out.length > MAX_EXCEPTIONS) return { error: `التطبيق ${n}: الحد الأقصى ${MAX_EXCEPTIONS} بريداً في ${what}` };
  const wrong = out.find((e) => !EMAIL_RE.test(e));
  if (wrong) return { error: `التطبيق ${n}: البريد «${wrong}» غير صالح` };
  return { emails: out };
}

/** يُرجع { apps } منظّفة أو { error }. نظام الشؤون الإدارية يبقى دائماً داخلياً ولا يُحذف. */
export function validateApps(input) {
  if (!Array.isArray(input)) return { error: 'قائمة التطبيقات مطلوبة' };
  if (input.length > MAX_APPS) return { error: `الحد الأقصى ${MAX_APPS} تطبيقاً` };
  const seen = new Set();
  const apps = [];
  for (const [i, a] of input.entries()) {
    const n = i + 1;
    const name = clip(a?.name, 120);
    if (!name) return { error: `التطبيق ${n}: الاسم مطلوب` };
    let id = typeof a?.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(a.id) ? a.id : randomToken(5);
    if (seen.has(id)) id = randomToken(5);
    seen.add(id);
    const isHr = id === HR_APP.id;
    const kind = isHr ? 'internal' : a?.kind === 'internal' ? 'internal' : 'external';
    const url = isHr ? HR_APP.url : cleanUrl(kind, a?.url);
    if (!url) return { error: kind === 'internal' ? `التطبيق ${n}: المسار الداخلي يجب أن يبدأ بـ #/` : `التطبيق ${n}: يجب أن يكون الرابط عنوان https صالحاً` };
    const category = CAT_IDS.includes(a?.category) ? a.category : null;
    if (!category) return { error: `التطبيق ${n}: التصنيف غير معروف` };
    const status = STATUSES.includes(a?.status) ? a.status : 'ready';
    if (!Array.isArray(a?.roles) || a.roles.some((r) => !ROLES.includes(r))) return { error: `التطبيق ${n}: الأدوار غير صالحة` };
    const allow = cleanEmails(a?.allow, n, 'الإضافة');
    if (allow.error) return allow;
    const deny = cleanEmails(a?.deny, n, 'الاستبعاد');
    if (deny.error) return deny;
    apps.push({
      id, name, desc: clip(a?.desc, 300) || '', category, kind, url, status,
      roles: [...new Set(a.roles)], allow: allow.emails, deny: deny.emails,
      active: isHr ? true : a?.active !== false,
    });
  }
  if (!apps.some((a) => a.id === HR_APP.id)) apps.unshift(HR_APP);
  return { apps };
}

export async function loadApps(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'portal_apps'").first();
  if (!row) return DEFAULT_APPS;
  try {
    return validateApps(JSON.parse(row.value)).apps ?? DEFAULT_APPS;
  } catch {
    return DEFAULT_APPS;
  }
}

export function registerPortalRoutes(add, kit) {
  const { bad, forbidden, readJson, auditStmt, can } = kit;

  // المستخدم العادي: تطبيقاته فقط، بلا قوائم الاستثناءات (لا يعرف من أُضيف أو استُبعد غيره).
  add('GET', '/api/portal', async ({ db, user }) => {
    const all = await loadApps(db);
    const canManage = can(user, 'portal.manage');
    const apps = canManage
      ? all
      : all.filter((a) => visibleTo(user, a)).map(({ allow, deny, roles, active, ...rest }) => rest);
    return json({ ok: true, canManage, categories: CATEGORIES, apps });
  });

  add('PUT', '/api/portal', async ({ request, db, user }) => {
    if (!can(user, 'portal.manage')) return forbidden();
    const { body, error } = await readJson(request);
    if (error) return error;
    const v = validateApps(body.apps);
    if (v.error) return bad(v.error);
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('portal_apps', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')").bind(JSON.stringify(v.apps)),
      auditStmt(db, user, 'portal.update', 'settings', 'portal_apps', { count: v.apps.length }),
    ]);
    return json({ ok: true, apps: v.apps });
  });
}

