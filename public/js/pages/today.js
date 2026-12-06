// لوحة اليوم: الترويسة (التاريخ ومرحلة الدوام)، ثم اللوحة (dashboard.js)، ثم «الموظفون اليوم» مجمَّعين حسب الحالة.
import { h, clear, todayLocal, addDays, longDate, hrs, dash, icon } from '../dom.js';
import { get } from '../api.js';
import { fmt12 } from '../time12.js';
import { unclosedPanel } from './unclosed-panel.js';
import { dashboard } from './dashboard.js';
import { PRES, presenceOf } from '../presence-lib.js';
import { phaseOf, noneLabel, waitLabel, nowMinutes } from '../today-lib.js';

// تصنيف الحالة القادمة من المحرك إلى مجموعة للعرض واللون.
const GROUPS = [
  { id: 'present', label: 'حاضر' },
  { id: 'late', label: 'متأخر' },
  { id: 'absent', label: 'غياب' },
  { id: 'leave', label: 'إجازة أو مهمة' },
  { id: 'off', label: 'عطلة' },
  { id: 'none', label: 'بلا تسجيل' },
];
// ترتيب أقسام الجدول: ما يحتاج انتباهاً أولاً
const SECTIONS = ['none', 'late', 'absent', 'leave', 'present', 'off'];
const SECTION_LABEL = { late: 'متأخرون', absent: 'غياب', leave: 'إجازة أو مهمة', present: 'حاضرون', off: 'عطلة' };
// عمود «الآن» في الجدول (عنوانه يغني عن كلمة «الآن»)
const NOW_LABEL = { in: 'داخل المركز', out: 'خرج مؤقتاً', gone: 'انصرف', rest: 'إجازة أو عطلة' };

export function groupOf(status) {
  if (status === null || status === undefined) return 'none';
  if (status === 'حاضر') return 'present';
  if (status === 'متأخر') return 'late';
  if (status === 'غياب') return 'absent';
  if (status === 'عطلة أسبوعية' || status === 'عطلة رسمية') return 'off';
  return 'leave';
}

export function statusChip(status, isToday = false) {
  const g = groupOf(status);
  const text = status ?? (isToday ? 'لم يسجّل بعد' : 'لا نتيجة');
  return h('span', { class: `chip chip-${g}` }, text);
}

const initials = (n) => { const w = String(n || '').trim().split(/\s+/); return w.length > 1 ? `${[...w[0]][0]}.${[...w[w.length - 1].replace(/^ال/, '')][0] || ''}` : ([...(w[0] || '؟')][0]); };

export default async function render({ user }) {
  const today = todayLocal();
  const lead = user.role !== 'employee';
  let date = today;
  let rows = [];
  let work = null;
  let filter = 'all';
  let q = '';
  let center = '';
  let pres = ''; // تصفية «الآن»: in/out/gone/wait/rest

  // كل الطلبات تنطلق معاً من أول لحظة: كل طلب يكلّف رحلة ذهاب وإياب كاملة، فتسلسلها كان يضاعف زمن الفتح
  const settingsReq = ['hr', 'director', 'admin'].includes(user.role) ? get('/api/settings').catch(() => null) : Promise.resolve(null);
  const dayReq = get(`/api/day?date=${date}`);
  dayReq.catch(() => {}); // الخطأ يُعالَج في go()
  const gatesReq = ['hr', 'director', 'admin'].includes(user.role) ? get('/api/gates/status').catch(() => null) : Promise.resolve(null);
  const boardReq = ['manager', 'hr', 'director', 'admin'].includes(user.role) ? get('/api/providers/board').catch(() => null) : null;
  const dueReq = user.employeeId != null ? get('/api/monthly-reports/due').catch(() => null) : null;
  const backupReq = user.role === 'admin' ? get('/api/backup/status').catch(() => null) : null;
  const settings = await settingsReq;

  const head = h('header', { class: 'td-top' });
  const board = h('section', { class: 'td-card td-board', 'aria-label': 'الموظفون في اليوم المعروض', hidden: !lead });
  const boardHead = h('div', { class: 'td-board-h' });
  const tableBox = h('div', { class: 'td-board-b' });
  board.append(boardHead, tableBox);
  const unclosed = unclosedPanel({ user, work: settings?.work || null, onChange: () => go(date) });
  const toBoard = () => board.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const dash2 = dashboard({
    user, today,
    onStatus: (g) => { filter = g; pres = ''; q = ''; drawBoard(); toBoard(); },
    onPres: (p) => { pres = p; filter = 'all'; q = ''; drawBoard(); toBoard(); },
    onCenter: (c) => { center = c; filter = 'all'; pres = ''; q = ''; drawBoard(); toBoard(); },
  });
  const root = h('div', { class: 'page td' }, head, dash2.el, board, unclosed.el);

  const dateInput = h('input', { type: 'date', value: date, 'aria-label': 'التاريخ', onchange: (e) => e.target.value && go(e.target.value) });

  async function go(d, pre = null) {
    date = d;
    dateInput.value = d;
    clear(tableBox).append(h('p', { class: 'loading' }, 'جارٍ التحميل…'));
    try {
      const r = await (pre || get(`/api/day?date=${d}`));
      rows = r.rows;
      work = r.work ?? null;
    } catch (e) {
      clear(tableBox).append(h('div', { class: 'notice notice-err' }, e.message));
      return;
    }
    dash2.setDay({ rows, date, work });
    if (['hr', 'director', 'admin'].includes(user.role)) dash2.setHealth({ settingsMissing: work === null });
    drawHead();
    drawBoard();
  }

  const phase = () => phaseOf(date, today, work, nowMinutes());

  function drawHead() {
    const ph = phase();
    const state = {
      past: ['', 'يوم سابق'], future: ['', 'يوم قادم'], today: ['', ''],
      before: ['', work ? `لم يبدأ الدوام · يبدأ ${fmt12(work.start)}` : ''],
      during: ['live', work ? `الدوام جارٍ · ينتهي ${fmt12(work.end)}` : ''],
      after: ['', work ? `انتهى الدوام · ${fmt12(work.end)}` : ''],
    }[ph];
    clear(head).append(
      h('div', null, h('h1', null, date === today ? 'لوحة اليوم' : 'لوحة يوم سابق'), h('p', { class: 'sub' }, longDate(date))),
      h('div', { class: 'td-top-r' },
        state[1] ? h('span', { class: `td-state ${state[0]}` }, h('i'), state[1]) : null,
        h('div', { class: 'date-nav' },
          h('button', { type: 'button', class: 'btn', onclick: () => go(addDays(date, -1)), 'aria-label': 'اليوم السابق' }, 'السابق'),
          dateInput,
          h('button', { type: 'button', class: 'btn', onclick: () => go(addDays(date, 1)), 'aria-label': 'اليوم التالي' }, 'التالي'),
          date !== today ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => go(today) }, 'اليوم') : null)));
  }

  function drawBoard() {
    if (!lead) return;
    const ph = phase();
    const isToday = date === today;
    const counts = Object.fromEntries(GROUPS.map((g) => [g.id, 0]));
    for (const r of rows) counts[groupOf(r.status)]++;
    const label = (id) => (id === 'none' ? noneLabel(ph) : GROUPS.find((g) => g.id === id).label);
    const centers = [...new Set(rows.map((r) => r.center).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
    const search = h('input', { type: 'search', placeholder: 'بحث بالاسم أو الكود', value: q, 'aria-label': 'بحث', oninput: (e) => { q = e.target.value.trim(); drawTable(); } });
    clear(boardHead).append(
      h('h2', null, isToday ? 'الموظفون اليوم' : 'الموظفون في ذلك اليوم'),
      h('div', { class: 'td-tabs', role: 'tablist' },
        [['all', 'الكل', rows.length], ...SECTIONS.filter((id) => id !== 'off' || counts.off).map((id) => [id, id === 'none' ? noneLabel(ph) : (SECTION_LABEL[id] || label(id)), counts[id]])]
          .map(([id, t, n]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(filter === id), class: `td-tab${filter === id ? ' on' : ''}${n ? '' : ' zero'}`, disabled: !n && id !== 'all', onclick: () => { filter = id; drawBoard(); } }, t, ' ', h('b', null, String(n))))),
      h('div', { class: 'td-filters' },
        pres ? h('button', { type: 'button', class: 'td-active', onclick: () => { pres = ''; drawBoard(); }, title: 'إلغاء هذه التصفية' },
          pres === 'wait' ? waitLabel(ph) : pres === 'open' ? 'لم يسجّلوا الانصراف' : (PRES.find((p) => p.id === pres)?.label || pres), icon('x')) : null,
        center ? h('button', { type: 'button', class: 'td-active', onclick: () => { center = ''; drawBoard(); }, title: 'إلغاء هذه التصفية' }, center, icon('x')) : null,
        search,
        centers.length > 1 ? h('select', { 'aria-label': 'المركز', onchange: (e) => { center = e.target.value; drawBoard(); } },
          h('option', { value: '' }, 'كل المراكز'), centers.map((c) => h('option', { value: c, selected: c === center }, c))) : null));
    drawTable();
  }

  function drawTable() {
    const ph = phase();
    const isToday = date === today;
    clear(tableBox);
    if (!rows.length) {
      tableBox.append(h('p', { class: 'empty' }, 'لا موظفين ضمن صلاحياتك. أضف الموظفين من صفحة «الموظفون» أو استورد ملف إكسل.'));
      return;
    }
    const presOk = (r) => !pres || (pres === 'open' ? ['in', 'out'].includes(presenceOf(r)) : presenceOf(r) === pres);
    const list = rows.filter((r) => (filter === 'all' || groupOf(r.status) === filter) && (!center || r.center === center) && presOk(r) && (!q || `${r.name} ${r.code}`.includes(q)));
    if (!list.length) {
      tableBox.append(h('p', { class: 'empty' }, 'لا نتائج مطابقة للتصفية.'));
      return;
    }
    const ended = ph === 'after' || ph === 'past';
    const nowText = (r) => {
      const p = presenceOf(r);
      // بعد انتهاء الدوام لا يُقال «داخل المركز»: من لم يسجّل انصرافه يظهر كذلك
      if (ended && (p === 'in' || p === 'out')) return 'لم يسجّل انصرافه';
      const t = p === 'wait' ? waitLabel(ph) : NOW_LABEL[p];
      return [t, r.lastTime && p !== 'rest' && p !== 'wait' ? fmt12(r.lastTime) : ''].filter(Boolean).join(' · ');
    };
    const nowClass = (r) => { const p = presenceOf(r); return ended && (p === 'in' || p === 'out') ? 'open' : p; };
    const span = (r) => (r.checkIn
      ? h('span', { class: 'td-span' }, h('b', null, fmt12(r.checkIn)), h('i', { class: 'td-arrow', 'aria-hidden': 'true' }),
        r.departure ? h('b', null, fmt12(r.departure)) : h('b', { class: 'wait' }, isToday && ph !== 'after' ? 'لم ينصرف بعد' : 'بلا انصراف'))
      : h('span', { class: 'muted' }, '—'));
    const tr = (r) => h('tr', { class: r.alert ? 'has-alert' : '' },
      h('td', null, h('a', { class: 'td-emp', href: `#/employees/${r.id}` }, h('span', { class: 'td-av' }, initials(r.name)), h('span', null, h('b', null, r.name), h('span', null, r.code)))),
      h('td', { class: 'c-center muted' }, dash(r.center)),
      h('td', { class: `c-span${r.checkIn ? '' : ' none-cell'}` }, span(r)),
      h('td', { class: `c-net${r.netHours ? '' : ' none-cell'}` }, r.netHours ? hrs(r.netHours) : '—'),
      h('td', { class: 'c-late' }, r.lateMinutes ? `${r.lateMinutes} د` : '—'),
      h('td', { class: 'c-state' }, r.status ? statusChip(r.status, isToday) : h('span', { class: 'chip chip-none' }, noneLabel(ph)), r.alert ? h('div', { class: 'alert-text' }, r.alert) : null),
      h('td', { class: 'c-now' }, h('span', { class: `td-now-chip ${nowClass(r)}` }, nowText(r))));
    const body = [];
    if (filter === 'all') {
      for (const id of SECTIONS) {
        const part = list.filter((r) => groupOf(r.status) === id);
        if (!part.length) continue;
        body.push(h('tr', { class: 'td-sec' }, h('td', { colspan: '7' }, `${id === 'none' ? noneLabel(ph) : SECTION_LABEL[id]} · ${part.length}`)));
        body.push(...part.map(tr));
      }
    } else body.push(...list.map(tr));
    tableBox.append(h('div', { class: 'td-scroll' }, h('table', { class: 'td-tbl' },
      h('thead', null, h('tr', null, h('th', null, 'الموظف'), h('th', { class: 'c-center' }, 'المركز'), h('th', null, 'الحضور والانصراف'), h('th', null, 'الصافي'), h('th', { class: 'c-late' }, 'تأخر'), h('th', null, 'الحالة'), h('th', null, 'الآن'))),
      h('tbody', null, body))));
  }

  // حالة البوابات وغيرها (لمن يملك الصلاحية): لا تعطّل اللوحة إن تعذّرت، وتُرسم عند وصولها دون انتظار
  gatesReq.then((r) => { if (r) dash2.setHealth({ gates: r.problems || [] }); });
  boardReq?.then((r) => { if (r) dash2.setHealth({ noShows: r.items.filter((i) => i.state === 'noshow') }); });
  dueReq?.then((r) => { if (r) dash2.setHealth({ due: r.items }); });
  backupReq?.then((r) => { if (r) dash2.setHealth({ backup: r }); });
  await go(date, dayReq);
  // تتغير المرحلة (قبل الدوام/أثناءه/بعده) مع الوقت: تحديث التسميات كل دقيقة ما دامت الصفحة معروضة
  let lastPhase = phase();
  const tick = setInterval(() => {
    if (!root.isConnected) { clearInterval(tick); return; }
    if (date !== today) return;
    dash2.setDay({ rows, date, work }); // ساعة «الآن» ونسبتها
    const ph = phase();
    if (ph !== lastPhase) { lastPhase = ph; drawHead(); drawBoard(); } // لا يُعاد رسم الجدول إلا عند تغيّر المرحلة كي لا يضيع ما يكتبه المستخدم في البحث
  }, 60_000);
  return root;
}
