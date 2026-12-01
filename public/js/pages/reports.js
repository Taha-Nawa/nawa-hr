import { h, clear, field, toast, todayLocal } from '../dom.js';
import { get } from '../api.js';
import { buildXlsx } from '../xlsx-write.js';
import { timesheetSheet } from '../timesheet-sheet.js';
import { fetchTimesheets, loadLogo, NOTE } from '../timesheet-data.js';

const monthNow = () => todayLocal().slice(0, 7);

export default async function render({ user }) {
  const [{ employees }, { centers }] = await Promise.all([get('/api/employees'), get('/api/centers')]);
  const active = employees.filter((e) => e.status === 'active');
  const wanted = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('employee')) || null;

  // اختيار الموظفين بقائمة تأشير: بحث، تحديد الكل، تحديد مركز كاملاً، ثم تأشير فردي. الافتراضي كل الفعّالين (أو الموظف القادم من رابط).
  const chosen = new Set(wanted && active.some((e) => e.id === wanted) ? [wanted] : active.map((e) => e.id));
  const centerCounts = new Map();
  for (const e of active) if (e.centerId) centerCounts.set(e.centerId, (centerCounts.get(e.centerId) || 0) + 1);
  const month = h('input', { type: 'month', value: monthNow(), required: true, max: monthNow() });
  const out = h('div');
  const btnPrev = h('button', { type: 'button', class: 'btn btn-primary' }, 'معاينة وطباعة');
  const btnDown = h('button', { type: 'button', class: 'btn' }, 'تنزيل ملف إكسل');

  const selected = () => active.filter((e) => chosen.has(e.id));

  // ---- واجهة الاختيار
  const search = h('input', { type: 'search', placeholder: 'ابحث بالاسم أو الكود…', 'aria-label': 'بحث في الموظفين' });
  const count = h('strong', null);
  const listBox = h('div', { class: 'rp-list', role: 'group', 'aria-label': 'الموظفون' });
  const boxes = new Map();
  for (const e of active) {
    const cb = h('input', { type: 'checkbox', checked: chosen.has(e.id), onchange: () => { if (cb.checked) chosen.add(e.id); else chosen.delete(e.id); sync(); } });
    boxes.set(e.id, cb);
    listBox.append(h('label', { class: 'rp-item', dataset: { q: `${e.name} ${e.code} ${e.center || ''}`.toLowerCase() } }, cb, h('span', null, e.name), h('span', { class: 'code' }, e.code)));
  }
  function sync() {
    for (const [id, cb] of boxes) cb.checked = chosen.has(id);
    count.textContent = `${chosen.size} من ${active.length}`;
    for (const b of centerBtns) b.el.classList.toggle('on', b.ids.every((id) => chosen.has(id)));
  }
  const setAll = (ids, on) => { for (const id of ids) { if (on) chosen.add(id); else chosen.delete(id); } sync(); };
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const el of listBox.children) el.hidden = Boolean(q) && !el.dataset.q.includes(q);
  });
  const centerBtns = centers.filter((c) => centerCounts.get(c.id)).map((c) => {
    const ids = active.filter((e) => e.centerId === c.id).map((e) => e.id);
    const el = h('button', { type: 'button', class: 'chip linkchip', title: 'تحديد أو إلغاء موظفي هذا المركز', onclick: () => setAll(ids, !ids.every((id) => chosen.has(id))) }, `${c.name} (${ids.length})`);
    return { el, ids };
  });
  const allIds = active.map((e) => e.id);
  const picker = active.length > 1
    ? h('div', { class: 'rp-pick' },
      h('div', { class: 'rp-tools' }, search,
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setAll(allIds, true) }, 'تحديد الكل'),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setAll(allIds, false) }, 'إلغاء التحديد'),
        h('span', { class: 'muted small' }, 'المحدّد: ', count)),
      centerBtns.length ? h('div', { class: 'rp-centers' }, h('span', { class: 'muted small' }, 'حسب المركز:'), ...centerBtns.map((b) => b.el)) : null,
      listBox)
    : h('p', null, active[0] ? `${active[0].name} (${active[0].code})` : 'لا موظفون فعّالون');
  sync();

  const fetchSheets = (list) => fetchTimesheets(month.value, list.map((e) => e.id));

  const busy = (on) => {
    btnPrev.disabled = on;
    btnDown.disabled = on;
  };

  btnPrev.onclick = () => {
    const list = selected();
    if (!month.value || !list.length) return toast('اختر الشهر والموظفين', 'err');
    location.hash = `#/timesheet-preview?month=${encodeURIComponent(month.value)}&employees=${list.map((e) => e.id).join(',')}`;
  };

  btnDown.onclick = async () => {
    const list = selected();
    if (!month.value || !list.length) return toast('اختر الشهر والموظفين', 'err');
    busy(true);
    try {
      const [{ sheets, approver }, logo] = await Promise.all([fetchSheets(list), loadLogo()]);
      const bytes = buildXlsx({ sheets: sheets.map((s) => timesheetSheet(s.timesheet, { ...s.employee, approver }, logo, sheets.length === 1 ? s.timesheet.monthName : undefined)) });
      const label = list.length === 1 ? list[0].code : list.length === active.length ? 'All'
        : (() => { const cs = new Set(list.map((e) => e.centerId)); const c = cs.size === 1 ? centers.find((x) => x.id === [...cs][0]) : null; return c && list.length === centerCounts.get(c.id) ? (c.nameEn || 'Center').replace(/\W+/g, '-') : `${list.length}-Employees`; })();
      const a = h('a', {
        href: URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })),
        download: `Timesheet_${month.value}_${label}.xlsx`,
      });
      document.body.append(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 2000);
      const withNotes = sheets.filter((s) => s.timesheet.notes.length);
      toast(`نُزّل ملف بـ ${sheets.length} ورقة`);
      if (withNotes.length) {
        clear(out).append(h('div', { class: 'notice notice-warn' },
          h('strong', null, 'تنبيهات على بعض الأوراق:'),
          h('ul', null, withNotes.map((s) => h('li', null, `${s.employee.name} (${s.employee.code}): ${s.timesheet.notes.map((n) => NOTE[n]).join(' ')}`)))));
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      busy(false);
    }
  };

  return h('section', null,
    h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Timesheet'), h('p', { class: 'muted' }, 'التايم شيت الشهري بصيغة ملف الممولين، من ساعات الدوام المعتمدة وتوزيع الموظف على المشاريع.'))),
    h('div', { class: 'fieldset' },
      h('div', { class: 'inline-form' },
        field('الشهر', month),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, ' '), h('div', { class: 'row-actions' }, btnPrev, btnDown))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, user.role === 'employee' ? 'الموظف' : 'الموظفون'), picker),
      h('p', { class: 'muted small' }, 'الأيام التي لم تُحسب بعد (لم يُقفل يومها) تظهر فارغة. كل موظف في ورقة مستقلة باسم كوده.')),
    out);
}
