// لوحة اليوم (تصميم ديسمبر 2026): «نبض اليوم» في الأعلى، ثم «يحتاج انتباهك» و«شهري»، ثم المراكز وتوقيت الوصول والمتابعة.
// تتغير حسب الدور: الموظف يرى يومه وشهره، والمدير فريقه، والموارد البشرية والمدير العام المؤسسة، والمسؤول معها صحة النظام.
// الأرقام نفسها لا تُكرَّر في أكثر من مكان: كل عنصر يجيب عن سؤال واحد.
import { h, clear, icon, hrs } from '../dom.js';
import { get } from '../api.js';
import { fmt12 } from '../time12.js';
import { groupOf } from './today.js';
import { presenceCounts } from '../presence-lib.js';
import { phaseOf, noneLabel, waitLabel, arrivalBins, nowMinutes, toMin } from '../today-lib.js';
import { summarize, balanceCards } from '../month-summary-lib.js';
import { monthLabel } from '../monthly-report-lib.js';

const ROLE_LABEL = { employee: 'موظف', manager: 'مدير مباشر', hr: 'موارد بشرية', director: 'مدير عام', admin: 'مسؤول النظام' };
export const ORDER = ['present', 'late', 'absent', 'leave', 'off', 'none'];
const LABEL = { present: 'حاضر', late: 'متأخر', absent: 'غياب', leave: 'إجازة أو مهمة', off: 'عطلة' };
const DOT = { present: '#9fd27a', late: '#e6a901', absent: '#ff8f86', leave: '#9cc0ea', off: '#e3d3b8', none: 'rgba(255,255,255,.5)' };
const greeting = () => { const hr = new Date().getHours(); return hr < 12 ? 'صباح الخير' : hr < 18 ? 'مساء الخير' : 'مساء النور'; };
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const dm = (d) => d.slice(5).split('-').reverse().join('/');
const initials = (n) => { const w = String(n || '').trim().split(/\s+/); return w.length > 1 ? `${[...w[0]][0]}.${[...w[w.length - 1].replace(/^ال/, '')][0] || ''}` : ([...(w[0] || '؟')][0]); };

const ACTIONS = {
  manager: [['طلبات فريقي', '#/requests', true], ['متابعة الفريق', '#/work-log/team'], ['سجلي اليومي', '#/work-log']],
  hr: [['الموظفون', '#/employees', true], ['طلبات الإجازة', '#/requests'], ['Timesheet', '#/reports']],
  director: [['Timesheet', '#/reports', true], ['طلبات الإجازة', '#/requests'], ['المراجعة والاتجاهات', '#/insights']],
  admin: [['الموظفون', '#/employees', true], ['الإعدادات', '#/settings'], ['النسخ الاحتياطي', '#/backup']],
};

const NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
/** حلقة نسبة: خلفية ومقطع بقدر النسبة (0–100). */
function ring(pct, size, sw) {
  const r = (size - sw) / 2;
  const c = 2 * Math.PI * r;
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
  svg.append(svgEl('circle', { class: 'bg', cx: size / 2, cy: size / 2, r, fill: 'none', 'stroke-width': sw }));
  // نسبة صفر لا تُرسم (طرف الخط الدائري يظهر نقطة وحده)
  if (pct > 0) svg.append(svgEl('circle', { class: 'fg', cx: size / 2, cy: size / 2, r, fill: 'none', 'stroke-width': sw, 'stroke-dasharray': `${((c * Math.min(100, pct)) / 100).toFixed(1)} ${c.toFixed(1)}` }));
  return svg;
}

/** user: من /api/me. onStatus(g): تصفية الجدول بحالة، onPres(p): بوضع «الآن»، onCenter(c): بمركز. */
export function dashboard({ user, today, onStatus = () => {}, onPres = () => {}, onCenter = () => {} }) {
  const role = user.role;
  const isOrg = ['hr', 'director', 'admin'].includes(role);
  const lead = role !== 'employee';
  const el = h('div', { class: 'td-dash' });
  const hero = h('section', { class: 'td-hero', 'aria-label': 'نبض اليوم' });
  const inbox = h('section', { class: 'td-card', 'aria-label': 'يحتاج انتباهك' });
  const meCard = h('section', { class: 'td-card', 'aria-label': 'شهري', hidden: true });
  const row2 = h('div', { class: 'td-row two' }, inbox, meCard);
  const centersCard = h('section', { class: 'td-card', hidden: true });
  const arriveCard = h('section', { class: 'td-card', hidden: true });
  const watchCard = h('section', { class: 'td-card', hidden: true });
  const row3 = h('div', { class: 'td-row' }, centersCard, arriveCard, watchCard);
  const state = { rows: [], date: today, work: null, att: {}, alerts: null, watch: null, health: {}, me: null };

  // أيقونة «فانوس جديد»: للموارد البشرية والمسؤول، ولمن له فريق يراسله (يُعرف من الخادم)
  let lanternHref = ['hr', 'admin'].includes(role) ? '#/announcements' : null;
  if (!lanternHref && lead) {
    get('/api/announcements/scope').then((r) => { if (r.all || r.team) { lanternHref = ['manager', 'director'].includes(role) ? '#/announcements' : '#/team-message'; drawHero(); } }).catch(() => {});
  }

  const phase = () => phaseOf(state.date, today, state.work, nowMinutes());
  const groupLabel = (g) => (g === 'none' ? noneLabel(phase()) : LABEL[g]);

  function counts() {
    const c = Object.fromEntries(ORDER.map((g) => [g, 0]));
    for (const r of state.rows) c[groupOf(r.status)]++;
    return c;
  }

  // ------------------------------------------------------------------ نبض اليوم
  function drawHero() {
    const hello = h('p', { class: 'td-hello' }, `${greeting()}${user.employeeName ? `، ${firstName(user.employeeName)}` : ''} · ${ROLE_LABEL[role] || role}`);
    const lantern = lanternHref ? h('a', { class: 'dg-lantern', href: lanternHref, title: 'فانوس جديد', 'aria-label': 'إنشاء فانوس جديد' }, icon('lantern')) : null;
    if (!lead) { drawHeroMine(hello, lantern); return; }
    const c = counts();
    const total = state.rows.length;
    const arrived = c.present + c.late;
    const expected = total - c.off;
    const pct = expected > 0 ? Math.round((arrived / expected) * 100) : null;
    const ph = phase();
    const isToday = state.date === today;
    const verb = isToday && ph !== 'after' ? 'وصلوا اليوم' : 'حضروا';
    const subParts = [
      c.none && `${c.none} ${noneLabel(ph)}`, c.late && `${c.late} ${c.late === 1 ? 'متأخر' : 'متأخرون'}`,
      c.absent && (c.absent === 1 ? 'غياب واحد' : `${c.absent} غياب`), c.leave && `${c.leave} في إجازة أو مهمة`, c.off && `${c.off} في عطلة`,
    ].filter(Boolean);
    const pc = presenceCounts(state.rows);
    pc.open = pc.in + pc.out; // بعد انتهاء الدوام: من بقي بلا انصراف (داخل أو خارج مؤقتاً)
    const ended = ph === 'after' || ph === 'past';
    const tile = (id, label) => h('button', { type: 'button', class: pc[id] ? '' : 'dim', disabled: !pc[id], title: 'اعرضهم في الجدول', onclick: () => onPres(id) }, h('b', null, String(pc[id])), h('span', null, label));
    const tiles = ended
      ? [tile('gone', 'انصرف'), tile('open', 'لم يسجّلوا الانصراف'), tile('wait', waitLabel(ph)), tile('rest', 'إجازة أو عطلة')]
      : [tile('in', 'داخل المراكز'), tile('out', 'خرج مؤقتاً'), tile('gone', 'انصرف'), tile('wait', waitLabel(ph))];
    const nowHead = isToday && !ended ? 'الآن في كل المراكز' : isToday ? 'وضع نهاية اليوم' : 'وضع نهاية ذلك اليوم';
    clear(hero).append(
      h('div', { class: 'td-hero-grid' },
        h('div', { class: 'td-hero-main' }, hello,
          h('p', { class: 'td-big' }, total ? `${arrived} من ${expected}` : '—', total ? h('small', null, verb) : null),
          h('p', { class: 'td-hero-sub' }, total ? (subParts.join(' · ') || 'الجميع حاضرون') : 'لا موظفين ضمن صلاحياتك بعد'),
          h('div', { class: 'td-acts' }, (ACTIONS[role] || []).map(([t, href, main]) => h('a', { class: `btn${main ? ' gold' : ''}`, href }, t)), lantern)),
        h('div', { class: 'td-ring', role: 'img', 'aria-label': `نسبة الحضور ${pct ?? '—'}%` }, ring(pct, 168, 14),
          h('div', { class: 'td-ring-t' }, h('b', null, pct === null ? '—' : `${pct}%`), h('span', null, 'نسبة الحضور'))),
        h('div', { class: 'td-now' },
          h('div', { class: 'td-now-h' }, h('span', null, nowHead), isToday ? h('span', null, fmt12(`${String(Math.floor(nowMinutes() / 60)).padStart(2, '0')}:${String(nowMinutes() % 60).padStart(2, '0')}`)) : null),
          tiles)),
      total ? h('div', { class: 'td-seg' },
        h('div', { class: 'td-seg-bar', role: 'img', 'aria-label': ORDER.map((g) => `${groupLabel(g)} ${c[g]}`).join('، ') },
          ORDER.filter((g) => c[g]).map((g) => h('span', { class: g, style: { flex: `${c[g]} 1 0` } }))),
        h('div', { class: 'td-legend' }, ORDER.filter((g) => c[g] || g !== 'off').map((g) => h('button', {
          type: 'button', class: c[g] ? '' : 'zero', disabled: !c[g], title: 'اعرضهم في الجدول', onclick: () => onStatus(g),
        }, h('i', { style: { background: DOT[g] } }), groupLabel(g), ' ', h('b', null, String(c[g])))))) : null);
  }

  /** الموظف: يومه هو (حضوره وانصرافه وصافيه) وإجراءاته */
  function drawHeroMine(hello, lantern) {
    const me = state.rows.find((r) => r.id === user.employeeId) || state.rows[0] || null;
    const ph = phase();
    const g = groupOf(me?.status ?? null);
    const big = me?.checkIn ? `حضرت ${fmt12(me.checkIn)}` : g === 'leave' ? me.status : g === 'off' ? 'يوم عطلة' : g === 'absent' ? 'غياب' : ph === 'after' || ph === 'past' ? 'لا تسجيل في هذا اليوم' : 'لم تسجّل حضورك بعد';
    const sub = me?.departure ? `انصرفت ${fmt12(me.departure)}` : me?.checkIn ? (me.lastType === 'خروج' ? 'خرجت مؤقتاً' : 'أنت داخل المركز الآن') : '';
    const t = (label, v) => h('button', { type: 'button', disabled: true }, h('b', null, v || '—'), h('span', null, label));
    clear(hero).append(h('div', { class: 'td-hero-grid mine' },
      h('div', { class: 'td-hero-main' }, hello, h('p', { class: 'td-big' }, big),
        sub || me?.alert ? h('p', { class: 'td-hero-sub' }, [sub, me?.alert].filter(Boolean).join(' · ')) : null,
        h('div', { class: 'td-acts' },
          h('a', { class: 'btn gold', href: '#/requests' }, 'طلب إجازة أو إذن'),
          user.employeeId != null ? h('a', { class: 'btn', href: `#/employees/${user.employeeId}` }, 'سجل دوامي') : null,
          h('a', { class: 'btn', href: '#/work-log' }, 'ماذا أنجزت اليوم'), lantern)),
      h('div', { class: 'td-now' },
        h('div', { class: 'td-now-h' }, h('span', null, state.date === today ? 'يومي' : 'ذلك اليوم')),
        t('الحضور', fmt12(me?.checkIn)), t('الانصراف', fmt12(me?.departure)), t('الصافي', me?.netHours ? hrs(me.netHours) : ''), t('التأخر', me?.lateMinutes ? `${me.lateMinutes} د` : ''))));
  }

  // ------------------------------------------------------------------ يحتاج انتباهك
  function inboxItems() {
    const a = state.att;
    const al = state.alerts;
    const hl = state.health;
    const items = []; // [tone, icon, title, meta, count, cta, href]
    if (a.requests) items.push(['red', 'inbox', a.requests === 1 ? 'طلب بانتظار قرارك' : 'طلبات بانتظار قرارك', 'إجازات ومغادرات وتأخير تنتظر موافقتك', a.requests, 'مراجعة', '#/requests']);
    if (a.plans) items.push(['red', 'calendar', a.plans === 1 ? 'خطة إجازات بانتظار قرارك' : 'خطط إجازات بانتظار قرارك', 'خطط سنوية قدّمها موظفون', a.plans, 'مراجعة', '#/plans']);
    if (hl.settingsMissing) items.push(['red', 'sliders', 'إعدادات الدوام غير مدخلة', 'حركات البوابة تُحفظ لكنها لا تُحسب حتى تُدخل', '', role === 'admin' ? 'افتح الإعدادات' : '', '#/settings']);
    if (hl.gates?.length) items.push(['red', 'gate', hl.gates.length === 1 ? 'بوابة غير متصلة' : `${hl.gates.length} بوابات غير متصلة`,
      `${hl.gates.map((g) => `${g.name || g.id}${g.center ? ` (${g.center})` : ''}`).join('، ')} · الحركات محفوظة على الجهاز وتصل عند عودة الاتصال`, '', role === 'admin' ? 'الأجهزة' : '', '#/devices']);
    if (hl.noShows?.length) items.push(['gold', 'briefcase', hl.noShows.length === 1 ? 'مزوّد خدمة لم يحضر حصته' : 'مزوّدو خدمة لم يحضروا حصصهم',
      hl.noShows.map((i) => `${i.name}${i.center ? ` (${i.center})` : ''}`).join('، '), hl.noShows.length, 'لوحة المزوّدين', '#/providers']);
    for (const d of hl.due || []) {
      items.push(['gold', 'report', `تقريرك لشهر ${monthLabel(d.month)} لم يُقدَّم`, d.status === 'draft' ? 'عندك مسودة محفوظة' : d.phase === 'soon' ? 'اقترب نهاية الشهر' : 'لم تبدأه بعد', '',
        d.status === 'draft' ? 'أكمله وقدّمه' : 'ابدأ تقريرك', `#/monthly-report/${user.employeeId}/${d.month}`]);
    }
    if (role === 'admin' && hl.backup?.due) items.push(['gold', 'download', 'النسخة الاحتياطية متأخرة', hl.backup.last ? `آخر نسخة قبل ${hl.backup.daysSince} يوماً` : 'لم تُؤخذ نسخة احتياطية بعد', '', 'نزّل نسخة', '#/backup']);
    if (a.review) items.push(['blue', 'check', 'تعديلات في سجل الفريق لتراجعها', 'من «ماذا أنجزت اليوم»', a.review, 'مراجعة', '#/work-log/team']);
    if (al) {
      const week = (d) => d <= addDaysStr(today, 7);
      if (al.providersEnding.length) {
        const w = al.providersEnding.filter((p) => week(p.endDate)).length;
        items.push(['blue', 'briefcase', 'عقود مزوّدي خدمة تنتهي قريباً', `${w ? `${w} هذا الأسبوع · ` : ''}${al.providersEnding.length} خلال 30 يوماً · أقربها ${al.providersEnding[0].name} في ${dm(al.providersEnding[0].endDate)}`, al.providersEnding.length, 'عرض', '#/providers']);
      }
      if (al.staffEnding.length) {
        items.push(['blue', 'users', al.staffEnding.length === 1 ? 'موظف تنتهي خدمته قريباً' : 'موظفون تنتهي خدمتهم قريباً', al.staffEnding.slice(0, 3).map((s) => `${s.name} (${dm(s.endDate)})`).join('، '), al.staffEnding.length, 'عرض', al.staffEnding.length === 1 ? `#/employees/${al.staffEnding[0].id}` : '#/employees']);
      }
      for (const m of al.maternity.slice(0, 3)) {
        items.push(['blue', 'user', m.state === 'returning' ? `تعود ${m.name} من إجازة الأمومة` : m.state === 'needs_hour' ? `${m.name}: ساعة الأمومة غير محددة` : `تنتهي ساعة الأمومة لـ ${m.name}`,
          m.state === 'returning' ? `في ${dm(m.returnDate)}` : m.state === 'needs_hour' ? 'حدّدها من بطاقتها' : `في ${dm(m.hourEnd)}`, '', 'فتح', `#/employees/${m.employeeId}`]);
      }
    }
    return items;
  }

  function drawInbox() {
    const items = inboxItems();
    clear(inbox).append(
      h('div', { class: 'td-card-h' }, h('h2', null, icon('bell'), 'يحتاج انتباهك', items.length ? h('span', { class: 'td-count' }, String(items.length)) : null),
        items.length > 1 ? h('span', { class: 'muted' }, 'مرتّبة حسب الأولوية') : null),
      items.length
        ? h('ul', { class: 'td-inbox' }, items.map(([tone, ic, title, meta, n, cta, href]) => h('li', { class: `td-item ${tone}` },
          h('span', { class: 'td-ico' }, icon(ic)),
          h('span', { class: 'td-item-t' }, h('b', null, title), meta ? h('span', { title: meta }, meta) : null),
          h('span', { class: 'td-item-a' }, n ? h('span', { class: 'td-item-n' }, String(n)) : null, cta ? h('a', { class: `btn btn-sm${tone === 'red' ? ' btn-primary' : ''}`, href }, cta) : null))))
        : h('p', { class: 'td-clear' }, icon('check'), 'لا شيء ينتظرك الآن.'));
  }

  // ------------------------------------------------------------------ شهري
  async function loadMe() {
    if (user.employeeId == null) return;
    const ym = today.slice(0, 7);
    const last = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).toISOString().slice(0, 10);
    const [days, bal] = await Promise.all([
      get(`/api/employees/${user.employeeId}/days?from=${ym}-01&to=${last}`).catch(() => null),
      get(`/api/balances?year=${ym.slice(0, 4)}`).catch(() => null),
    ]);
    if (!days) return;
    state.me = { s: summarize(days.days, today), cards: balanceCards(bal?.employees?.find((e) => e.id === user.employeeId)), ym };
    drawMe();
  }

  function drawMe() {
    const m = state.me;
    meCard.hidden = !m;
    row2.classList.toggle('solo', !m);
    if (!m) return;
    const { s, cards, ym } = m;
    const stat = (label, v, bad) => h('div', { class: bad ? 'bad' : '' }, h('dt', null, label), h('dd', null, v));
    clear(meCard).append(
      h('div', { class: 'td-card-h' }, h('h2', null, icon('user'), `شهري · ${monthLabel(ym).split(' ')[0]}`), h('a', { class: 'muted', href: `#/employees/${user.employeeId}` }, 'التفاصيل')),
      h('div', { class: 'td-me-top' },
        h('div', { class: 'td-mini-ring', role: 'img', 'aria-label': `الساعات المعتمدة ${s.pct ?? '—'}%` }, ring(s.pct, 92, 9),
          h('div', null, h('b', null, s.pct === null ? '—' : `${s.pct}%`), h('span', null, s.required ? `${hrs(s.approved)} من ${hrs(s.required)} س` : 'الساعات'))),
        h('dl', { class: 'td-me-stats' },
          stat('حضور', `${s.present} / ${s.workDays}`), stat('غياب', String(s.absent), s.absent > 0),
          stat('تأخر', s.late ? `${s.late} · ${s.lateMinutes} د` : '0', s.late > 0), stat('إضافي', `${hrs(s.overtime)} س`))),
      cards.length ? h('div', { class: 'td-bal' }, cards.slice(0, 3).map((b) => h('div', null,
        h('span', null, b.label), h('b', null, hrs(b.remaining), h('small', null, ` من ${hrs(b.total)}`)),
        h('i', null, h('span', { style: { width: `${b.total ? Math.max(0, Math.min(100, (b.remaining / b.total) * 100)) : 0}%` } }))))) : null,
      h('div', { class: 'td-links' }, h('a', { class: 'btn btn-sm btn-primary', href: '#/requests' }, 'طلب إجازة أو إذن'), h('a', { class: 'btn btn-sm', href: '#/work-log' }, 'ماذا أنجزت اليوم')));
  }

  // ------------------------------------------------------------------ المراكز
  function drawCenters() {
    const by = new Map();
    for (const r of state.rows) {
      const c = r.center || 'بلا مركز';
      if (!by.has(c)) by.set(c, { n: Object.fromEntries(ORDER.map((g) => [g, 0])), rows: [] });
      const e = by.get(c);
      e.n[groupOf(r.status)]++;
      e.rows.push(r);
    }
    centersCard.hidden = !isOrg || by.size < 2;
    if (centersCard.hidden) return;
    clear(centersCard).append(
      h('div', { class: 'td-card-h' }, h('h2', null, icon('gate'), 'المراكز'), h('span', { class: 'muted' }, 'حضروا من المتوقَّعين')),
      h('ul', { class: 'td-centers' }, [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ar')).map(([name, { n, rows }]) => {
        const tot = ORDER.reduce((s, g) => s + n[g], 0);
        const p = presenceCounts(rows);
        return h('li', null, h('button', {
          type: 'button', class: 'td-center', onclick: () => onCenter(name === 'بلا مركز' ? '' : name),
          title: `داخل ${p.in} · خرج ${p.out} · انصرف ${p.gone} · ${waitLabel(phase())} ${p.wait} — اضغط لعرضهم`,
        }, h('b', null, name), h('span', { class: 'r' }, `${n.present + n.late}`, h('em', null, ` من ${tot - n.off}`)),
        h('span', { class: 'td-bar' }, ['present', 'late', 'absent', 'leave'].filter((g) => n[g]).map((g) => h('span', { class: g, style: { width: `${(n[g] / tot) * 100}%` } })))));
      })));
  }

  // ------------------------------------------------------------------ توقيت الوصول
  function drawArrivals() {
    const times = state.rows.map((r) => r.checkIn).filter(Boolean);
    arriveCard.hidden = !lead || !state.work || !times.length;
    if (arriveCard.hidden) return;
    const { bins, linePct, avg } = arrivalBins(times, state.work);
    const max = Math.max(...bins.map((b) => b.n));
    const late = state.rows.filter((r) => r.status === 'متأخر');
    const lateMin = late.reduce((s, r) => s + (r.lateMinutes || 0), 0);
    const onTime = state.rows.filter((r) => r.status === 'حاضر').length;
    const lateFrom = toMin(state.work.start) + (state.work.toleranceMinutes || 0);
    const lf = `${String(Math.floor(lateFrom / 60)).padStart(2, '0')}:${String(lateFrom % 60).padStart(2, '0')}`;
    clear(arriveCard).append(
      h('div', { class: 'td-card-h' }, h('h2', null, icon('clock'), state.date === today ? 'توقيت الوصول اليوم' : 'توقيت الوصول'), h('span', { class: 'muted' }, 'كل 10 دقائق')),
      h('div', { class: 'td-hist', role: 'img', 'aria-label': bins.filter((b) => b.n).map((b) => `${fmt12(b.from)}: ${b.n}`).join('، ') },
        h('i', { class: 'td-hist-line', style: { insetInlineStart: `${linePct}%` } }, h('em', null, `بعد ${fmt12(lf)} تأخر`)),
        bins.map((b) => h('span', { class: b.n ? (b.late ? 'late' : '') : 'zero', style: { height: `${b.n ? Math.max(4, (b.n / max) * 100) : 2}%` }, title: `${fmt12(b.from)}: ${b.n}` }, b.n ? h('b', null, String(b.n)) : null))),
      h('div', { class: 'td-hist-x' }, bins.map((b, i) => h('span', null, i % 2 === 0 ? fmt12(b.from).replace(/ [صم]$/, '') : ''))),
      h('div', { class: 'td-facts' },
        avg ? h('span', null, 'متوسط الوصول ', h('b', null, fmt12(avg))) : null,
        h('span', null, 'في الموعد ', h('b', null, String(onTime))),
        late.length ? h('span', null, 'تأخروا ', h('b', null, String(late.length)), ' · مجموع ', h('b', null, `${lateMin} د`)) : h('span', null, 'لا تأخر')));
  }

  // ------------------------------------------------------------------ يحتاج متابعة
  function drawWatch() {
    const w = state.watch;
    watchCard.hidden = !w;
    if (!w) return;
    const people = w.people.slice(0, 6);
    clear(watchCard).append(
      h('div', { class: 'td-card-h' }, h('h2', null, icon('eye'), 'يحتاج متابعة هذا الشهر'), h('span', { class: 'muted' }, 'حتى أمس')),
      w.totals.pct !== null ? h('div', { class: 'td-commit' },
        h('div', null, h('span', null, 'الالتزام بالساعات'), h('b', null, `${w.totals.pct}%`)),
        h('i', { role: 'progressbar', 'aria-valuenow': String(w.totals.pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { style: { width: `${Math.min(100, w.totals.pct)}%` } }))) : null,
      people.length
        ? h('ul', { class: 'td-watch' }, people.map((p) => h('li', null,
          h('span', { class: 'td-av' }, initials(p.name)),
          h('a', { class: 'who', href: `#/employees/${p.id}` }, h('b', null, p.name), p.center ? h('span', null, p.center) : null),
          p.absent ? h('span', { class: 'chip chip-absent' }, `غياب ${p.absent}`) : null,
          p.late ? h('span', { class: 'chip chip-late' }, `تأخر ${p.late} · ${p.lateMinutes} د`) : null)))
        : h('p', { class: 'td-clear' }, icon('check'), 'لا غياب ولا تأخر متكرر حتى أمس.'),
      w.people.length > people.length ? h('a', { class: 'td-more', href: '#/insights' }, `عرض الكل (${w.people.length})`) : null);
  }

  function redraw() { drawHero(); drawInbox(); drawMe(); drawCenters(); drawArrivals(); drawWatch(); }

  el.append(hero, row2, row3);
  redraw();
  loadMe();

  // البيانات المساندة تصل متفرقة ولا تعطّل اللوحة إن تعذّرت
  if (lead) {
    get('/api/dashboard/watch').then((r) => { state.watch = r; drawWatch(); }).catch(() => {});
    const req = get('/api/requests/meta').then((r) => { state.att.requests = r.pending || 0; }).catch(() => {});
    const pl = get('/api/plans/meta').then((r) => { state.att.plans = r.pending || 0; }).catch(() => {});
    const wl = user.employeeId != null ? get(`/api/work-log/team?month=${today.slice(0, 7)}`).then((r) => { if (r.members.length) state.att.review = r.members.reduce((s, m) => s + m.toReview, 0); }).catch(() => {}) : Promise.resolve();
    Promise.all([req, pl, wl]).then(drawInbox);
  }
  if (isOrg) get('/api/dashboard/alerts').then((r) => { state.alerts = r; drawInbox(); }).catch(() => {});

  return {
    el,
    /** صفوف اليوم المعروض وساعات الدوام (من /api/day) */
    setDay({ rows, date, work }) { state.rows = rows; state.date = date; state.work = work ?? null; drawHero(); drawCenters(); drawArrivals(); },
    /** صحة النظام وما يخص اليوم الحالي: البوابات، المزوّدون الغائبون، النسخ الاحتياطي، التقارير المستحقة، إعدادات الدوام */
    setHealth(hl) { state.health = { ...state.health, ...hl }; drawInbox(); },
    phase,
  };
}

function addDaysStr(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
