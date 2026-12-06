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

export default async function render() {
  let data = { projects: [], similar: [], canManage: false };
  let q = '';
  let st = 'active';
  const picked = new Set();
  const dismissed = readDismissed();

  const head = h('header', { class: 'page-head' });
  const review = h('section', { class: 'card prj-review' });
  const tools = h('div', { class: 'tools' });
  const box = h('div', { class: 'table-wrap' });

  const byId = () => new Map(data.projects.map((p) => [p.id, p]));

  function drawHead() {
    head.replaceChildren(
      h('div', null, h('h1', null, 'المشاريع'),
        h('p', { class: 'sub' }, 'سجل واحد لكل مشاريع النوى: يُختار منه في توزيع الموظفين، وتُبنى عليه الموازنات وطلبات الشراء.')),
      data.canManage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => projectDialog({ onDone: load }) }, icon('plus'), 'مشروع جديد') : null);
  }

  function drawReview() {
    const map = byId();
    const groups = data.similar.filter((g) => !dismissed.has(groupKey(g)));
    review.hidden = !groups.length;
    if (!groups.length) return;
    clear(review).append(
      h('h2', null, `أسماء متشابهة تحتاج مراجعتك (${groups.length})`),
      h('p', { class: 'small muted' }, 'النظام يقترح فقط ولا يدمج شيئاً وحده. إن كانت المجموعة مشروعاً واحداً كُتب بطرق مختلفة فادمجها، وإن كانت مشاريع مختلفة فعلاً اضغط «ليست مكررة».'),
      h('ul', { class: 'prj-groups' }, groups.map((g) => {
        const items = g.map((id) => map.get(id)).filter(Boolean);
        return h('li', { class: 'prj-group' },
          h('div', { class: 'prj-names' }, items.map((p) => h('span', { class: 'chip', dir: 'auto', title: usage(p) }, p.name, h('small', null, ` (${total(p)})`)))),
          data.canManage ? h('div', { class: 'prj-acts' },
            h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: () => mergeDialog({ items, onDone: load }) }, 'مراجعة ودمج'),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => { dismissed.add(groupKey(g)); saveDismissed(dismissed); drawReview(); } }, 'ليست مكررة')) : null);
      })));
  }

  const visible = () => data.projects.filter((p) => (st === 'all' || p.status === st)
    && (!q || [p.name, p.name_ar, p.donor].some((x) => x && x.toLowerCase().includes(q.toLowerCase()))));

  function drawTools() {
    const mergeBtn = h('button', { type: 'button', class: 'btn', disabled: picked.size < 2, onclick: () => {
      const map = byId();
      mergeDialog({ items: [...picked].map((id) => map.get(id)).filter(Boolean), onDone: () => { picked.clear(); load(); } });
    } }, `دمج المحدد${picked.size ? ` (${picked.size})` : ''}`);
    tools.replaceChildren(
      h('input', { type: 'search', class: 'search', placeholder: 'بحث بالاسم أو الممول', 'aria-label': 'بحث', value: q, oninput: (e) => { q = e.target.value.trim(); drawTable(); } }),
      h('select', { 'aria-label': 'الحالة', onchange: (e) => { st = e.target.value; drawTable(); } },
        [['active', 'النشطة'], ['closed', 'المغلقة'], ['all', 'الكل']].map(([v, t]) => h('option', { value: v, selected: st === v }, t))),
      data.canManage ? mergeBtn : null);
  }

  function drawTable() {
    const rows = visible();
    if (!rows.length) { clear(box).append(h('p', { class: 'muted' }, 'لا مشاريع مطابقة.')); return; }
    clear(box).append(h('table', { class: 'tbl' },
      h('thead', null, h('tr', null,
        data.canManage ? h('th', null, h('span', { class: 'sr-only' }, 'تحديد')) : null,
        ['الاسم المعتمد', 'الاسم بالعربية', 'الممول', 'الموظفون الحاليون', 'الاستخدام', 'الحالة', ''].map((t) => h('th', null, t)))),
      h('tbody', null, rows.map((p) => h('tr', null,
        data.canManage ? h('td', null, h('input', { type: 'checkbox', 'aria-label': `تحديد ${p.name}`, checked: picked.has(p.id), onchange: (e) => { if (e.target.checked) picked.add(p.id); else picked.delete(p.id); drawTools(); } })) : null,
        h('td', { dir: 'auto' }, h('a', { class: 'prj-link', href: `#/projects/${p.id}` }, h('b', null, p.name)), p.aliases?.length ? h('div', { class: 'small muted', title: p.aliases.join('\n') }, `ويُعرف أيضاً بـ ${p.aliases.length} ${p.aliases.length === 1 ? 'اسم' : 'أسماء'} أخرى`) : null),
        h('td', null, p.name_ar || '—'),
        h('td', { dir: 'auto' }, p.donor || '—'),
        h('td', { class: 'num' }, p.current ? h('a', { href: `#/projects/${p.id}`, title: 'عرض الموظفين وفتراتهم' }, String(p.current)) : '—'),
        h('td', { class: 'small' }, total(p) ? h('a', { href: `#/projects/${p.id}`, title: 'عرض التفاصيل' }, usage(p)) : usage(p)),
        h('td', null, h('span', { class: `chip ${p.status === 'active' ? 'chip-present' : 'chip-absent'}` }, p.status === 'active' ? 'نشط' : 'مغلق')),
        h('td', { class: 'prj-row-acts' }, h('a', { class: 'btn btn-sm', href: `#/projects/${p.id}` }, 'عرض'),
          data.canManage ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => projectDialog({ p, onDone: load }) }, 'تعديل') : null))))));
  }

  async function load() {
    try {
      data = await get('/api/projects');
    } catch (e) {
      clear(box).append(h('div', { class: 'notice notice-err' }, e.message));
      return;
    }
    const ids = new Set(data.projects.map((p) => p.id));
    for (const id of picked) if (!ids.has(id)) picked.delete(id);
    drawHead();
    drawReview();
    drawTools();
    drawTable();
  }

  const page = h('div', { class: 'page' }, head, review, tools, box);
  await load();
  return page;
}
