import { dailyPop, watchAnnouncements } from './daily-pop.js';
import { startIdle } from './idle.js';
import { openPalette, bindPaletteShortcut } from './palette.js';
import { bellButton } from './bell.js';
import { maybeTour } from './tour.js';
import { h, $, clear, toast, icon, dialog } from './dom.js';
import { get, setUnauthorizedHandler } from './api.js';
import { hasCallback, finishLogin, logout, authConfig, deviceInfo, resumeDevice } from './auth.js';
import { showLogin as renderLogin } from './login-ui.js';
import './pwa.js';
import { withPhoto } from './avatar.js';
import { renderPortal, renderPortalAdmin, renderPortalGroup, renderNaseejGo } from './portal.js';
import { renderPoList, renderPoEdit, renderPoSettings } from './po.js';
import { renderBudgetList, renderBudgetEdit } from './budgets.js';

const ROLE_LABEL = { employee: 'موظف', manager: 'مدير مباشر', hr: 'موارد بشرية', director: 'مدير عام', admin: 'مسؤول النظام' };
const ALL = ['employee', 'manager', 'hr', 'director', 'admin'];

// tab: تظهر في شريط الأزرار السفلي على الجوال؛ الباقي في ورقة «المزيد».
const PAGES = [
  { path: 'today', group: 'main', title: 'لوحة اليوم', short: 'اليوم', icon: 'today', tab: true, roles: ALL, load: () => import('./pages/today.js') },
  { path: 'requests', group: 'main', title: 'الطلبات', short: 'الطلبات', icon: 'inbox', tab: true, roles: ALL, load: () => import('./pages/requests.js') },
  { path: 'requests/:id/print', title: 'طباعة النموذج', roles: ALL, nav: 'requests', load: () => import('./pages/request-print.js') },
  { path: 'plans', group: 'main', title: 'الإجازات المتوقعة', icon: 'calendar', roles: ALL, load: () => import('./pages/plans.js') },
  { path: 'balances', group: 'main', title: 'أرصدة الإجازات', icon: 'calendar', roles: ['manager', 'hr', 'director', 'admin'], load: () => import('./pages/balances.js') },
  { path: 'employees', group: 'main', title: 'الموظفون', short: 'الموظفون', icon: 'users', tab: true, roles: ALL, load: () => import('./pages/employees.js') },
  { path: 'employees/cards', title: 'طباعة بطاقات الموظفين', roles: ['hr', 'admin'], nav: 'employees', load: () => import('./pages/employee-cards.js') },
  { path: 'employees/:id/card', title: 'بطاقة موظف', roles: ['hr', 'admin'], nav: 'employees', load: () => import('./pages/employee-card.js') },
  { path: 'employees/:id', title: 'الموظف', roles: ALL, nav: 'employees', load: () => import('./pages/employee.js') },
  { path: 'manual', group: 'work', title: 'الحضور اليدوي', icon: 'clock', roles: ['hr', 'admin'], load: () => import('./pages/manual.js') },
  { path: 'attendance-sheet', group: 'work', title: 'كشف الحضور الأسبوعي', icon: 'printer', roles: ['manager', 'hr', 'director', 'admin'], load: () => import('./pages/attendance-sheet.js') },
  { path: 'monthly-report', group: 'work', title: 'التقرير الشهري', icon: 'report', roles: ALL, load: () => import('./pages/monthly-reports.js') },
  { path: 'monthly-report/:id/:month', title: 'التقرير الشهري', roles: ALL, nav: 'monthly-report', load: () => import('./pages/monthly-report.js') },
  { path: 'monthly-report/:id/:month/print', title: 'طباعة التقرير الشهري', roles: ALL, nav: 'monthly-report', load: () => import('./pages/monthly-report-print.js') },
  { path: 'work-log', group: 'work', title: 'ماذا أنجزت اليوم', icon: 'check', roles: ALL, load: () => import('./pages/work-log.js') },
  { path: 'work-log/team', title: 'متابعة الفريق', roles: ALL, nav: 'work-log', load: () => import('./pages/work-log-team.js') },
  { path: 'work-log/:month', title: 'ماذا أنجزت اليوم', roles: ALL, nav: 'work-log', load: () => import('./pages/work-log.js') },
  { path: 'reports', group: 'work', title: 'Timesheet', short: 'Timesheet', icon: 'report', tab: true, roles: ALL, load: () => import('./pages/reports.js') },
  { path: 'timesheet-preview', title: 'معاينة التايم شيت', roles: ALL, nav: 'reports', load: () => import('./pages/timesheet-preview.js') },
  { path: 'org', group: 'work', title: 'الهيكلية الإدارية', icon: 'users', roles: ['hr', 'director', 'admin'], load: () => import('./pages/org.js') },
  { path: 'projects', group: 'work', title: 'المشاريع', icon: 'briefcase', roles: ['hr', 'director', 'admin'], load: () => import('./pages/projects.js') },
  { path: 'projects/:id', title: 'المشروع', roles: ['hr', 'director', 'admin'], nav: 'projects', load: () => import('./pages/project.js') },
  { path: 'projects/:id/:tab', title: 'المشروع', roles: ['hr', 'director', 'admin'], nav: 'projects', load: () => import('./pages/project.js') },
  { path: 'insights', group: 'work', title: 'المراجعة والاتجاهات', icon: 'check', roles: ['manager', 'hr', 'director', 'admin'], load: () => import('./pages/insights.js') },
  { path: 'volunteers', group: 'work', title: 'المتطوعون', icon: 'users', roles: ['hr', 'director', 'admin'], load: () => import('./pages/volunteers.js') },
  { path: 'volunteers/:id/card', title: 'بطاقة متطوع', roles: ['hr', 'admin'], nav: 'volunteers', load: () => import('./pages/volunteer-card.js') },
  { path: 'volunteers/:id/:month', title: 'حضور متطوع', roles: ['hr', 'director', 'admin'], nav: 'volunteers', load: () => import('./pages/volunteer-month.js') },
  { path: 'volunteers/:id/:month/print', title: 'كشف المتطوع', roles: ['hr', 'director', 'admin'], nav: 'volunteers', load: () => import('./pages/volunteer-print.js') },
  { path: 'contracts', group: 'work', title: 'العقود', icon: 'briefcase', roles: ALL, access: (u) => u.role === 'hr' || u.role === 'admin' || u.contracts === 1, load: () => import('./pages/contracts.js') },
  { path: 'providers', group: 'work', title: 'مزوّدو الخدمة', icon: 'briefcase', roles: ['manager', 'hr', 'director', 'admin'], load: () => import('./pages/providers.js') },
  { path: 'providers/:id/card', title: 'بطاقة مزوّد الخدمة', roles: ['hr', 'admin'], nav: 'providers', load: () => import('./pages/provider-card.js') },
  { path: 'providers/:id/:month/print', title: 'كشف مزوّد الخدمة', roles: ['manager', 'hr', 'director', 'admin'], nav: 'providers', load: () => import('./pages/provider-print.js') },
  { path: 'providers/:id', title: 'مزوّد الخدمة', roles: ['manager', 'hr', 'director', 'admin'], nav: 'providers', load: () => import('./pages/provider.js') },
  { path: 'providers/:id/:month', title: 'حضور مزوّد الخدمة', roles: ['manager', 'hr', 'director', 'admin'], nav: 'providers', load: () => import('./pages/provider.js') },
  { path: 'settings', group: 'admin', title: 'الإعدادات والعطل', icon: 'sliders', roles: ['hr', 'director', 'admin'], load: () => import('./pages/settings.js') },
  { path: 'announcements', group: 'admin', title: 'رسائل البوب', icon: 'bell', roles: ['manager', 'hr', 'director', 'admin'], load: () => import('./pages/announcements.js') },
  { path: 'team-message', title: 'رسالة لفريقي', roles: ALL, nav: 'announcements', load: () => import('./pages/announcements.js') }, // لمنسق الفريق من دور «موظف»: يصله رابط من سجلي اليومي
  { path: 'import', group: 'admin', title: 'الاستيراد من إكسل', icon: 'upload', roles: ['hr', 'admin'], load: () => import('./pages/import.js') },
  { path: 'devices', group: 'admin', title: 'أجهزة البوابة', icon: 'tablet', roles: ['admin'], load: () => import('./pages/devices.js') },
  { path: 'center-locations', group: 'admin', title: 'المراكز والنقاط', icon: 'gate', roles: ['hr', 'admin'], load: () => import('./pages/center-locations.js') },
  { path: 'permissions', group: 'admin', title: 'مصفوفة الصلاحيات', icon: 'lock', roles: ['hr', 'director', 'admin'], load: () => import('./pages/permissions.js') },
  { path: 'naseej-access', group: 'admin', title: 'صلاحيات نسيج', icon: 'shield', roles: ['admin'], load: () => import('./pages/naseej-access.js') },
  { path: 'users', group: 'admin', title: 'المستخدمون', icon: 'shield', roles: ['admin'], load: () => import('./pages/users.js') },
  { path: 'backup', group: 'admin', title: 'النسخ الاحتياطي', icon: 'download', roles: ['admin'], load: () => import('./pages/backup.js') },
  { path: 'audit', group: 'admin', title: 'سجل التدقيق', icon: 'audit', roles: ['hr', 'director', 'admin'], load: () => import('./pages/audit.js') },
  { path: 'links', group: 'me', title: 'الروابط', icon: 'link', roles: ALL, load: () => import('./pages/links.js') },
  { path: 'account', group: 'me', title: 'حسابي والأمان', icon: 'key', roles: ALL, load: () => import('./pages/account.js') },
];

const root = document.getElementById('app');
let me = null;
let stopIdle = null; // إيقاف مراقبة الخمول عند الخروج
let stopWatch = null; // إيقاف متابعة الرسائل عند الخروج
let mode = null; // 'portal' = صفحة البوابة، 'hr' = إطار نظام الشؤون الإدارية

function match(path) {
  for (const p of PAGES) {
    const names = [];
    const re = new RegExp(`^${p.path.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)'))}$`);
    const m = path.match(re);
    if (m) return { page: p, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

// ---------------------------------------------------------------- شاشة الدخول
async function showLogin(message, known) {
  me = null;
  mode = null;
  stopIdle?.();
  stopIdle = null;
  stopWatch?.();
  stopWatch = null;
  const [config, device] = await Promise.all([authConfig(), known ?? deviceInfo()]);
  renderLogin({ root, message, config, device, onDone: startApp });
}

// ---------------------------------------------------------------- الإطار
const allowed = (p) => p.roles.includes(me.role) && (!p.access || p.access(me));
// حساب «يدير العقود» غير المربوط بموظف (مثل مزوّد مكلّف بإدخال البيانات): يرى وحدة العقود وحدها
const contractsOnly = () => me.contracts === 1 && me.employeeId == null && me.role !== 'hr' && me.role !== 'admin';
const visible = (p) => allowed(p) && (!contractsOnly() || p.path === 'contracts' || p.path === 'account');
const listed = () => PAGES.filter((p) => p.icon && !p.path.includes(':') && visible(p));
const initial = () => ((me.employeeName || me.email || '؟').trim()[0] || '؟').toUpperCase();

async function signOut(message) {
  stopIdle?.();
  stopIdle = null;
  stopWatch?.();
  stopWatch = null;
  await logout();
  showLogin(typeof message === 'string' ? message : undefined);
}

// تلميح لمرة واحدة بعد دخول قوي: أنشئ PIN لدخول أسرع. يُخفى بالإغلاق ويبقى مخفياً على هذا الجهاز.
const TIP_KEY = 'nawa-pin-tip';
function maybeTip(view) {
  let dismissed = false;
  try { dismissed = localStorage.getItem(TIP_KEY) === '1'; } catch { /* غير متاح */ }
  if (dismissed || me.pin || !['microsoft', 'code'].includes(me.via)) return;
  const hide = () => { try { localStorage.setItem(TIP_KEY, '1'); } catch { /* غير متاح */ } tip.remove(); };
  const tip = h('div', { class: 'tip', role: 'note' },
    icon('key'),
    h('span', null, 'ادخل أسرع المرة القادمة: أنشئ رقم PIN من 6 أرقام وتذكّر هذا الجهاز.'),
    h('a', { class: 'btn btn-sm btn-primary', href: '#/account', onclick: hide }, 'إنشاء PIN'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'إخفاء التلميح', onclick: hide }, '✕'));
  view.prepend(tip);
}

function openMore() {
  const rest = listed().filter((p) => !p.tab);
  const sheet = dialog({
    title: 'القائمة',
    sheet: true,
    content: h('div', null,
      h('div', { class: 'sheet-user' },
        withPhoto(h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial()), me.photo),
        h('div', null, h('div', { class: 'who-name' }, me.employeeName || me.email), h('div', { class: 'who-role' }, ROLE_LABEL[me.role] || me.role))),
      h('div', { class: 'sheet-list' },
        rest.map((p) => h('a', { href: `#/${p.path}`, class: 'sheet-link', onclick: () => sheet.close() }, icon(p.icon), p.title)),
        h('a', { href: '#/portal', class: 'sheet-link', onclick: () => sheet.close() }, icon('arrow-left'), 'الخروج إلى البوابة'))),
  });
}

const GROUPS = [['main', 'الرئيسية'], ['work', 'المتابعة والتقارير'], ['admin', 'الإدارة والإعدادات'], ['me', 'حسابي']];
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* التخزين غير متاح */ } };
const closedGroups = () => { try { return new Set(JSON.parse(lsGet('nawa-nav-closed') || '[]')); } catch { return new Set(); } };

/** القائمة الجانبية مجمَّعة بالأهمية: كل مجموعة تُطوى وتُفتح وتُحفظ حالتها على الجهاز. */
function navTree(pages) {
  const closed = closedGroups();
  return h('nav', { class: 'nav', 'aria-label': 'التنقل الرئيسي' }, GROUPS.map(([key, label]) => {
    const list = pages.filter((p) => p.group === key);
    if (!list.length) return null;
    const body = h('div', { class: 'nav-items', id: `navg-${key}` }, list.map((p) => h('a', { href: `#/${p.path}`, class: 'nav-link', title: p.title, dataset: { path: p.path, icon: p.icon } }, icon(p.icon), h('span', null, p.title))));
    const head = h('button', { type: 'button', class: 'nav-head', 'aria-controls': `navg-${key}`, 'aria-expanded': String(!closed.has(key)), onclick: () => setGroup(key, head.getAttribute('aria-expanded') === 'true') }, h('span', null, label));
    const grp = h('div', { class: 'nav-group', dataset: { group: key } }, head, body);
    if (closed.has(key)) grp.classList.add('shut');
    return grp;
  }));
}

function setGroup(key, shut) {
  const grp = document.querySelector(`.nav-group[data-group="${key}"]`);
  if (!grp) return;
  grp.classList.toggle('shut', shut);
  grp.querySelector('.nav-head').setAttribute('aria-expanded', String(!shut));
  const set = closedGroups();
  if (shut) set.add(key); else set.delete(key);
  lsSet('nawa-nav-closed', JSON.stringify([...set]));
}

function applyRail(on) {
  document.querySelector('.shell')?.classList.toggle('rail', on);
  const b = document.getElementById('railToggle');
  if (b) { b.setAttribute('aria-expanded', String(!on)); b.setAttribute('aria-label', on ? 'إظهار القائمة الجانبية' : 'إخفاء القائمة الجانبية'); }
}
function toggleRail() {
  const on = !document.querySelector('.shell')?.classList.contains('rail');
  lsSet('nawa-rail', on ? '1' : '0');
  applyRail(on);
}

function showShell() {
  mode = 'hr';
  const pages = listed();
  clear(root).append(
    h('div', { class: 'shell' },
      h('header', { class: 'topbar' },
        h('img', { src: '/logo.png', alt: 'جمعية نوى' }),
        h('div', { class: 'topbar-title' }, 'نظام نوى للشؤون الإدارية', h('small', null, 'جمعية نوى للثقافة والفنون')),
        h('button', { type: 'button', class: 'bell', 'aria-label': 'بحث', onclick: () => openPalette(listed()) }, icon('search')),
        bellButton(me),
        withPhoto(h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial()), me.photo)),
      h('aside', { class: 'side' },
        h('button', { type: 'button', class: 'rail-toggle', id: 'railToggle', 'aria-label': 'إخفاء القائمة الجانبية', 'aria-expanded': 'true', onclick: toggleRail }, h('i')),
        h('a', { href: '#/today', class: 'brand', title: 'نظام نوى للشؤون الإدارية' }, h('img', { src: '/logo.png', alt: '' }), h('span', null, 'نظام نوى للشؤون الإدارية', h('small', null, 'جمعية نوى للثقافة والفنون'))),
        h('div', { class: 'side-tools' },
          h('button', { type: 'button', class: 'side-search', 'aria-label': 'بحث عام', title: 'بحث عام (Ctrl+K)', onclick: () => openPalette(listed()) }, icon('search'), h('span', null, 'بحث…')),
          bellButton(me)),
        navTree(pages),
        h('div', { class: 'who' },
          h('div', { class: 'who-name' }, me.employeeName || me.email),
          h('div', { class: 'who-role' }, ROLE_LABEL[me.role] || me.role),
          h('a', { href: '#/portal', class: 'link-btn to-portal', title: 'الخروج من النظام والعودة إلى بطاقات البوابة' }, icon('arrow-left'), h('span', null, 'الخروج إلى البوابة')))),
      h('main', { class: 'main', id: 'view', tabindex: '-1' }),
      h('nav', { class: 'tabbar', 'aria-label': 'التنقل السريع' },
        pages.filter((p) => p.tab).map((p) => h('a', { href: `#/${p.path}`, class: 'tab', dataset: { path: p.path } }, h('span', { class: 'pill' }, icon(p.icon)), h('span', null, p.short))),
        h('button', { type: 'button', class: 'tab', id: 'tabMore', onclick: openMore }, h('span', { class: 'pill' }, icon('more')), h('span', null, 'المزيد')))),
  );
  applyRail(lsGet('nawa-rail') === '1');
  if (!window.__palBound) { window.__palBound = true; bindPaletteShortcut(() => (me ? listed() : [])); }
  watchTables($('#view'));
  refreshPending();
}

// عدّاد «بانتظار قراري» بجانب الطلبات والإجازات المتوقعة في القائمة الجانبية والشريط السفلي
async function refreshPending() {
  if (!me) return;
  const count = async (path) => {
    try {
      return (await get(path)).pending || 0;
    } catch {
      return 0; // العدّاد تحسين؛ لا يعطّل شيئاً
    }
  };
  const [reqs, plans] = await Promise.all([count('/api/requests/meta'), ['manager', 'hr', 'director', 'admin'].includes(me.role) || me.actingFor?.length ? count('/api/plans/meta') : 0]);
  for (const [path, n, what] of [['requests', reqs, 'طلب'], ['plans', plans, 'خطة إجازات']]) {
    document.querySelectorAll(`[data-path="${path}"]`).forEach((a) => {
      a.querySelector('.count')?.remove();
      if (n > 0) (a.querySelector('.pill') || a).append(h('b', { class: 'count', 'aria-label': `${n} ${what} بانتظار قرارك` }, n));
    });
  }
}

// على الجوال تتحول الجداول إلى بطاقات: نكتب عنوان العمود على كل خلية (data-label) كلما رُسم جدول جديد.
// الجداول العريضة (معاينة التايم شيت) تبقى جداول قابلة للتمرير الأفقي.
function stackTables(view) {
  for (const t of view.querySelectorAll('table.tbl')) {
    if (t.closest('.table-wrap[dir="ltr"]') || t.classList.contains('stack')) continue;
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    for (const tr of t.querySelectorAll('tbody tr')) {
      [...tr.children].forEach((td, i) => {
        td.dataset.label = heads[i] ?? '';
        if (td.textContent.trim() === '—') td.classList.add('blank'); // خانة فارغة: تُخفى في عرض البطاقات فتبقى البطاقة قصيرة
      });
    }
    t.classList.add('stack');
  }
}
function watchTables(view) {
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; stackTables(view); });
  }).observe(view, { childList: true, subtree: true });
}

async function route() {
  if (!me) return;
  const current = () => (location.hash.replace(/^#\/?/, '') || 'portal').split('?')[0];
  const path = current();
  // البوابة: الصفحة الأولى بعد الدخول، خارج إطار نظام الشؤون الإدارية
  // طلب الشراء: تطبيق داخل البوابة بإطارها
  const poRoute = path.match(/^po(?:\/(new|settings|budgets|\d{1,9})(?:\/(\d{1,9}))?)?$/);
  if (poRoute) {
    mode = 'portal';
    const opt = { onSignOut: signOut };
    if (poRoute[1] === 'budgets') await (poRoute[2] ? renderBudgetEdit(root, me, { ...opt, id: poRoute[2] }) : renderBudgetList(root, me, opt));
    else if (!poRoute[1]) await renderPoList(root, me, opt);
    else if (poRoute[1] === 'settings') await renderPoSettings(root, me, opt);
    else await renderPoEdit(root, me, { ...opt, id: poRoute[1] });
    window.scrollTo(0, 0);
    return;
  }
  if (path === 'naseej') { // بطاقة نسيج: تذكرة دخول من البوابة ثم الانتقال إليه
    mode = 'portal';
    await renderNaseejGo(root, me, { onSignOut: signOut });
    return;
  }
  const group = path.match(/^portal\/app\/([A-Za-z0-9_-]{1,40})$/);
  if (path === 'portal' || path === 'portal/manage' || group) {
    mode = 'portal';
    if (group) await renderPortalGroup(root, me, { onSignOut: signOut, id: group[1] });
    else await (path === 'portal' ? renderPortal : renderPortalAdmin)(root, me, { onSignOut: signOut });
    $('#view')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  const found = match(path);
  if (!found || !visible(found.page)) {
    location.replace(contractsOnly() && path !== 'contracts' ? '#/contracts' : '#/portal');
    return;
  }
  if (mode !== 'hr') showShell(); // دخول نظام الشؤون الإدارية من البوابة: لا تسجيل دخول ثانٍ (نفس الجلسة)
  const view = $('#view');
  const active = found.page.nav || found.page.path;
  document.querySelectorAll('.nav-link, .tab[data-path]').forEach((a) => a.classList.toggle('on', a.dataset.path === active));
  const g = document.querySelector(`.nav-link[data-path="${active}"]`)?.closest('.nav-group');
  if (g?.classList.contains('shut')) setGroup(g.dataset.group, false); // الصفحة الحالية لا تُخفى داخل مجموعة مطوية
  $('#tabMore')?.classList.toggle('on', !PAGES.some((p) => p.tab && p.path === active));
  document.title = `${found.page.title} — نظام نوى للشؤون الإدارية`;
  clear(view).append(h('p', { class: 'loading' }, 'جارٍ التحميل…'));
  try {
    const mod = await found.page.load();
    const node = await mod.default({ user: me, params: found.params });
    if (current() === path) { // الصفحة المطلوبة لم تتغير أثناء التحميل (بلا # يُعدّ «اليوم»)
      clear(view).append(node);
      if (found.page.path === 'today') { maybeTip(view); maybeTour(me.role); }
      view.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  } catch (e) {
    console.error(e);
    clear(view).append(h('div', { class: 'notice notice-err', role: 'alert' }, e.message || 'حدث خطأ غير متوقع'));
  }
}

// ---------------------------------------------------------------- الإقلاع
async function startApp(known = null) {
  try {
    me = known || (await get('/api/me')).user;
  } catch {
    me = null;
  }
  if (!me) return showLogin();
  mode = null;
  route();
  dailyPop(me); // بوب اليوم: يظهر مرة واحدة كل يوم
  stopWatch?.();
  stopWatch = watchAnnouncements(me); // رسائل جديدة أو متكررة تصل أثناء فتح النظام
  stopIdle?.();
  stopIdle = startIdle({ user: me, onSignOut: signOut }); // سكون بعد 5 دقائق، وقفل بالـ PIN بعد ساعة ونصف
}

// انتهت الجلسة أثناء الاستعمال: نحاول الاستئناف الصامت من الجهاز المتذكَّر قبل أن نُظهر شاشة الدخول.
let recovering = false;
async function recover() {
  if (!me || recovering) return;
  recovering = true;
  try {
    const dev = await deviceInfo();
    if (dev.known && dev.auto) {
      await resumeDevice();
      location.reload();
      return;
    }
    showLogin('انتهت جلسة العمل، سجّل الدخول من جديد.', dev);
  } catch {
    showLogin('انتهت جلسة العمل، سجّل الدخول من جديد.');
  } finally {
    recovering = false;
  }
}

async function boot() {
  // نافذة Microsoft المنبثقة لإذن دليل الأشخاص: تُسلّم النتيجة للصفحة الأم وتُغلق دون أن تدخل التطبيق
  if (window.opener && /[#&]state=graph\./.test(location.hash)) {
    try { window.opener.postMessage({ type: 'nawa-graph', hash: location.hash }, location.origin); } catch { /* الصفحة الأم أُغلقت */ }
    history.replaceState(null, '', location.pathname);
    window.close();
    return;
  }
  setUnauthorizedHandler(recover);
  window.addEventListener('hashchange', route);
  window.addEventListener('requests:changed', refreshPending);

  let loginError = null;
  if (hasCallback()) {
    const r = await finishLogin();
    if (r.error) loginError = r.error;
    else location.hash = '#/portal';
  }

  // وحدة الصفحة المطلوبة تُحمَّل أثناء انتظار /api/me بدل أن تنتظر نتيجته (توفير رحلة كاملة)
  try { match((location.hash.replace(/^#\/?/, '') || 'portal').split('?')[0])?.page.load().catch(() => {}); } catch { /* تحسين اختياري */ }
  let user = null;
  try {
    user = (await get('/api/me')).user;
  } catch { /* لا جلسة */ }
  if (user) return startApp(user);

  // بلا جلسة: جهاز متذكَّر يدخل تلقائياً، وإلا نعرض شاشة الدخول (مع «متابعة كـ…» إن عُرف الجهاز).
  const dev = await deviceInfo();
  if (dev.known && dev.auto && !loginError) {
    try {
      await resumeDevice();
      return startApp();
    } catch { /* انتهى الجهاز أو أُوقف: شاشة الدخول */ }
  }
  showLogin(loginError, dev);
}

boot();
