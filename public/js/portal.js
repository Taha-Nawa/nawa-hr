// «بوابة النوى الرقمية»: الصفحة الأولى بعد الدخول. الأنظمة والأدوات المتاحة للمستخدم مقسّمة حسب القسم الرئيسي
// (الخادم يفلتر)، وصفحة لكل بطاقة مجموعة (مثل «نوى على الإنترنت»)، وشاشة «إدارة البوابة» للمسؤول.
// الهوية: شريط جانبي أحمر بإطار ذهبي، خلفية أغصان الزيتون، شريط التطريز المتعرّج، بطاقات بحافة علوية ملوّنة.
import { h, clear, dialog, field, select, toast, confirmBox, icon } from './dom.js';
import { get, put } from './api.js';
import { withPhoto } from './avatar.js';

const ROLES = [['employee', 'موظف'], ['manager', 'مدير مباشر'], ['hr', 'موارد بشرية'], ['director', 'مدير عام'], ['admin', 'مسؤول النظام']];
const ROLE_LABEL = Object.fromEntries(ROLES);
const STATUS = { ready: 'جاهز', dev: 'قيد التطوير', doc: 'وثيقة أو دليل' };
const TITLE = 'بوابة النوى الرقمية';
const THEME_KEY = 'nawa-portal-theme';

const filter = { q: '', cat: 'all' };
let openNewEditor = false; // «إضافة أداة» من الشريط الجانبي يفتح المحرر فور الوصول لشاشة الإدارة

const initial = (me) => ((me.employeeName || me.email || '؟').trim()[0] || '؟').toUpperCase();
const hostOf = (url) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } };
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* التخزين غير متاح */ } };
const star = () => h('img', { src: '/img/star.svg', alt: '', class: 'pt-star' });

// ---------------------------------------------------------------- الإطار المشترك
export function frame(root, me, { title, canManage, data, onSignOut, onCat, links }) {
  const dark = lsGet(THEME_KEY) === 'dark';
  const nav = h('nav', { class: 'pt-nav', 'aria-label': links ? 'التنقل' : 'الأقسام' });
  if (links) { // صفحات تطبيق داخل البوابة (مثل طلب الشراء): روابطه بدل الأقسام
    const els = links.map((l) => h('a', { href: l.href, class: 'pt-navlink', 'aria-current': l.on ? 'page' : null }, h('span', null, l.label)));
    nav.append(...els);
    // عدّاد ما ينتظر المستخدم (طلبات بانتظار اعتماده، طلبات أُرجعت إليه، موازنات)
    if (links.some((l) => l.badge)) inbox().then((x) => { if (x) links.forEach((l, i) => { const n = l.badge?.(x) || 0; if (n) els[i].append(h('b', { class: 'pt-badge', 'aria-label': `${n} بانتظارك` }, String(n))); }); });
  } else if (data) {
    const apps = data.apps.filter((a) => a.active !== false);
    nav.append(...[['all', 'الكل'], ...data.categories].map(([id, label]) => {
      const n = id === 'all' ? apps.length : apps.filter((a) => a.category === id).length;
      if (!n && id !== 'all') return null;
      return h('button', { type: 'button', 'aria-pressed': String(onCat ? filter.cat === id : false), onclick: () => { filter.cat = id; if (onCat) onCat(); else location.hash = '#/portal'; } },
        h('span', null, label), h('small', null, n));
    }).filter(Boolean));
  }
  const themeBtn = h('button', { type: 'button', class: 'pt-round', 'aria-label': 'تبديل الوضع الليلي', title: 'الوضع الليلي', onclick: () => {
    const on = !shell.classList.contains('dark');
    shell.classList.toggle('dark', on);
    lsSet(THEME_KEY, on ? 'dark' : 'light');
  } }, h('span', { class: 'pt-moon', 'aria-hidden': 'true' }));
  const search = onCat ? h('input', { type: 'search', class: 'pt-search', placeholder: 'ابحث عن نظام أو أداة', 'aria-label': 'بحث في البوابة', value: filter.q, oninput: (e) => { filter.q = e.target.value; onCat(); } }) : null;
  const main = h('main', { class: 'pt-main', id: 'view', tabindex: '-1' }, h('p', { class: 'loading' }, 'جارٍ التحميل…'));

  const shell = h('div', { class: `pt${dark ? ' dark' : ''}` },
    h('aside', { class: 'pt-side' },
      h('a', { href: '#/portal', class: 'pt-brand', onclick: () => { filter.cat = 'all'; filter.q = ''; } },
        h('span', { class: 'pt-logo' }, h('img', { src: '/logo.png', alt: 'جمعية نوى للثقافة والفنون' })),
        h('b', null, TITLE),
        h('small', null, 'كل أنظمة جمعية نوى للثقافة والفنون وأدواتها في مكان واحد')),
      nav,
      h('div', { class: 'pt-side-foot' },
        canManage ? h('a', { class: 'pt-sbtn gold', href: '#/portal/manage', onclick: () => { openNewEditor = true; } }, icon('plus'), 'إضافة أداة') : null,
        canManage ? h('a', { class: 'pt-sbtn', href: '#/portal/manage' }, icon('sliders'), 'إدارة البوابة') : null,
        h('div', { class: 'pt-user' },
          withPhoto(h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(me)), me.photo),
          h('span', null, h('b', null, me.employeeName || me.email), h('small', null, ROLE_LABEL[me.role] || me.role))),
        h('div', { class: 'pt-user-act' },
          h('a', { class: 'pt-sbtn', href: '#/account' }, icon('key'), 'حسابي'),
          h('button', { type: 'button', class: 'pt-sbtn', onclick: () => onSignOut() }, icon('out'), 'تسجيل الخروج')))),
    h('div', { class: 'pt-body' },
      h('div', { class: 'pt-top' }, h('h1', null, star(), h('span', { id: 'ptTitle' }, title)), h('div', { class: 'pt-top-tools' }, search, themeBtn)),
      h('div', { class: 'pt-band', 'aria-hidden': 'true' }),
      main));
  clear(root).append(shell);
  return main;
}

async function load(main) {
  try {
    return await get('/api/portal');
  } catch (e) {
    clear(main).append(h('div', { class: 'notice notice-err', role: 'alert' }, e.message || 'تعذّر تحميل البوابة'));
    return null;
  }
}

function openBtn(app) {
  if (app.kind === 'group') return h('a', { class: 'pt-btn', href: app.url }, 'فتح الصفحة', icon('arrow-left'));
  if (app.kind === 'internal') return h('a', { class: 'pt-btn', href: app.url }, 'فتح', icon('arrow-left'));
  return h('a', { class: 'pt-btn', href: app.url, target: '_blank', rel: 'noopener noreferrer' }, 'فتح', icon('share'), h('span', { class: 'sr-only' }, ' (يفتح في تبويب جديد)'));
}

// ما ينتظر المستخدم في طلب الشراء: يُطلب مرة لكل عرض صفحة (قيمة واحدة مشتركة لدقيقة)
let inboxP = null, inboxAt = 0;
export function inbox() {
  if (!inboxP || Date.now() - inboxAt > 60000) { inboxAt = Date.now(); inboxP = get('/api/po-inbox').catch(() => null); }
  return inboxP;
}
export const resetInbox = () => { inboxP = null; };

function toolCard(app) {
  const where = app.kind === 'internal' ? 'داخل البوابة' : app.kind === 'group' ? `${app.links?.length || 0} روابط` : hostOf(app.url);
  return h('li', { class: 'pt-tool' },
    h('div', { class: 'pt-tool-head' },
      h('span', { class: 'pt-mono', 'aria-hidden': 'true' }, app.name.trim()[0] || '؟'),
      h('div', null, h('h3', null, app.name), h('span', { class: `pt-pill st-${app.status}` }, STATUS[app.status] || ''))),
    app.desc ? h('p', null, app.desc) : null,
    String(app.url || '').startsWith('#/po') ? h('div', { class: 'pt-tool-alert', hidden: true, 'data-po-alert': '1' }) : null,
    h('div', { class: 'pt-tool-foot' }, openBtn(app), h('span', { class: 'pt-where', dir: app.kind === 'external' ? 'ltr' : null }, where)));
}

// ---------------------------------------------------------------- الصفحة الرئيسية
export async function renderPortal(root, me, { onSignOut }) {
  document.title = TITLE;
  let data = null;
  const draw = () => {
    if (!data) return;
    const apps = data.apps.filter((a) => a.active !== false);
    const q = filter.q.trim().toLowerCase();
    const shown = apps.filter((a) => (filter.cat === 'all' || a.category === filter.cat) && (!q || `${a.name} ${a.desc} ${(a.links || []).map((l) => l.name).join(' ')}`.toLowerCase().includes(q)));
    root.querySelectorAll('.pt-nav button').forEach((b, i) => {
      const id = i === 0 ? 'all' : data.categories.filter(([c]) => apps.some((a) => a.category === c))[i - 1]?.[0];
      b.setAttribute('aria-pressed', String(filter.cat === id));
    });
    const catName = Object.fromEntries(data.categories);
    root.querySelector('#ptTitle').textContent = filter.cat === 'all' ? 'الأدوات والأنظمة' : catName[filter.cat];
    const used = new Set(apps.map((a) => a.category));
    clear(main).append(
      h('div', { class: 'pt-kpis' },
        h('div', { class: 'pt-kpi' }, h('b', null, apps.length), h('span', null, 'نظام وأداة متاحة لك')),
        h('div', { class: 'pt-kpi' }, h('b', null, used.size), h('span', null, 'قسم رئيسي')),
        h('div', { class: 'pt-kpi' }, h('b', null, apps.filter((a) => a.kind === 'internal').length), h('span', null, 'تعمل داخل البوابة')),
        h('div', { class: 'pt-kpi' }, h('b', null, apps.filter((a) => a.status === 'dev').length), h('span', null, 'قيد التطوير'))),
      shown.length ? data.categories.map(([id, label]) => {
        const g = shown.filter((a) => a.category === id);
        if (!g.length) return null;
        return h('section', { class: `pt-panel cat-${id}` }, h('h2', null, star(), label, h('small', null, g.length)), h('ul', { class: 'pt-grid plain' }, g.map(toolCard)));
      }) : h('p', { class: 'empty' }, apps.length ? 'لا توجد نتائج مطابقة. جرّب كلمة أخرى أو اختر «الكل».' : 'لا توجد أنظمة متاحة لك بعد. راجع مسؤول النظام.'));
  };
  let main = frame(root, me, { title: 'الأدوات والأنظمة', canManage: false, onSignOut, onCat: draw });
  data = await load(main);
  if (!data) return;
  main = frame(root, me, { title: 'الأدوات والأنظمة', canManage: data.canManage, data, onSignOut, onCat: draw });
  draw();
  // تنبيه على بطاقة طلب الشراء بما ينتظر المستخدم
  inbox().then((x) => {
    if (!x?.total) return;
    const parts = [x.pending ? `${x.pending} طلب شراء بانتظار اعتمادك` : '', x.returned ? `${x.returned} طلب أُرجع إليك` : '', x.budgets ? `${x.budgets} موازنة بانتظارك` : ''].filter(Boolean);
    root.querySelectorAll('[data-po-alert]').forEach((el) => { el.hidden = false; clear(el).append(h('b', { class: 'pt-badge' }, String(x.total)), ` ${parts.join(' · ')}`); });
  });
}

// ---------------------------------------------------------------- صفحة بطاقة المجموعة
export async function renderPortalGroup(root, me, { onSignOut, id }) {
  let main = frame(root, me, { title: '…', canManage: false, onSignOut });
  const data = await load(main);
  if (!data) return;
  const app = data.apps.find((a) => a.id === id && a.kind === 'group' && a.active !== false);
  if (!app) { location.replace('#/portal'); return; }
  document.title = `${app.name} — ${TITLE}`;
  main = frame(root, me, { title: app.name, canManage: data.canManage, data, onSignOut });
  clear(main).append(
    h('div', { class: 'pt-crumb' }, h('a', { href: '#/portal' }, 'البوابة'), ' / ', h('span', null, app.name)),
    app.desc ? h('p', { class: 'pt-lead' }, app.desc) : null,
    h('section', { class: `pt-panel cat-${app.category}` },
      h('h2', null, star(), app.name, h('small', null, app.links.length)),
      app.links.length
        ? h('ul', { class: 'pt-grid plain' }, app.links.map((l) => h('li', { class: 'pt-tool' },
          h('div', { class: 'pt-tool-head' }, h('span', { class: 'pt-mono', 'aria-hidden': 'true' }, l.name.trim()[0] || '؟'), h('div', null, h('h3', null, l.name))),
          l.desc ? h('p', null, l.desc) : null,
          h('div', { class: 'pt-tool-foot' },
            h('a', { class: 'pt-btn', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, 'فتح', icon('share'), h('span', { class: 'sr-only' }, ' (يفتح في تبويب جديد)')),
            h('span', { class: 'pt-where', dir: 'ltr' }, hostOf(l.url))))))
        : h('p', { class: 'empty' }, 'لا روابط بعد.')),
    data.canManage ? h('p', { class: 'muted small' }, 'لإضافة صفحة جديدة إلى هذه البطاقة: «إدارة البوابة» ثم «تعديل» على البطاقة.') : null);
}

// ---------------------------------------------------------------- فتح «نسيج» بتذكرة دخول (لا دخول ثانٍ)
// أيقونات محتوى نسيج تتعاقب أثناء الفتح (رسم خطي داخل الصفحة: لا صور ولا طلبات إضافية، أقل من 2 كيلوبايت)
const NJ_ICONS = [
  ['الجلسات', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h3M8 17h6"/>'],
  ['كشوفات الحضور', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11l2 2 4-4M9 17h6"/>'],
  ['المستفيدون', '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.9.3 5 2.7 5 5.8"/>'],
  ['لوحة القيادة', '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'],
  ['الاستبيانات', '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'],
  ['التقارير', '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 12v6M9 15l3 3 3-3"/>'],
];
function njStage() {
  const stage = h('div', { class: 'nj-stage', 'aria-hidden': 'true' });
  stage.innerHTML = NJ_ICONS.map(([label, path]) => `<div class="nj-s"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg><span>${label}</span></div>`).join('');
  return stage;
}

export async function renderNaseejGo(root, me, { onSignOut }) {
  // شاشة الانتقال: أيقونات ما في نسيج تظهر واحدة بعد أخرى حتى يكتمل الفتح، ثم يفتح نسيج مباشرة بلا شاشة افتتاحية ثانية.
  document.title = `نسيج — ${TITLE}`;
  document.querySelector('.nj-go')?.remove();
  const msg = h('div', { class: 'nj-msg', role: 'status', 'aria-live': 'polite' }, 'نفتح نسيج…');
  const box = h('div', { class: 'nj-in' }, njStage(), h('div', { class: 'nj-name' }, 'نَسيج'), msg);
  const ov = h('div', { class: 'nj-go' }, box);
  document.body.append(ov);
  // الرجوع من نسيج بزر «رجوع» يعيد الصفحة من الذاكرة: نزيل الشاشة ونعود إلى البطاقات
  window.addEventListener('pageshow', (e) => { if (e.persisted) { ov.remove(); if (location.hash === '#/naseej') location.replace('#/portal'); } }, { once: true });
  const slow = setTimeout(() => { msg.textContent = 'الاتصال بطيء قليلًا… لحظات'; }, 7000);
  try {
    const { url } = await get('/api/naseej/go');
    location.assign(url);
  } catch (e) {
    clearTimeout(slow);
    ov.classList.add('err');
    msg.textContent = e.message || 'تعذّر فتح نسيج';
    box.append(h('div', { class: 'nj-btns' },
      me.role === 'admin' ? h('a', { class: 'nj-btn', href: '#/naseej-access', onclick: () => ov.remove() }, 'صلاحيات نسيج') : null,
      h('a', { class: 'nj-btn', href: '#/portal', onclick: () => ov.remove() }, 'العودة إلى البوابة')));
    location.replace('#/portal'); // تبقى البطاقات خلف الرسالة
  }
}

// ---------------------------------------------------------------- إدارة البوابة (المسؤول)
const words = (v) => v.split(/[\s,،;]+/).map((s) => s.trim()).filter(Boolean);
const linksToText = (ls) => (ls || []).map((l) => [l.name, l.url, l.desc].filter(Boolean).join(' | ')).join('\n');
function textToLinks(t) {
  return t.split('\n').map((s) => s.trim()).filter(Boolean).map((line) => {
    const [name, url, ...rest] = line.split('|').map((x) => x.trim());
    return { name, url, desc: rest.join(' | ') };
  });
}

export async function renderPortalAdmin(root, me, { onSignOut }) {
  document.title = `إدارة البوابة — ${TITLE}`;
  let main = frame(root, me, { title: 'إدارة البوابة', canManage: true, onSignOut });
  const state = await load(main);
  if (!state) return;
  if (!state.canManage) { location.replace('#/portal'); return; }
  main = frame(root, me, { title: 'إدارة البوابة', canManage: true, data: state, onSignOut });

  async function save(next, ok) {
    const r = await put('/api/portal', { apps: next });
    state.apps = r.apps;
    toast(ok);
    draw();
  }

  function editor(existing) {
    const isHr = existing?.id === 'hr';
    const name = h('input', { required: true, maxlength: 120, value: existing?.name ?? '' });
    const desc = h('textarea', { rows: 2, maxlength: 300 }, existing?.desc ?? '');
    const category = select(state.categories, existing?.category ?? 'hr');
    const kind = select([['external', 'نظام أو موقع خارجي (يفتح في تبويب جديد)'], ['internal', 'داخل البوابة (مسار يبدأ بـ #/)'], ['group', 'بطاقة مجموعة روابط (تفتح صفحة)']], existing?.kind ?? 'external', { disabled: isHr });
    const url = h('input', { dir: 'ltr', maxlength: 600, value: existing?.kind === 'group' ? '' : existing?.url ?? '', placeholder: 'https://', autocomplete: 'off', disabled: isHr });
    const links = h('textarea', { rows: 5, dir: 'auto', placeholder: 'فيسبوك | https://www.facebook.com/... | وصف قصير' }, linksToText(existing?.links));
    const urlField = field('الرابط', url, isHr ? 'نظام الشؤون الإدارية ثابت داخل البوابة' : 'عنوان https كامل، أو مسار داخلي مثل #/contracts');
    const linksField = h('div', { class: 'span-all' }, field('روابط البطاقة', links, 'رابط في كل سطر: الاسم | الرابط | وصف اختياري'));
    const sync = () => { const g = kind.value === 'group'; urlField.hidden = g; linksField.hidden = !g; };
    kind.addEventListener('change', sync);
    const status = select(Object.entries(STATUS), existing?.status ?? 'ready');
    const roleBoxes = ROLES.map(([r, label]) => h('label', { class: 'pt-check' }, h('input', { type: 'checkbox', value: r, checked: existing ? existing.roles.includes(r) : ['hr', 'director', 'admin'].includes(r) }), label));
    const allow = h('textarea', { rows: 2, dir: 'ltr', placeholder: 'name@nawaculture.org' }, (existing?.allow ?? []).join('\n'));
    const deny = h('textarea', { rows: 2, dir: 'ltr', placeholder: 'name@nawaculture.org' }, (existing?.deny ?? []).join('\n'));
    const active = h('input', { type: 'checkbox', checked: existing ? existing.active !== false : true, disabled: isHr });
    const err = h('div', { class: 'notice notice-err', hidden: true, role: 'alert' });

    const dlg = dialog({
      title: existing ? `تعديل: ${existing.name}` : 'إضافة نظام أو أداة',
      wide: true,
      content: h('form', { class: 'form-grid', onsubmit: async (e) => {
        e.preventDefault();
        const item = {
          id: existing?.id, name: name.value, desc: desc.value, category: category.value, kind: kind.value, url: url.value.trim(), status: status.value,
          links: kind.value === 'group' ? textToLinks(links.value) : [],
          roles: roleBoxes.map((l) => l.firstChild).filter((b) => b.checked).map((b) => b.value),
          allow: words(allow.value), deny: words(deny.value), active: active.checked,
        };
        const next = existing ? state.apps.map((a) => (a.id === existing.id ? item : a)) : [...state.apps, item];
        try {
          await save(next, existing ? 'حُفظ التعديل' : 'أُضيف إلى البوابة');
          dlg.close();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
        }
      } },
      field('الاسم', name), field('القسم الرئيسي', category),
      h('div', { class: 'span-all' }, field('وصف قصير', desc)),
      field('النوع', kind), urlField, linksField,
      field('الحالة', status),
      h('label', { class: 'pt-check' }, active, 'ظاهر في البوابة'),
      h('fieldset', { class: 'pt-roles span-all' }, h('legend', null, 'من يراه حسب الدور'), roleBoxes),
      field('إضافة أشخاص بالبريد', allow, 'يرونه حتى لو لم يشمل دورُهم ذلك. بريد في كل سطر.'),
      field('استبعاد أشخاص بالبريد', deny, 'لا يرونه أبداً حتى لو شمل دورُهم ذلك.'),
      h('div', { class: 'span-all' }, err),
      h('div', { class: 'dlg-actions span-all' },
        existing && !isHr ? h('button', { type: 'button', class: 'btn btn-danger-ghost', onclick: async () => {
          if (!(await confirmBox(`حذف «${existing.name}» من البوابة؟ لا يُحذف النظام أو الموقع نفسه.`, 'حذف', true))) return;
          try {
            await save(state.apps.filter((a) => a.id !== existing.id), 'حُذف من البوابة');
            dlg.close();
          } catch (ex) { toast(ex.message, 'err'); }
        } }, 'حذف') : null,
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'إلغاء'),
        h('button', { type: 'submit', class: 'btn btn-primary' }, 'حفظ'))),
    });
    sync();
  }

  async function move(i, d) {
    const next = [...state.apps];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    try { await save(next, 'حُفظ الترتيب'); } catch (ex) { toast(ex.message, 'err'); }
  }

  const body = h('div');
  function draw() {
    clear(body).append(state.categories.map(([cid, label]) => {
      const rows = state.apps.map((a, i) => [a, i]).filter(([a]) => a.category === cid);
      if (!rows.length) return null;
      return h('section', { class: `pt-panel cat-${cid}` }, h('h2', null, star(), label, h('small', null, rows.length)),
        h('ul', { class: 'pt-admin plain' }, rows.map(([a, i]) => h('li', { class: `pt-arow${a.active === false ? ' off' : ''}` },
          h('div', { class: 'pt-arow-main' },
            h('b', null, a.name, a.active === false ? h('small', null, ' (مخفي)') : null),
            h('span', { class: 'muted small' }, a.kind === 'internal' ? 'داخل البوابة' : a.kind === 'group' ? `بطاقة مجموعة · ${a.links.length} روابط` : hostOf(a.url)),
            h('span', { class: 'small' }, 'يراه: ', a.roles.length ? a.roles.map((r) => ROLE_LABEL[r]).join('، ') : 'لا أحد حسب الدور',
              a.allow.length ? ` · +${a.allow.length} بالاسم` : '', a.deny.length ? ` · −${a.deny.length} مستبعد` : '')),
          h('div', { class: 'pt-arow-act' },
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': `تقديم ${a.name}`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': `تأخير ${a.name}`, disabled: i === state.apps.length - 1, onclick: () => move(i, 1) }, '↓'),
            h('button', { type: 'button', class: 'btn btn-sm', onclick: () => editor(a) }, 'تعديل'))))));
    }));
  }
  draw();
  clear(main).append(
    h('div', { class: 'pt-admin-head' },
      h('p', { class: 'pt-lead' }, 'الأنظمة والأدوات التي تظهر في البوابة، ومن يرى كل واحد منها. الخادم يخفي عن كل مستخدم ما لا يحق له.'),
      h('div', { class: 'pt-head-act' },
        h('a', { class: 'btn', href: '#/portal' }, 'العودة إلى البوابة'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => editor(null) }, icon('plus'), 'إضافة نظام أو أداة'))),
    h('p', { class: 'notice notice-warn' }, 'البوابة تتحكم بما يظهر لكل موظف. الدخول إلى داخل الأنظمة الخارجية (مثل نسيج وأدوات claude.ai) يبقى حسب صلاحيات كل نظام نفسه.'),
    body);
  if (openNewEditor) { openNewEditor = false; editor(null); }
}
