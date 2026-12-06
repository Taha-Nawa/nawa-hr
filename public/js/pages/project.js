// صفحة مشروع واحد: بطاقة تعريف، ومؤشرات سريعة، ثم تبويبات: الموظفون (خط زمني لكل موظف مع تنقّله بين المشاريع)،
// العقود (لمن له صلاحيتها، بلا بيانات مالية)، مزوّدو الخدمة، المتطوعون.
import { h, clear } from '../dom.js';
import { get } from '../api.js';
import { initials } from '../employee-lib.js';

const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
const pct = (s) => `${Math.round(s * 10000) / 100}%`;
const phaseOf = (from, to, today) => (to < today ? 'past' : from > today ? 'next' : 'now');
const PHASE = { now: 'حالي', past: 'منتهٍ', next: 'قادم' };
const short = (s, n = 48) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
// سياسة أمان المحتوى تمنع خاصية style النصية؛ الضبط عبر CSSOM مسموح
const styled = (el, props) => { Object.assign(el.style, props); return el; };
// اسم الممول المختصر: الاختصار بين القوسين إن وُجد (GIZ، RCDP، BROT)
const donorShort = (d) => (d ? (d.match(/\(([A-Za-z]{2,10})\)/)?.[1] || short(d, 26)) : '');
const otherLabel = (o) => donorShort(o.donor) || short(o.nameAr, 30) || short(o.funder.split('/')[0].trim(), 30);
const num = (n) => new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 2 }).format(n);

function kpi(label, value, hint, tone = '') {
  return h('div', { class: `pj-kpi ${tone}` }, h('span', { class: 'pj-kpi-l' }, label), h('b', { class: 'pj-kpi-v' }, value), hint ? h('span', { class: 'pj-kpi-h' }, hint) : null);
}

function pills(value, onChange, opts) {
  return h('div', { class: 'pj-pills', role: 'group' }, opts.map(([v, t, n]) => h('button', {
    type: 'button', class: `pj-pill${v === value ? ' on' : ''}`, 'aria-pressed': String(v === value), onclick: () => onChange(v),
  }, t, n != null ? h('span', { class: 'pj-pill-n' }, String(n)) : null)));
}

const empty = (text) => h('div', { class: 'pj-empty' }, text);

export default async function render({ params }) {
  const id = Number(params.id);
  let d;
  try {
    d = await get(`/api/projects/${id}`);
  } catch (e) {
    return h('div', { class: 'page' }, h('div', { class: 'notice notice-err' }, e.message));
  }
  const { project: p, today } = d;

  // ------------------------------------------------ صف لكل موظف بكل فتراته على المشروع
  const people = new Map();
  for (const a of d.allocations) {
    if (!people.has(a.employeeId)) people.set(a.employeeId, { ...a, segs: [] });
    people.get(a.employeeId).segs.push(a);
  }
  const RANK = { now: 0, next: 1, past: 2 };
  for (const e of people.values()) {
    e.segs.sort((x, y) => (x.from < y.from ? -1 : 1));
    // من انتهت خدمته لا يُحسب حالياً على المشروع حتى لو بقي توزيعه مفتوحاً (يُنبَّه عليه لتصحيحه)
    e.ended = e.employeeStatus !== 'active';
    e.stale = e.ended && e.segs.some((s) => s.to >= today);
    e.phases = new Set(e.segs.map((s) => (e.ended ? 'past' : phaseOf(s.from, s.to, today))));
    e.phase = [...e.phases].sort((x, y) => RANK[x] - RANK[y])[0];
    e.main = e.segs.find((s) => phaseOf(s.from, s.to, today) === e.phase) || e.segs[e.segs.length - 1];
    const mine = d.others.filter((o) => o.employeeId === e.employeeId);
    const first = e.segs[0].from;
    const last = e.segs[e.segs.length - 1].to;
    e.before = mine.filter((o) => o.to < first).sort((x, y) => (x.to < y.to ? 1 : -1))[0];
    e.after = mine.filter((o) => o.from > last).sort((x, y) => (x.from > y.from ? 1 : -1))[0];
    e.along = mine.filter((o) => e.segs.some((s) => o.from <= s.to && o.to >= s.from));
  }
  const all = [...people.values()].sort((x, y) => RANK[x.phase] - RANK[y.phase] || x.name.localeCompare(y.name, 'ar'));
  const count = (ph) => all.filter((e) => e.phases.has(ph)).length;
  const fte = d.allocations.filter((a) => a.employeeStatus === 'active' && phaseOf(a.from, a.to, today) === 'now').reduce((s, a) => s + a.share, 0);
  const stale = all.filter((e) => e.stale);
  const liveCon = (x) => x.from && x.to && phaseOf(x.from, x.to, today) === 'now';

  // ------------------------------------------------ المحور الزمني المشترك
  const segsAll = d.allocations;
  const axStart = segsAll.length ? segsAll.reduce((m, r) => (r.from < m ? r.from : m), segsAll[0].from) : today;
  const axEnd = segsAll.length ? segsAll.reduce((m, r) => (r.to > m ? r.to : m), segsAll[0].to) : today;
  const a0 = dayNum(axStart);
  const span = Math.max(1, dayNum(axEnd) - a0 + 1);
  const pos = (dd) => Math.min(100, Math.max(0, ((dayNum(dd) - a0) / span) * 100));
  const showToday = today >= axStart && today <= axEnd;

  function axis() {
    const ticks = [];
    for (let y = +axStart.slice(0, 4); y <= +axEnd.slice(0, 4); y++) if (`${y}-01-01` >= axStart) ticks.push(y);
    return h('div', { class: 'pj-axis' },
      ticks.map((y) => styled(h('span', { class: 'pj-tick' }, String(y)), { insetInlineStart: `${pos(`${y}-01-01`)}%` })),
      null);
  }

  function track(e) {
    return h('div', { class: 'pj-track', role: 'img', 'aria-label': e.segs.map((s) => `${pct(s.share)} من ${dmy(s.from)} إلى ${dmy(s.to)}`).join('، ') },
      showToday ? styled(h('i', { class: 'pj-now' }), { insetInlineStart: `${pos(today)}%` }) : null,
      e.segs.map((s) => {
        const l = pos(s.from);
        const r = pos(s.to);
        return styled(h('span', { class: `pj-seg ${phaseOf(s.from, s.to, today)}`, title: `${pct(s.share)} · ${dmy(s.from)} ← ${dmy(s.to)}` }, s.share < 1 ? pct(s.share) : ''),
          { insetInlineStart: `${l}%`, width: `max(6px, ${r - l}%)` });
      }));
  }

  const moveChip = (kind, o) => h('span', { class: `pj-move ${kind}`, title: `${o.funder}\n${pct(o.share)} · ${dmy(o.from)} ← ${dmy(o.to)}` },
    h('span', { class: 'pj-move-k' }, { before: 'جاء من', along: 'بالتزامن مع', after: 'انتقل إلى' }[kind]),
    o.projectId ? h('a', { href: `#/projects/${o.projectId}` }, otherLabel(o)) : h('span', null, otherLabel(o)),
    h('span', { class: 'pj-move-p' }, pct(o.share)));

  // ------------------------------------------------ التبويبات
  // التبويب من الرابط (#/projects/5/prov) كي تفتح الروابط والأرقام على المكان المقصود مباشرة
  const TAB_KEYS = ['emp', 'con', 'prov', 'vol'];
  let tab = TAB_KEYS.includes(params.tab) && (params.tab !== 'con' || d.contracts) ? params.tab : 'emp';
  let empFilter = count('now') ? 'now' : 'all';
  let conFilter = 'now';
  let provFilter = d.providers.some((x) => x.active) ? 'live' : 'all';
  const panel = h('section', { class: 'pj-panel', role: 'tabpanel' });
  const tabsBar = h('div', { class: 'pj-tabs', role: 'tablist' });
  const TABS = [
    ['emp', 'الموظفون', all.length],
    ...(d.contracts ? [['con', 'العقود', d.contracts.length]] : []),
    ['prov', 'مزوّدو الخدمة', d.providers.length],
    ['vol', 'المتطوعون', d.volunteers.length],
  ];

  function drawEmployees() {
    const rows = all.filter((e) => empFilter === 'all' || e.phases.has(empFilter));
    return [
      stale.length ? h('div', { class: 'pj-alert', role: 'note' }, h('b', null, stale.length === 1 ? 'موظف واحد انتهت خدمته وما زال توزيعه على المشروع مفتوحاً. ' : `${stale.length} موظفين انتهت خدمتهم وما زال توزيعهم على المشروع مفتوحاً. `),
        'لا يُحسبون ضمن الحاليين ولا التحميل الفعلي هنا. أغلق توزيع كل منهم بتاريخ انتهاء خدمته من بطاقته حتى لا يظهر في التايم شيت والتقارير.') : null,
      h('div', { class: 'pj-bar' },
        pills(empFilter, (v) => { empFilter = v; draw(); }, [['now', 'الحاليون', count('now')], ['next', 'القادمون', count('next')], ['past', 'السابقون', count('past')], ['all', 'الكل', all.length]]),
        h('div', { class: 'pj-legend' },
          h('span', null, h('i', { class: 'pj-dot now' }), 'حالي'), h('span', null, h('i', { class: 'pj-dot next' }), 'قادم'),
          h('span', null, h('i', { class: 'pj-dot past' }), 'منتهٍ'), showToday ? h('span', null, h('i', { class: 'pj-dot today' }), 'اليوم') : null)),
      rows.length ? h('div', { class: 'pj-list' },
        h('div', { class: 'pj-row pj-head' }, h('span', null, 'الموظف'), axis(), h('span', { class: 'pj-c' }, 'النسبة')),
        rows.map((e) => h('article', { class: `pj-row ${e.phase}` },
          h('a', { class: 'pj-who', href: `#/employees/${e.employeeId}` },
            e.photo ? h('img', { class: 'pj-av', src: e.photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (ev) => ev.target.replaceWith(h('span', { class: 'pj-av' }, initials(e.name))) }) : h('span', { class: 'pj-av' }, initials(e.name)),
            h('span', { class: 'pj-who-t' }, h('b', null, e.name),
              h('small', null, [e.jobTitle, e.code].filter(Boolean).join(' · '), e.employeeStatus !== 'active' ? ' · انتهت خدمته' : ''))),
          h('div', { class: 'pj-time' }, track(e),
            h('div', { class: 'pj-when' }, h('span', { class: `pj-state ${e.phase}` }, e.ended ? 'انتهت خدمته' : PHASE[e.phase]),
              e.stale ? h('span', { class: 'pj-warn' }, 'التوزيع ما زال مفتوحاً — يحتاج إغلاقاً') : null,
              e.segs.map((s) => h('span', { class: 'pj-range' }, `${dmy(s.from)} ← ${dmy(s.to)}`))),
            e.before || e.along.length || e.after ? h('div', { class: 'pj-moves' },
              e.before ? moveChip('before', e.before) : null, e.along.map((o) => moveChip('along', o)), e.after ? moveChip('after', e.after) : null) : null),
          h('span', { class: `pj-share${e.main.share < 1 ? ' part' : ''}` }, pct(e.main.share))))) : empty('لا موظفين في هذا التصنيف.'),
      h('p', { class: 'pj-note' }, 'المصدر: «توزيع الموظف على المشاريع» في بطاقة كل موظف، وعليه يُبنى التايم شيت. «بالتزامن مع» تعني أن الموظف محمَّل على مشروع آخر بنسبة في الفترة نفسها.'),
    ];
  }

  const statusTone = (s) => (!s ? '' : /منجز|مكتمل/.test(s) ? 'done' : /منت|مفسوخ/.test(s) ? 'off' : 'live');

  function drawContracts() {
    const rows = d.contracts.filter((x) => conFilter === 'all' || liveCon(x));
    return [
      h('div', { class: 'pj-bar' }, pills(conFilter, (v) => { conFilter = v; draw(); }, [['now', 'السارية اليوم', d.contracts.filter(liveCon).length], ['all', 'كل العقود', d.contracts.length]])),
      rows.length ? h('div', { class: 'pj-cards' }, rows.map((x) => h('article', { class: 'pj-card' },
        h('div', { class: 'pj-card-top' }, h('span', { class: 'pj-card-n' }, x.seq != null ? `عقد ${x.seq}` : 'عقد'), h('span', { class: `pj-badge ${statusTone(x.status)}` }, x.status || '—')),
        h('b', { class: 'pj-card-t' }, x.name),
        h('span', { class: 'pj-card-s' }, short(x.service, 70) || '—'),
        h('span', { class: 'pj-card-d' }, `${dmy(x.from)} ← ${dmy(x.to)}`)))) : empty('لا عقود في هذا التصنيف.'),
      h('p', { class: 'pj-note' }, 'اسم المشروع داخل كل عقد يبقى كما كُتب عند توقيعه. لا تظهر هنا أي مبالغ أو بيانات بنكية؛ التفاصيل في وحدة العقود.'),
    ];
  }

  function drawProviders() {
    const rows = d.providers.filter((x) => provFilter === 'all' || x.active);
    return [
      h('div', { class: 'pj-bar' }, pills(provFilter, (v) => { provFilter = v; draw(); }, [['live', 'الفعّالون', d.providers.filter((x) => x.active).length], ['all', 'الكل', d.providers.length]])),
      rows.length ? h('div', { class: 'pj-cards' }, rows.map((x) => h('a', { class: 'pj-card link', href: `#/providers/${x.id}` },
      h('div', { class: 'pj-card-top' }, h('span', { class: 'pj-card-n' }, x.code), h('span', { class: `pj-badge ${x.active ? 'live' : 'off'}` }, x.active ? 'فعّال' : 'غير فعّال')),
      h('b', { class: 'pj-card-t' }, x.name),
      h('span', { class: 'pj-card-s' }, [short(x.service, 50), x.center].filter(Boolean).join(' · ') || '—'),
      h('span', { class: 'pj-card-d' }, `${dmy(x.from)} ← ${dmy(x.to)}`)))) : empty('لا مزوّدي خدمة في هذا التصنيف.'),
    ];
  }

  function drawVolunteers() {
    return d.volunteers.length ? h('div', { class: 'pj-cards' }, d.volunteers.map((x) => h('a', { class: 'pj-card link', href: `#/volunteers/${x.id}/${today.slice(0, 7)}` },
      h('div', { class: 'pj-card-top' }, h('span', { class: 'pj-card-n' }, x.center || '—'), h('span', { class: `pj-badge ${x.active ? 'live' : 'off'}` }, x.active ? 'نشط' : 'غير نشط')),
      h('b', { class: 'pj-card-t' }, x.name)))) : empty('لا متطوعين مرتبطين بهذا المشروع.');
  }

  function draw() {
    clear(tabsBar).append(...TABS.map(([k, t, n]) => h('button', { type: 'button', role: 'tab', class: `pj-tab${k === tab ? ' on' : ''}`, 'aria-selected': String(k === tab), onclick: () => {
      tab = k;
      // تحديث الرابط دون إعادة تحميل الصفحة، فيبقى زر الرجوع ونسخ الرابط يعملان
      history.replaceState(null, '', `#/projects/${id}${k === 'emp' ? '' : `/${k}`}`);
      draw();
    } },
      t, h('span', { class: 'pj-tab-n' }, String(n)))));
    clear(panel).append(...[].concat(tab === 'emp' ? drawEmployees() : tab === 'con' ? drawContracts() : tab === 'prov' ? drawProviders() : drawVolunteers()));
  }
  draw();

  // ------------------------------------------------ الرأس والمؤشرات
  const hero = h('header', { class: 'pj-hero' },
    h('a', { class: 'pj-back', href: '#/projects' }, '→ كل المشاريع'),
    h('div', { class: 'pj-eyebrow' },
      p.donor ? h('span', { class: 'pj-donor', dir: 'auto', title: p.donor }, p.donor) : null,
      h('span', { class: `pj-badge ${p.status === 'active' ? 'live' : 'off'}` }, p.status === 'active' ? 'مشروع نشط' : 'مشروع مغلق')),
    h('h1', { class: 'pj-title', dir: 'auto' }, p.name_ar || p.name),
    p.name_ar ? h('p', { class: 'pj-en', dir: 'ltr', lang: 'en' }, p.name) : null,
    h('div', { class: 'pj-meta' },
      h('span', null, h('b', null, 'مدة المشروع: '), p.start_date || p.end_date ? `${dmy(p.start_date)} ← ${dmy(p.end_date)}` : 'غير محددة بعد'),
      p.aliases.length ? h('details', { class: 'pj-alias' }, h('summary', null, `يظهر في العقود والكشوف بـ ${p.aliases.length} ${p.aliases.length === 1 ? 'اسم آخر' : 'أسماء أخرى'}`),
        h('ul', null, p.aliases.map((x) => h('li', { dir: 'auto' }, x)))) : null));

  const kpis = h('div', { class: 'pj-kpis' },
    kpi('الموظفون الحاليون', String(count('now')), `من أصل ${all.length} على المشروع`, 'red'),
    kpi('التحميل الفعلي', num(fte), 'ما يعادل موظفين بدوام كامل', 'gold'),
    d.contracts ? kpi('العقود السارية', String(d.contracts.filter(liveCon).length), `من أصل ${d.contracts.length} عقداً`) : null,
    kpi('مزوّدو الخدمة الفعّالون', String(d.providers.filter((x) => x.active).length), `من أصل ${d.providers.length}`),
    d.volunteers.length ? kpi('المتطوعون', String(d.volunteers.length)) : null);

  return h('div', { class: 'page pj' }, hero, kpis, tabsBar, panel);
}
