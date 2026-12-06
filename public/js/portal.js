// «بوابة النوى الرقمية»: الصفحة الأولى بعد الدخول. بطاقات الأنظمة والأدوات التي يحق للمستخدم رؤيتها
// (الخادم يفلتر)، وشاشة «إدارة البوابة» للمسؤول. نظام الشؤون الإدارية تطبيق داخلي فيها (#/today).
import { h, clear, dialog, field, select, toast, confirmBox, icon } from './dom.js';
import { get, put } from './api.js';
import { withPhoto } from './avatar.js';

const ROLES = [['employee', 'موظف'], ['manager', 'مدير مباشر'], ['hr', 'موارد بشرية'], ['director', 'مدير عام'], ['admin', 'مسؤول النظام']];
const ROLE_LABEL = Object.fromEntries(ROLES);
const STATUS = { ready: 'جاهز', dev: 'قيد التطوير', doc: 'وثيقة أو دليل' };
const TITLE = 'بوابة النوى الرقمية';

let filter = { q: '', cat: 'all' };

const initial = (me) => ((me.employeeName || me.email || '؟').trim()[0] || '؟').toUpperCase();
const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };

function header(me, { manage, onSignOut }) {
  return h('header', { class: 'pt-head' },
    h('a', { href: '#/portal', class: 'pt-brand', title: TITLE },
      h('span', { class: 'pt-logo' }, h('img', { src: '/logo.png', alt: 'جمعية نوى للثقافة والفنون' })),
      h('span', null, h('b', null, TITLE), h('small', null, 'جمعية نوى للثقافة والفنون'))),
    h('div', { class: 'pt-user' },
      withPhoto(h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(me)), me.photo),
      h('span', { class: 'pt-who' }, h('b', null, me.employeeName || me.email), h('small', null, ROLE_LABEL[me.role] || me.role))),
    h('nav', { class: 'pt-actions', 'aria-label': 'حسابي' },
      manage ? h('a', { class: 'btn btn-sm', href: '#/portal/manage' }, icon('sliders'), 'إدارة البوابة') : null,
      h('a', { class: 'btn btn-sm', href: '#/account' }, icon('key'), 'حسابي والأمان'),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: () => onSignOut() }, icon('out'), 'تسجيل الخروج')));
}

function appCard(app) {
  const internal = app.kind === 'internal';
  const attrs = internal ? { href: app.url } : { href: app.url, target: '_blank', rel: 'noopener noreferrer' };
  return h('li', { class: `pt-card cat-${app.category}` },
    h('a', { class: 'pt-card-link', ...attrs },
      h('span', { class: 'pt-mono', 'aria-hidden': 'true' }, app.name.trim()[0] || '؟'),
      h('span', { class: 'pt-card-body' },
        h('b', null, app.name),
        app.desc ? h('span', { class: 'pt-desc' }, app.desc) : null,
        h('span', { class: 'pt-meta' },
          h('span', { class: `pt-pill st-${app.status}` }, STATUS[app.status] || ''),
          internal ? h('span', { class: 'pt-host' }, 'داخل البوابة') : h('span', { class: 'pt-host', dir: 'ltr' }, hostOf(app.url), h('span', { class: 'sr-only' }, ' (يفتح في تبويب جديد)'))))));
}

/** الصفحة الرئيسية للبوابة */
export async function renderPortal(root, me, { onSignOut }) {
  document.title = TITLE;
  const view = h('main', { class: 'pt-main', id: 'view', tabindex: '-1' }, h('p', { class: 'loading' }, 'جارٍ التحميل…'));
  clear(root).append(h('div', { class: 'pt' }, header(me, { manage: false, onSignOut }), view));
  let data;
  try {
    data = await get('/api/portal');
  } catch (e) {
    clear(view).append(h('div', { class: 'notice notice-err', role: 'alert' }, e.message || 'تعذّر تحميل البوابة'));
    return;
  }
  if (data.canManage) root.querySelector('.pt-head').replaceWith(header(me, { manage: true, onSignOut }));
  const cats = data.categories;
  const apps = data.apps.filter((a) => a.active !== false);

  const search = h('input', { type: 'search', class: 'pt-search', placeholder: 'ابحث عن نظام أو أداة', 'aria-label': 'بحث في البوابة', value: filter.q, oninput: (e) => { filter.q = e.target.value; draw(); } });
  const chips = h('div', { class: 'pt-chips', role: 'group', 'aria-label': 'التصنيفات' });
  const list = h('div', { class: 'pt-groups' });

  function draw() {
    const q = filter.q.trim().toLowerCase();
    const inCat = (a) => filter.cat === 'all' || a.category === filter.cat;
    const hit = (a) => !q || `${a.name} ${a.desc}`.toLowerCase().includes(q);
    clear(chips).append(
      [['all', 'الكل'], ...cats].map(([id, label]) => {
        const n = id === 'all' ? apps.length : apps.filter((a) => a.category === id).length;
        if (!n && id !== 'all') return null;
        return h('button', { type: 'button', class: 'pt-chip', 'aria-pressed': String(filter.cat === id), onclick: () => { filter.cat = id; draw(); } }, label, h('small', null, n));
      }));
    const shown = apps.filter((a) => inCat(a) && hit(a));
    clear(list).append(shown.length ? cats.map(([id, label]) => {
      const g = shown.filter((a) => a.category === id);
      if (!g.length) return null;
      return h('section', { class: `pt-group cat-${id}` }, h('h2', null, label, h('small', null, g.length)), h('ul', { class: 'pt-grid plain' }, g.map(appCard)));
    }) : h('p', { class: 'empty' }, apps.length ? 'لا توجد نتائج مطابقة. جرّب كلمة أخرى أو اختر «الكل».' : 'لا توجد أنظمة متاحة لك بعد. راجع مسؤول النظام.'));
  }
  draw();
  clear(view).append(
    h('div', { class: 'pt-hello' }, h('h1', null, `أهلاً ${(me.employeeName || '').split(' ')[0] || ''}`.trim()), h('p', { class: 'sub' }, 'كل أنظمة نوى وأدواتها المتاحة لك في مكان واحد.')),
    h('div', { class: 'pt-tools' }, search), chips, list);
}

// ---------------------------------------------------------------- إدارة البوابة (المسؤول)
const lines = (v) => v.split(/[\s,،;]+/).map((s) => s.trim()).filter(Boolean);

export async function renderPortalAdmin(root, me, { onSignOut }) {
  document.title = `إدارة البوابة — ${TITLE}`;
  const view = h('main', { class: 'pt-main', id: 'view', tabindex: '-1' }, h('p', { class: 'loading' }, 'جارٍ التحميل…'));
  clear(root).append(h('div', { class: 'pt' }, header(me, { manage: true, onSignOut }), view));
  let state;
  try {
    state = await get('/api/portal');
  } catch (e) {
    clear(view).append(h('div', { class: 'notice notice-err', role: 'alert' }, e.message));
    return;
  }
  if (!state.canManage) { location.replace('#/portal'); return; }
  const catLabel = Object.fromEntries(state.categories);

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
    const category = select(state.categories, existing?.category ?? 'proj');
    const kind = select([['external', 'رابط خارجي (يفتح في تبويب جديد)'], ['internal', 'داخل البوابة (مسار يبدأ بـ #/)']], existing?.kind ?? 'external', { disabled: isHr });
    const url = h('input', { required: true, dir: 'ltr', maxlength: 600, value: existing?.url ?? '', placeholder: 'https://', autocomplete: 'off', disabled: isHr });
    const status = select(Object.entries(STATUS), existing?.status ?? 'ready');
    const roleBoxes = ROLES.map(([r, label]) => {
      const box = h('input', { type: 'checkbox', value: r, checked: existing ? existing.roles.includes(r) : ['hr', 'director', 'admin'].includes(r) });
      return h('label', { class: 'pt-check' }, box, label);
    });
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
          roles: roleBoxes.map((l) => l.firstChild).filter((b) => b.checked).map((b) => b.value),
          allow: lines(allow.value), deny: lines(deny.value), active: active.checked,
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
      field('الاسم', name), field('التصنيف', category),
      h('div', { class: 'span-all' }, field('وصف قصير', desc)),
      field('النوع', kind), field('الرابط', url, isHr ? 'نظام الشؤون الإدارية ثابت داخل البوابة' : 'عنوان https كامل، أو مسار داخلي مثل #/contracts'),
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
    clear(body).append(h('ul', { class: 'pt-admin plain' }, state.apps.map((a, i) => h('li', { class: `pt-arow cat-${a.category}${a.active === false ? ' off' : ''}` },
      h('div', { class: 'pt-arow-main' },
        h('b', null, a.name, a.active === false ? h('small', null, ' (مخفي)') : null),
        h('span', { class: 'muted small' }, `${catLabel[a.category]} · ${a.kind === 'internal' ? 'داخل البوابة' : hostOf(a.url)}`),
        h('span', { class: 'small' }, 'يراه: ', a.roles.length ? a.roles.map((r) => ROLE_LABEL[r]).join('، ') : 'لا أحد حسب الدور',
          a.allow.length ? ` · +${a.allow.length} بالاسم` : '', a.deny.length ? ` · −${a.deny.length} مستبعد` : '')),
      h('div', { class: 'pt-arow-act' },
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': `تقديم ${a.name}`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-label': `تأخير ${a.name}`, disabled: i === state.apps.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => editor(a) }, 'تعديل'))))));
  }
  draw();
  clear(view).append(
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'إدارة البوابة'), h('p', { class: 'sub' }, 'الأنظمة والأدوات التي تظهر في البوابة، ومن يرى كل واحد منها. الخادم يخفي عن كل مستخدم ما لا يحق له.')),
      h('div', { class: 'pt-head-act' },
        h('a', { class: 'btn', href: '#/portal' }, icon('arrow-left'), 'العودة إلى البوابة'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => editor(null) }, icon('plus'), 'إضافة نظام أو أداة'))),
    h('p', { class: 'notice notice-warn' }, 'البوابة تتحكم بما يظهر لكل موظف. الدخول إلى داخل الأنظمة الخارجية (مثل نسيج وأدوات claude.ai) يبقى حسب صلاحيات كل نظام نفسه.'),
    body);
}
