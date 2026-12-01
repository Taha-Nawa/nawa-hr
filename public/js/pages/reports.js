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

  // اختيار الموظفين بقائمتين: «المتاحون» مجمّعون حسب المركز (قابلة للطي) ← «المحدّدون». النقر على اسم ينقله، وزر المركز ينقل مركزاً كاملاً.
  // الافتراضي بلا اختيار (أو الموظف القادم من رابط)؛ وزر «إضافة الكل» لمن يريد الجميع.
  const chosen = new Set(wanted && active.some((e) => e.id === wanted) ? [wanted] : []);
  const month = h('input', { type: 'month', value: monthNow(), required: true, max: monthNow() });
  const out = h('div');
  const btnPrev = h('button', { type: 'button', class: 'btn btn-primary' }, 'معاينة وطباعة');
  const btnDown = h('button', { type: 'button', class: 'btn' }, 'تنزيل ملف إكسل');

  const selected = () => active.filter((e) => chosen.has(e.id));

  const groups = [];
  for (const c of centers) {
    const members = active.filter((e) => e.centerId === c.id);
    if (members.length) groups.push({ key: `c${c.id}`, name: c.name, members });
  }
  const loose = active.filter((e) => !centers.some((c) => c.id === e.centerId));
  if (loose.length) groups.push({ key: 'c0', name: 'بلا مركز', members: loose });

  const search = h('input', { type: 'search', placeholder: 'ابحث بالاسم أو الكود…', 'aria-label': 'بحث في الموظفين' });
  const availBox = h('div', { class: 'rp-body' });
  const pickedBox = h('div', { class: 'rp-body' });
  const availHead = h('strong', null);
  const pickedHead = h('strong', null);
  const bar = h('strong', null);
  const open = new Set(groups.length > 6 ? [] : groups.map((g) => g.key)); // المراكز المفتوحة (تُفتح كلها إن كانت قليلة)
  const q = () => search.value.trim().toLowerCase();
  const match = (e) => !q() || `${e.name} ${e.code}`.toLowerCase().includes(q());
  const add = (ids) => { for (const id of ids) chosen.add(id); draw(); };
  const drop = (ids) => { for (const id of ids) chosen.delete(id); draw(); };
  const item = (e, on) => h('div', { class: 'rp-item', role: 'button', tabindex: 0, title: on ? 'إزالة من المحدّدين' : 'إضافة إلى المحدّدين',
    onclick: () => (on ? drop([e.id]) : add([e.id])),
    onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); (on ? drop([e.id]) : add([e.id])); } } },
    h('span', { class: `rp-mark${on ? ' x' : ''}`, 'aria-hidden': 'true' }, on ? '✕' : '＋'), h('span', null, e.name), h('span', { class: 'code' }, e.code));

  function draw() {
    clear(availBox);
    clear(pickedBox);
    let availN = 0;
    for (const g of groups) {
      const left = g.members.filter((e) => !chosen.has(e.id));
      const shown = left.filter(match);
      availN += left.length;
      if (left.length && shown.length) {
        const isOpen = open.has(g.key) || Boolean(q());
        availBox.append(h('div', { class: 'rp-grp' },
          h('div', { class: 'rp-gh' },
            h('button', { type: 'button', class: 'rp-fold', 'aria-expanded': String(isOpen), onclick: () => { if (open.has(g.key)) open.delete(g.key); else open.add(g.key); draw(); } }, isOpen ? '▾' : '◂', ' ', h('b', null, g.name), h('span', { class: 'muted small' }, ` (${left.length})`)),
            h('button', { type: 'button', class: 'btn btn-sm', onclick: () => add(shown.map((e) => e.id)) }, q() ? `إضافة المطابقين (${shown.length})` : `إضافة المركز (${left.length})`)),
          isOpen ? h('div', { class: 'rp-rows' }, shown.map((e) => item(e, false))) : null));
      }
      const mine = g.members.filter((e) => chosen.has(e.id));
      if (mine.length) {
        pickedBox.append(h('div', { class: 'rp-grp' },
          h('div', { class: 'rp-gh' }, h('span', null, h('b', null, g.name), h('span', { class: 'muted small' }, ` (${mine.length})`)),
            h('button', { type: 'button', class: 'btn btn-sm', onclick: () => drop(mine.map((e) => e.id)) }, 'إزالة المركز')),
          h('div', { class: 'rp-rows' }, mine.map((e) => item(e, true)))));
      }
    }
    if (!availBox.children.length) availBox.append(h('p', { class: 'empty small' }, availN ? 'لا نتائج مطابقة للبحث.' : 'أضفتَ كل الموظفين.'));
    if (!pickedBox.children.length) pickedBox.append(h('p', { class: 'empty small' }, 'لم تحدّد أحداً بعد. انقر على اسم أو على «إضافة المركز».'));
    availHead.textContent = `المتاحون (${availN})`;
    pickedHead.textContent = `المحدّدون (${chosen.size})`;
    bar.textContent = chosen.size ? `${chosen.size} محدّدين من ${active.length}` : 'لم يُحدَّد أحد';
    btnPrev.disabled = !chosen.size;
    btnDown.disabled = !chosen.size;
  }
  const picker = active.length > 1
    ? h('div', { class: 'rp-pick' },
      h('div', { class: 'rp-tools' }, search,
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => add(active.map((e) => e.id)) }, `إضافة الكل (${active.length})`),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => drop(active.map((e) => e.id)) }, 'إزالة الكل')),
      h('div', { class: 'rp-two' },
        h('section', { class: 'rp-pane' }, h('div', { class: 'rp-ph' }, availHead), availBox),
        h('section', { class: 'rp-pane sel' }, h('div', { class: 'rp-ph' }, pickedHead), pickedBox)))
    : h('p', null, active[0] ? `${active[0].name} (${active[0].code})` : 'لا موظفون فعّالون');
  if (active.length === 1) chosen.add(active[0].id);
  search.addEventListener('input', draw);
  draw();

  const fetchSheets = (list) => fetchTimesheets(month.value, list.map((e) => e.id));

  const busy = (on) => {
    btnPrev.disabled = on || !chosen.size;
    btnDown.disabled = on || !chosen.size;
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
      const bytes = buildXlsx({ defaultFont: 'Georgia', sheets: sheets.map((s) => timesheetSheet(s.timesheet, { ...s.employee, approver }, logo, sheets.length === 1 ? s.timesheet.monthName : undefined)) });
      const label = list.length === 1 ? list[0].code : list.length === active.length ? 'All'
        : (() => { const cs = new Set(list.map((e) => e.centerId)); const c = cs.size === 1 ? centers.find((x) => x.id === [...cs][0]) : null; return c && list.length === active.filter((e) => e.centerId === c.id).length ? (c.nameEn || 'Center').replace(/\W+/g, '-') : `${list.length}-Employees`; })();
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
      h('div', { class: 'inline-form rp-month' }, field('الشهر', month)),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, user.role === 'employee' ? 'الموظف' : 'الموظفون'), picker),
      h('div', { class: 'rp-bar' }, bar, h('div', { class: 'row-actions' }, btnPrev, btnDown)),
      h('p', { class: 'muted small' }, 'الأيام التي لم تُحسب بعد (لم يُقفل يومها) تظهر فارغة. كل موظف في ورقة مستقلة باسم كوده.')),
    out);
}
