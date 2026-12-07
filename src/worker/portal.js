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

/** الأقسام الرئيسية التي تتبعها الأنظمة (المعرّفات ثابتة، والأسماء تظهر في البوابة). */
export const CATEGORIES = [
  ['hr', 'الشؤون الإدارية والموارد البشرية'],
  ['fin', 'المالية والمشتريات'],
  ['proj', 'البرامج والمتابعة والتقييم'],
  ['media', 'العلاقات العامة والإعلام'],
  ['know', 'المكتبات والمعرفة'],
  ['it', 'تكنولوجيا المعلومات'],
];
const CAT_IDS = CATEGORIES.map(([id]) => id);
export const STATUSES = ['ready', 'dev', 'doc'];
export const MAX_APPS = 80;
/** مفتاح الإصدار الثاني (أقسام رئيسية + بطاقات المجموعات): القائمة الأولى تبدأ من الافتراضيات الجديدة. */
const KEY = 'portal_apps_v2';
const MAX_EXCEPTIONS = 100;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// داخل البوابة: مسار في النظام (#/…) أو صفحة من نفس الموقع (/po/). '//' يُرفض كي لا يصير رابطاً لموقع آخر.
const INTERNAL_RE = /^(#\/[a-z0-9/_-]{0,80}|\/(?!\/)[a-z0-9/_.-]{0,80})$/;
const MAX_LINKS = 40;
export const KINDS = ['internal', 'external', 'group'];

/** نظام الشؤون الإدارية: تطبيق داخلي ثابت لا يُحذف (يمكن تعديل وصفه وترتيبه فقط). */
export const HR_APP = {
  id: 'hr', name: 'نظام نوى للشؤون الإدارية', desc: 'الحضور والانصراف والطلبات والإجازات والتقارير والتايم شيت والعقود.',
  category: 'hr', kind: 'internal', url: '#/today', status: 'ready', roles: [...ROLES], allow: [], deny: [], active: true, links: [],
};

const ALL = [...ROLES];
const STAFF = ['hr', 'director', 'admin'];
const app = (o) => ({ desc: '', status: 'ready', allow: [], deny: [], active: true, links: [], ...o });

/** القائمة الأولى. ما بعدها يُدار من شاشة «إدارة البوابة» بلا تعديل في الشيفرة. */
export const DEFAULT_APPS = [
  HR_APP,
  app({ id: 'contracts', name: 'سجل عقود نوى', desc: 'العقود وصيغها وحالتها ومواعيدها، ضمن نظام الشؤون الإدارية.', category: 'hr', kind: 'internal', url: '#/contracts', roles: ['hr', 'admin'] }),
  app({ id: 'gate', name: 'بوابة تسجيل الحضور', desc: 'صفحة جهاز المدخل في المراكز: مسح بطاقات QR للموظفين والمتطوعين ومزوّدي الخدمة.', category: 'hr', kind: 'external', url: 'https://nawa-hr.nawa-attendance.workers.dev/gate/', roles: STAFF }),
  app({ id: 'accessline', name: 'NAWA Management System', desc: 'نظام متابعة وتقييم وتتبّع مشاريع شبيه بنسيج، نسخة طوّرتها جهة خارجية (أكسس لاين).', category: 'proj', kind: 'external', url: 'https://nawa.accessline.ps/', roles: STAFF }),
  app({ id: 'po', name: 'طلب شراء / خدمة', desc: 'طلبات الشراء بالنموذج المعتمد: تعبئة تلقائية من بياناتك، ومسودات محفوظة يتابعها مسؤولك المباشر، وتفقيط وطباعة A4.', category: 'fin', kind: 'internal', url: '#/po', status: 'dev', roles: ALL }),
  app({ id: 'naseej', name: 'نسيج', desc: 'نظام نوى للمتابعة والتقييم وتتبّع المشاريع: الجلسات والمستفيدون ولوحة القيادة والاستبيانات.', category: 'proj', kind: 'internal', url: '#/naseej', roles: [] }),
  app({ id: 'online', name: 'نوى على الإنترنت', desc: 'الموقع الرسمي وكل صفحات نوى على منصات التواصل في مكان واحد.', category: 'media', kind: 'group', url: '#/portal/app/online', roles: ALL, links: [
    { name: 'موقع نوى', url: 'https://nawaculture.org/', desc: 'الموقع الرسمي للجمعية' },
    { name: 'فيسبوك', url: 'https://www.facebook.com/NAWAAssociation', desc: 'الصفحة الرسمية' },
    { name: 'إنستغرام', url: 'https://www.instagram.com/nawaforcultureandarts', desc: 'الحساب الرسمي' },
    { name: 'لينكدإن', url: 'https://www.linkedin.com/company/nawaassociation', desc: 'صفحة الجمعية' },
    { name: 'يوتيوب', url: 'https://www.youtube.com/channel/UC94E2HA3AY6BeX4PE_r5ZBQ', desc: 'قناة الجمعية' },
  ] }),
  app({ id: 'library', name: 'نظام إدارة المكتبة', desc: 'نظام المكتبة الداخلي للمراكز.', category: 'know', kind: 'external', url: 'https://lib.nawaculture.org/', roles: STAFF }),
];

const norm = (e) => String(e || '').trim().toLowerCase();

/** هل يرى المستخدم هذا التطبيق؟ الاستبعاد بالبريد يغلب كل شيء، ثم الإضافة بالبريد، ثم الدور. */
export function visibleTo(user, app) {
  if (!user || !app.active) return false;
  const email = norm(user.email);
  if (app.deny.includes(email)) return false;
  if (app.allow.includes(email)) return true;
  if (app.id === 'contracts' && user.contracts === 1) return true; // من مُنح «يدير العقود» بالاسم في نظام الشؤون الإدارية
  if (app.id === 'naseej' && user.naseej) return true; // من له دور في نسيج (شاشة «صلاحيات نسيج») يرى بطاقته أياً كان دوره في البوابة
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
    const kind = isHr ? 'internal' : KINDS.includes(a?.kind) ? a.kind : 'external';
    const url = isHr ? HR_APP.url : kind === 'group' ? `#/portal/app/${id}` : cleanUrl(kind, a?.url);
    if (!url) return { error: kind === 'internal' ? `التطبيق ${n}: المسار الداخلي يجب أن يبدأ بـ #/` : `التطبيق ${n}: يجب أن يكون الرابط عنوان https صالحاً` };
    const category = CAT_IDS.includes(a?.category) ? a.category : null;
    if (!category) return { error: `التطبيق ${n}: التصنيف غير معروف` };
    const status = STATUSES.includes(a?.status) ? a.status : 'ready';
    if (!Array.isArray(a?.roles) || a.roles.some((r) => !ROLES.includes(r))) return { error: `التطبيق ${n}: الأدوار غير صالحة` };
    const allow = cleanEmails(a?.allow, n, 'الإضافة');
    if (allow.error) return allow;
    const deny = cleanEmails(a?.deny, n, 'الاستبعاد');
    if (deny.error) return deny;
    let links = [];
    if (kind === 'group') {
      if (!Array.isArray(a?.links)) return { error: `التطبيق ${n}: قائمة الروابط مطلوبة` };
      if (a.links.length > MAX_LINKS) return { error: `التطبيق ${n}: الحد الأقصى ${MAX_LINKS} رابطاً` };
      for (const [j, l] of a.links.entries()) {
        const ln = clip(l?.name, 80);
        const lu = cleanUrl('external', l?.url);
        if (!ln || !lu) return { error: `التطبيق ${n}، الرابط ${j + 1}: الاسم ورابط https صالح مطلوبان` };
        links.push({ name: ln, url: lu, desc: clip(l?.desc, 200) || '' });
      }
    }
    apps.push({
      id, name, desc: clip(a?.desc, 300) || '', category, kind, url, status, links,
      roles: [...new Set(a.roles)], allow: allow.emails, deny: deny.emails,
      active: isHr ? true : a?.active !== false,
    });
  }
  if (!apps.some((a) => a.id === HR_APP.id)) apps.unshift(HR_APP);
  return { apps };
}

export async function loadApps(db) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = '${KEY}'`).first();
  if (!row) return DEFAULT_APPS;
  try {
    const apps = validateApps(JSON.parse(row.value)).apps ?? DEFAULT_APPS;
    // بطاقة طلب الشراء القديمة (صفحة claude.ai) تُستبدل بالتطبيق الداخلي مع إبقاء من يراها
    // ونسيج يُفتح دائماً بتذكرة دخول من البوابة (#/naseej) لا برابطه المباشر
    return apps.map((a) => (a.id === 'po' && (a.url.startsWith('https://claude.ai/') || a.url === '/po/') ? { ...a, kind: 'internal', url: '#/po', desc: DEFAULT_APPS.find((d) => d.id === 'po').desc }
      : a.id === 'naseej' ? { ...a, kind: 'internal', url: '#/naseej' } : a));
  } catch {
    return DEFAULT_APPS;
  }
}

export function registerPortalRoutes(add, kit) {
  const { bad, forbidden, readJson, auditStmt, can } = kit;

  // المستخدم العادي: تطبيقاته فقط، بلا قوائم الاستثناءات (لا يعرف من أُضيف أو استُبعد غيره).
  add('GET', '/api/portal', async ({ db, user }) => {
    const all = await loadApps(db);
    const naseej = !!(await db.prepare('SELECT 1 AS x FROM naseej_access WHERE email = ?').bind(user.email).first());
    user = { ...user, naseej };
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
      db.prepare(`INSERT INTO settings (key, value) VALUES ('${KEY}', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).bind(JSON.stringify(v.apps)),
      auditStmt(db, user, 'portal.update', 'settings', KEY, { count: v.apps.length }),
    ]);
    return json({ ok: true, apps: v.apps });
  });
}

