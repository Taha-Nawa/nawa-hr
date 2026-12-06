// سجل المشاريع الموحّد: مصدر واحد لاسم المشروع في التوزيع والعقود ومزوّدي الخدمة والمتطوعين وطلبات الشراء.
// المراجعة: النظام يقترح الأسماء المتشابهة، والموارد البشرية أو المسؤول يقرّر الاسم المعتمد ويدمج فيه الباقي.
import { h, clear, dialog, field, toast, confirmBox, icon } from '../dom.js';
import { get, post, put, del } from '../api.js';

const DISMISS_KEY = 'nawa.projects.notDup';
const readDismissed = () => { try { return new Set(JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]')); } catch { return new Set(); } };
const saveDismissed = (s) => { try { localStorage.setItem(DISMISS_KEY, JSON.stringify([...s])); } catch { /* اختياري */ } };
const groupKey = (ids) => [...ids].sort((a, b) => a - b).join('-');

function usage(p) {
  const parts = [];
  if (p.employees) parts.push(`${p.employees} موظف${p.current ? ` (${p.current} حالياً)` : ''}`);
  if (p.contracts) parts.push(`${p.contracts} عقد`);
  if (p.providers) parts.push(`${p.providers} مزوّد خدمة`);
  if (p.volunteers) parts.push(`${p.volunteers} متطوع`);
  return parts.length ? parts.join(' · ') : 'غير مستخدم';
}
const total = (p) => p.employees + p.contracts + p.providers + p.volunteers;

function projectDialog({ p, onDone }) {
  const name = h('input', { type: 'text', maxlength: 200, required: true, value: p?.name || '', dir: 'auto' });
  const nameAr = h('input', { type: 'text', maxlength: 200, value: p?.name_ar || '' });
  const donor = h('input', { type: 'text', maxlength: 200, value: p?.donor || '', dir: 'auto' });
  const start = h('input', { type: 'date', value: p?.start_date || '' });
  const end = h('input', { type: 'date', value: p?.end_date || '' });
  const status = h('select', null, h('option', { value: 'active', selected: p?.status !== 'closed' }, 'نشط'), h('option', { value: 'closed', selected: p?.status === 'closed' }, 'مغلق'));
  const notes = h('textarea', { rows: 2, maxlength: 500 }, p?.notes || '');
  const err = h('div', { class: 'notice notice-err', hidden: true, role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, p ? 'حفظ' : 'إضافة المشروع');
  const form = h('form', { class: 'form-grid', onsubmit: async (e) => {
    e.preventDefault();
    err.hidden = true;
    submit.disabled = true;
    const body = { name: name.value, name_ar: nameAr.value, donor: donor.value, start_date: start.value, end_date: end.value, status: status.value, notes: notes.value };
    try {
      const r = p ? await put(`/api/projects/${p.id}`, body) : await post('/api/projects', body);
      dlg.close();
      toast(p ? 'حُفظ المشروع' : 'أُضيف المشروع');
      onDone(r.project);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      submit.disabled = false;
    }
  } },
  h('div', { class: 'span-all' }, field('الاسم المعتمد', name, 'يُكتب في توزيع الموظفين ويُطبع في التايم شيت. عند تغييره يبقى الاسم القديم اسماً بديلاً، ولا يتغير نص العقود والكشوف الصادرة.')),
  p?.aliases?.length ? h('div', { class: 'span-all small muted' }, h('b', null, 'الأسماء البديلة: '), p.aliases.join(' · ')) : null,
  field('الاسم بالعربية', nameAr), field('الجهة الممولة', donor),
  field('تاريخ البداية', start), field('تاريخ النهاية', end),
  field('الحالة', status, 'المغلق يبقى في السجلات القديمة ولا يظهر عند اختيار مشروع جديد'),
  h('div', { class: 'span-all' }, field('ملاحظات', notes)),
  h('div', { class: 'span-all' }, err),
  h('div', { class: 'dlg-actions span-all' },
    p && total(p) === 0 ? h('button', { type: 'button', class: 'btn btn-danger-ghost', onclick: async () => {
      if (!(await confirmBox(`حذف «${p.name}»؟ المشروع غير مستخدم في أي سجل.`, 'حذف', true))) return;
      try { await del(`/api/projects/${p.id}`); dlg.close(); toast('حُذف المشروع'); onDone(); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    } }, 'حذف') : null,
    h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'إلغاء'), submit));
  const dlg = dialog({ title: p ? `تعديل ${p.name}` : 'مشروع جديد', content: form, wide: true });
}

/** نافذة الدمج: اختيار الاسم المعتمد من مجموعة، ثم الدمج بعد تأكيد صريح. */
function mergeDialog({ items, onDone }) {
  let into = [...items].sort((a, b) => b.employees - a.employees || total(b) - total(a))[0].id;
  const err = h('div', { class: 'notice notice-err', hidden: true, role: 'alert' });
  const list = h('div', { class: 'prj-merge' });
  function draw() {
    clear(list).append(...items.map((p) => h('label', { class: `prj-opt${p.id === into ? ' on' : ''}` },
      h('input', { type: 'radio', name: 'into', checked: p.id === into, onchange: () => { into = p.id; draw(); } }),
      h('span', { class: 'prj-opt-main' }, h('b', { dir: 'auto' }, p.name), p.name_ar ? h('span', { class: 'muted' }, ` — ${p.name_ar}`) : null),
      h('span', { class: 'small muted' }, usage(p)))));
  }
  draw();
  const dlg = dialog({ title: 'دمج مشاريع مكررة', wide: true, content: h('div', null,
    h('p', null, 'اختر الاسم الذي يُعتمد. هو الذي يُكتب في توزيع الموظفين ويُطبع في التايم شيت، لذلك يُفضَّل الاسم الرسمي كما في اتفاقية الممول.'),
    h('p', { class: 'small muted' }, 'الأسماء الأخرى لا تُحذف من الوثائق: تبقى «أسماء بديلة» للمشروع نفسه، فالعقود الموقّعة وكشوف المتطوعين ومزوّدي الخدمة تُطبع كما كُتبت. إن كان أحدها عربياً ولم يكن للمشروع اسم عربي، يصبح اسمه العربي.'),
    list, err,
    h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'إلغاء'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        const target = items.find((p) => p.id === into);
        const others = items.filter((p) => p.id !== into);
        if (!(await confirmBox(`دمج ${others.map((p) => `«${p.name}»`).join('، ')} في «${target.name}»؟ لا يمكن التراجع عن الدمج تلقائياً، لكنه يُسجَّل في سجل التدقيق.`, 'دمج'))) return;
        try {
          await post('/api/projects/merge', { into, from: others.map((p) => p.id) });
          dlg.close();
          toast('تم الدمج');
          onDone();
        } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      } }, 'دمج في الاسم المختار'))) });
}

const num = (n) => new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 2 }).format(n || 0);
const donorShort = (d) => (d ? (d.match(/\(([A-Za-z]{2,10})\)/)?.[1] || d) : '');

export default async function render() {
  let data = { projects: [], similar: [], canManage: false };
  let q = '';
  let st = 'active';
  const picked = new Set();
  const dismissed = readDismissed();

  const head = h('header', { class: 'pl-head' });
  const kpis = h('div', { class: 'pj-kpis' });
  const review = h('section', { class: 'pl-review' });
  const tools = h('div', { class: 'pl-tools' });
  const grid = h('div', { class: 'pl-grid' });

  const byId = () => new Map(data.projects.map((p) => [p.id, p]));

  function drawHead() {
    head.replaceChildren(
      h('div', null, h('h1', null, 'المشاريع'),
        h('p', { class: 'sub' }, 'سجل واحد لكل مشاريع النوى: منه يُختار في توزيع الموظفين، وعليه تُبنى الموازنات وطلبات الشراء.')),
      data.canManage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => projectDialog({ onDone: load }) }, icon('plus'), 'مشروع جديد') : null);
    const act = data.projects.filter((p) => p.status === 'active');
    const people = act.reduce((s, p) => s + p.current, 0);
    const fte = act.reduce((s, p) => s + p.fte, 0);
    const stale = data.projects.reduce((s, p) => s + p.stale, 0);
    clear(kpis).append(
      h('div', { class: 'pj-kpi red' }, h('span', { class: 'pj-kpi-l' }, 'المشاريع النشطة'), h('b', { class: 'pj-kpi-v' }, String(act.length)), h('span', { class: 'pj-kpi-h' }, `من أصل ${data.projects.length} في السجل`)),
      h('div', { class: 'pj-kpi gold' }, h('span', { class: 'pj-kpi-l' }, 'التحميل الفعلي على المشاريع'), h('b', { class: 'pj-kpi-v' }, num(fte)), h('span', { class: 'pj-kpi-h' }, 'مجموع نسب الموظفين الحاليين: ما يعادل موظفين بدوام كامل')),
      h('div', { class: 'pj-kpi' }, h('span', { class: 'pj-kpi-l' }, 'العقود السارية'), h('b', { class: 'pj-kpi-v' }, String(act.reduce((s, p) => s + p.contractsLive, 0))), h('span', { class: 'pj-kpi-h' }, 'على المشاريع النشطة')),
      stale ? h('div', { class: 'pj-kpi warn' }, h('span', { class: 'pj-kpi-l' }, 'توزيعات تحتاج إغلاقاً'), h('b', { class: 'pj-kpi-v' }, String(stale)), h('span', { class: 'pj-kpi-h' }, 'لموظفين انتهت خدمتهم')) : null);
  }

  function drawReview() {
    const map = byId();
    const groups = data.similar.filter((g) => !dismissed.has(groupKey(g)));
    review.hidden = !groups.length;
    if (!groups.length) return;
    clear(review).append(
      h('div', { class: 'pl-review-h' }, h('b', null, `أسماء متشابهة تحتاج مراجعتك (${groups.length})`),
        h('span', { class: 'small muted' }, 'النظام يقترح فقط ولا يدمج شيئاً وحده.')),
      h('ul', { class: 'prj-groups' }, groups.map((g) => {
        const items = g.map((id) => map.get(id)).filter(Boolean);
        return h('li', { class: 'prj-group' },
          h('div', { class: 'prj-names' }, items.map((p) => h('span', { class: 'chip', dir: 'auto', title: usage(p) }, p.name))),
          data.canManage ? h('div', { class: 'prj-acts' },
            h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: () => mergeDialog({ items, onDone: load }) }, 'مراجعة ودمج'),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => { dismissed.add(groupKey(g)); saveDismissed(dismissed); drawReview(); } }, 'ليست مكررة')) : null);
      })));
  }

  const matches = (p) => !q || [p.name, p.name_ar, p.donor, ...(p.aliases || [])].some((x) => x && x.toLowerCase().includes(q.toLowerCase()));
  const visible = () => data.projects.filter((p) => (st === 'all' || p.status === st) && matches(p))
    .sort((a, b) => b.current - a.current || total(b) - total(a) || a.name.localeCompare(b.name));

  function drawTools() {
    const n = (v) => data.projects.filter((p) => (v === 'all' || p.status === v) && matches(p)).length;
    tools.replaceChildren(...[
      h('div', { class: 'pl-search' }, icon('search'), h('input', { type: 'search', placeholder: 'ابحث باسم المشروع أو الممول أو أي اسم يظهر في العقود', 'aria-label': 'بحث', value: q,
        oninput: (e) => { q = e.target.value.trim(); drawTools(); drawGrid(); const i = tools.querySelector('input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } })),
      h('div', { class: 'pj-pills', role: 'group' }, [['active', 'النشطة'], ['closed', 'المغلقة'], ['all', 'الكل']].map(([v, t]) => h('button', {
        type: 'button', class: `pj-pill${st === v ? ' on' : ''}`, 'aria-pressed': String(st === v), onclick: () => { st = v; drawTools(); drawGrid(); },
      }, t, h('span', { class: 'pj-pill-n' }, String(n(v)))))),
      data.canManage && picked.size ? h('div', { class: 'pl-picked' }, h('span', null, `محدد: ${picked.size}`),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: picked.size < 2, onclick: () => {
          const map = byId();
          mergeDialog({ items: [...picked].map((id) => map.get(id)).filter(Boolean), onDone: () => { picked.clear(); load(); } });
        } }, 'دمج المحدد'),
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => { picked.clear(); drawTools(); drawGrid(); } }, 'إلغاء التحديد')) : null].filter(Boolean));
  }

  function stat(label, value, href) {
    const inner = [h('b', null, value), h('span', null, label)];
    return href ? h('a', { class: 'pl-stat', href }, ...inner) : h('div', { class: 'pl-stat' }, ...inner);
  }

  function card(p) {
    const href = `#/projects/${p.id}`;
    const sel = picked.has(p.id);
    return h('article', { class: `pl-card${p.status === 'closed' ? ' closed' : ''}${sel ? ' picked' : ''}` },
      h('div', { class: 'pl-card-top' },
        p.donor ? h('span', { class: 'pj-donor', dir: 'auto', title: p.donor }, donorShort(p.donor)) : h('span', { class: 'pl-nodonor' }, 'الممول غير محدد'),
        h('span', { class: `pj-badge ${p.status === 'active' ? 'live' : 'off'}` }, p.status === 'active' ? 'نشط' : 'مغلق'),
        data.canManage ? h('label', { class: 'pl-pick', title: 'تحديد للدمج' }, h('input', { type: 'checkbox', checked: sel, 'aria-label': `تحديد ${p.name} للدمج`,
          onchange: (e) => { if (e.target.checked) picked.add(p.id); else picked.delete(p.id); drawTools(); drawGrid(); } })) : null),
      h('a', { class: 'pl-title', href, dir: 'auto' }, p.name_ar || p.name),
      p.name_ar ? h('p', { class: 'pl-en', dir: 'ltr', lang: 'en', title: p.name }, p.name) : null,
      h('div', { class: 'pl-stats' },
        stat('موظف حالياً', String(p.current), href),
        stat('التحميل الفعلي', num(p.fte), href),
        stat('عقد ساري', String(p.contractsLive), data.canContracts ? `${href}/con` : null),
        stat('مزوّد خدمة فعّال', String(p.providersLive), `${href}/prov`)),
      p.stale ? h('div', { class: 'pj-warn pl-warn' }, `${p.stale} توزيع مفتوح لموظف انتهت خدمته`) : null,
      h('div', { class: 'pl-foot' },
        h('span', { class: 'small muted' }, p.start_date || p.end_date ? `${p.start_date || '…'} ← ${p.end_date || '…'}` : 'مدة المشروع غير محددة',
          p.aliases?.length ? ` · ${p.aliases.length} ${p.aliases.length === 1 ? 'اسم بديل' : 'أسماء بديلة'}` : ''),
        h('div', { class: 'pl-acts' },
          data.canManage ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => projectDialog({ p, onDone: load }) }, 'تعديل') : null,
          h('a', { class: 'btn btn-sm', href }, 'التفاصيل'))));
  }

  function drawGrid() {
    const rows = visible();
    clear(grid).append(...(rows.length ? rows.map(card) : [h('div', { class: 'pj-empty' }, q ? 'لا مشاريع تطابق البحث.' : 'لا مشاريع في هذا التصنيف.')]));
  }

  async function load() {
    try {
      data = await get('/api/projects');
    } catch (e) {
      clear(grid).append(h('div', { class: 'notice notice-err' }, e.message));
      return;
    }
    const ids = new Set(data.projects.map((p) => p.id));
    for (const id of picked) if (!ids.has(id)) picked.delete(id);
    drawHead();
    drawReview();
    drawTools();
    drawGrid();
  }

  const page = h('div', { class: 'page pj' }, head, kpis, review, tools, grid);
  await load();
  return page;
}
