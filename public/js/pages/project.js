// صفحة مشروع واحد: من عليه من الموظفين وبأي نسبة ومتى (ومن أين جاء وإلى أين انتقل)، والعقود ومزوّدو الخدمة والمتطوعون.
import { h, clear } from '../dom.js';
import { get } from '../api.js';

const AR_MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
const pct = (s) => `${Math.round(s * 10000) / 100}%`;
const phaseOf = (from, to, today) => (to < today ? 'past' : from > today ? 'next' : 'now');
const PHASE = { now: ['حالي', 'chip-present'], past: ['منتهٍ', 'chip-absent'], next: ['قادم', 'chip-leave'] };
const short = (s, n = 48) => (s && s.length > n ? `${s.slice(0, n)}…` : s);
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;

// سياسة أمان المحتوى تمنع خاصية style المكتوبة نصاً؛ الضبط عبر CSSOM مسموح
const styled = (el, props) => { Object.assign(el.style, props); return el; };

/** شريط زمني: كل صف موظف، وكل فترة على المشروع قطعة بنسبتها، وخط «اليوم». */
function timeline(rows, today) {
  if (!rows.length) return null;
  const start = rows.reduce((m, r) => (r.from < m ? r.from : m), rows[0].from);
  const end = rows.reduce((m, r) => (r.to > m ? r.to : m), rows[0].to);
  const a = dayNum(start);
  const span = Math.max(1, dayNum(end) - a + 1);
  const pos = (d) => `${Math.min(100, Math.max(0, ((dayNum(d) - a) / span) * 100))}%`;
  const years = [];
  for (let y = +start.slice(0, 4) + (start.slice(5) === '01-01' ? 0 : 1); y <= +end.slice(0, 4); y++) years.push(y);
  const byEmp = new Map();
  for (const r of rows) {
    if (!byEmp.has(r.employeeId)) byEmp.set(r.employeeId, { name: r.name, id: r.employeeId, segs: [] });
    byEmp.get(r.employeeId).segs.push(r);
  }
  const now = () => (today >= start && today <= end ? styled(h('i', { class: 'tl-today', title: `اليوم ${dmy(today)}` }), { insetInlineStart: pos(today) }) : null);
  return h('div', { class: 'tl', role: 'img', 'aria-label': 'الفترات الزمنية للموظفين على المشروع' },
    h('div', { class: 'tl-row tl-axis' }, h('span', { class: 'tl-name' }),
      h('div', { class: 'tl-track' }, years.map((y) => styled(h('span', { class: 'tl-year' }, String(y)), { insetInlineStart: pos(`${y}-01-01`) })))),
    [...byEmp.values()].map((e) => h('div', { class: 'tl-row' },
      h('a', { class: 'tl-name', href: `#/employees/${e.id}` }, e.name),
      h('div', { class: 'tl-track' }, now(),
        e.segs.map((s) => styled(h('span', {
          class: `tl-seg ${phaseOf(s.from, s.to, today)}`,
          title: `${pct(s.share)} من ${dmy(s.from)} إلى ${dmy(s.to)}`,
        }, s.share < 1 ? pct(s.share) : ''), { insetInlineStart: pos(s.from), width: `calc(${pos(s.to)} - ${pos(s.from)} + 3px)` }))))));
}

/** ما قبل الفترة وما بعدها وما يتزامن معها للموظف نفسه على مشاريع أخرى */
function moves(r, others) {
  const mine = others.filter((o) => o.employeeId === r.employeeId);
  const before = mine.filter((o) => o.to < r.from).sort((x, y) => (x.to < y.to ? 1 : -1))[0];
  const after = mine.filter((o) => o.from > r.to).sort((x, y) => (x.from > y.from ? 1 : -1))[0];
  const withIt = mine.filter((o) => o.from <= r.to && o.to >= r.from);
  const line = (label, o) => h('div', { class: 'small' }, h('span', { class: 'muted' }, `${label}: `), h('span', { dir: 'auto', title: o.funder }, short(o.funder, 40)), ` (${pct(o.share)}، ${dmy(o.from)} ← ${dmy(o.to)})`);
  const out = [...(before ? [line('قبلها', before)] : []), ...withIt.map((o) => line('بالتزامن', o)), ...(after ? [line('بعدها', after)] : [])];
  return out.length ? out : h('span', { class: 'muted small' }, '—');
}

function filterBar(value, onChange, opts) {
  return h('div', { class: 'seg-tabs', role: 'group' }, opts.map(([v, t]) => h('button', { type: 'button', class: `btn btn-sm${v === value ? ' btn-primary' : ''}`, 'aria-pressed': String(v === value), onclick: () => onChange(v) }, t)));
}

export default async function render({ params }) {
  const id = Number(params.id);
  let d;
  try {
    d = await get(`/api/projects/${id}`);
  } catch (e) {
    return h('div', { class: 'page' }, h('div', { class: 'notice notice-err' }, e.message));
  }
  const { project: p, today } = d;
  let tab = 'emp';
  let empFilter = 'now';
  let conFilter = 'now';
  const body = h('div');

  const currentEmp = new Set(d.allocations.filter((a) => phaseOf(a.from, a.to, today) === 'now').map((a) => a.employeeId)).size;
  const liveCon = (x) => x.from && x.to && phaseOf(x.from, x.to, today) === 'now';
  const tabs = [
    ['emp', `الموظفون (${currentEmp} حالياً من ${new Set(d.allocations.map((a) => a.employeeId)).size})`],
    ...(d.contracts ? [['con', `العقود (${d.contracts.length})`]] : []),
    ['prov', `مزوّدو الخدمة (${d.providers.length})`],
    ['vol', `المتطوعون (${d.volunteers.length})`],
  ];

  function drawEmployees() {
    const rows = d.allocations.filter((a) => empFilter === 'all' || phaseOf(a.from, a.to, today) === empFilter);
    return h('div', null,
      filterBar(empFilter, (v) => { empFilter = v; draw(); }, [['now', 'الحاليون'], ['past', 'السابقون'], ['next', 'القادمون'], ['all', 'الكل']]),
      h('p', { class: 'small muted' }, 'التحميل على المشروع من «توزيع الموظف على المشاريع» بالنسبة والفترة، وعليه يُبنى التايم شيت. عمود «التنقل» يبيّن ما قبل الفترة وما بعدها وما يتزامن معها على مشاريع أخرى.'),
      rows.length ? timeline(rows, today) : null,
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['الموظف', 'النسبة', 'من', 'إلى', 'الحالة', 'التنقل بين المشاريع'].map((t) => h('th', null, t)))),
        h('tbody', null, rows.map((r) => {
          const [label, chip] = PHASE[phaseOf(r.from, r.to, today)];
          return h('tr', null,
            h('td', null, h('a', { href: `#/employees/${r.employeeId}` }, r.name), h('div', { class: 'small muted' }, [r.code, r.jobTitle].filter(Boolean).join(' · '), r.employeeStatus !== 'active' ? ' · منتهية خدمته' : '')),
            h('td', { class: 'num' }, pct(r.share)), h('td', { class: 'num' }, dmy(r.from)), h('td', { class: 'num' }, dmy(r.to)),
            h('td', null, h('span', { class: `chip ${chip}` }, label)),
            h('td', null, moves(r, d.others)));
        })))) : h('p', { class: 'muted' }, 'لا أحد في هذا التصنيف.'));
  }

  function drawContracts() {
    const rows = d.contracts.filter((x) => conFilter === 'all' || liveCon(x));
    return h('div', null,
      filterBar(conFilter, (v) => { conFilter = v; draw(); }, [['now', 'السارية اليوم'], ['all', 'كل العقود']]),
      h('p', { class: 'small muted' }, 'اسم المشروع في العقد يبقى كما كُتب عند التوقيع. لا تظهر هنا أي بيانات مالية؛ التفاصيل في وحدة العقود.'),
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['الرقم', 'مقدّم الخدمة', 'الخدمة', 'من', 'إلى', 'حالة العقد'].map((t) => h('th', null, t)))),
        h('tbody', null, rows.map((x) => h('tr', null,
          h('td', { class: 'num' }, x.seq ?? '—'), h('td', null, x.name), h('td', null, short(x.service) || '—'),
          h('td', { class: 'num' }, dmy(x.from)), h('td', { class: 'num' }, dmy(x.to)), h('td', null, x.status)))))) : h('p', { class: 'muted' }, 'لا عقود في هذا التصنيف.'));
  }

  function drawProviders() {
    return d.providers.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['الرمز', 'الاسم', 'الخدمة', 'المركز', 'بداية العقد', 'نهاية العقد', 'الحالة'].map((t) => h('th', null, t)))),
      h('tbody', null, d.providers.map((x) => h('tr', null,
        h('td', null, h('a', { href: `#/providers/${x.id}` }, x.code)), h('td', null, x.name), h('td', null, short(x.service) || '—'), h('td', null, x.center || '—'),
        h('td', { class: 'num' }, dmy(x.from)), h('td', { class: 'num' }, dmy(x.to)),
        h('td', null, h('span', { class: `chip ${x.active ? 'chip-present' : 'chip-absent'}` }, x.active ? 'فعّال' : 'غير فعّال'))))))) : h('p', { class: 'muted' }, 'لا مزوّدي خدمة مرتبطين.');
  }

  function drawVolunteers() {
    return d.volunteers.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['الاسم', 'المركز', 'الحالة'].map((t) => h('th', null, t)))),
      h('tbody', null, d.volunteers.map((x) => h('tr', null, h('td', null, h('a', { href: `#/volunteers/${x.id}/${today.slice(0, 7)}` }, x.name)), h('td', null, x.center || '—'),
        h('td', null, h('span', { class: `chip ${x.active ? 'chip-present' : 'chip-absent'}` }, x.active ? 'نشط' : 'غير نشط'))))))) : h('p', { class: 'muted' }, 'لا متطوعين مرتبطين.');
  }

  function draw() {
    clear(body).append(
      h('div', { class: 'seg-tabs prj-tabs', role: 'tablist' }, tabs.map(([k, t]) => h('button', { type: 'button', role: 'tab', class: `btn${k === tab ? ' btn-primary' : ''}`, 'aria-selected': String(k === tab), onclick: () => { tab = k; draw(); } }, t))),
      tab === 'emp' ? drawEmployees() : tab === 'con' ? drawContracts() : tab === 'prov' ? drawProviders() : drawVolunteers());
  }
  draw();

  const facts = [
    ['الممول', p.donor], ['الاسم بالعربية', p.name_ar],
    ['المدة', p.start_date || p.end_date ? `${dmy(p.start_date)} ← ${dmy(p.end_date)}` : null],
    ['الحالة', p.status === 'active' ? 'نشط' : 'مغلق'],
  ].filter(([, v]) => v);
  return h('div', { class: 'page' },
    h('header', { class: 'page-head' }, h('div', null,
      h('a', { href: '#/projects', class: 'small' }, '→ كل المشاريع'),
      h('h1', { dir: 'auto' }, p.name),
      h('dl', { class: 'prj-facts' }, facts.map(([k, v]) => [h('dt', null, k), h('dd', { dir: 'auto' }, v)])),
      p.aliases.length ? h('details', { class: 'small' }, h('summary', null, `يُعرف أيضاً بـ ${p.aliases.length} ${p.aliases.length === 1 ? 'اسم' : 'أسماء'} أخرى (في العقود والكشوف)`), h('ul', null, p.aliases.map((a) => h('li', { dir: 'auto' }, a)))) : null)),
    body);
}
