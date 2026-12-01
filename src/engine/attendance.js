/**
 * محرك الحساب اليومي — نقل حرفي لمنطق ورقة «سجل الدوام اليومي» في ملف الإدارة.
 *
 * دالة نقية: لا قاعدة بيانات ولا شبكة ولا ساعة نظام. تعمل كما هي على Node وعلى Cloudflare Workers.
 * كل القواعد (بداية/نهاية الدوام، السماحية، أيام العطلة، أنواع الإجازات) تأتي من `settings`
 * ولا يوجد أي رقم مكتوب داخل الكود.
 *
 * القواعد مطابقة للصيغ الحالية في ورقة «سجل الدوام اليومي» (نسخة 2026 المعتمدة، انظر docs/DECISIONS.md):
 *  - التأخير بالدقائق يُحسب من بداية الدوام مباشرة. إن كان التأخير ضمن السماحية (أكبر من صفر وحتى السماحية)
 *    يُضاف إلى الساعات المعتمدة فلا يُسجَّل عجزاً؛ وإن تجاوزها فلا يُسامَح ويُخصم كاملاً وتصير الحالة «متأخر».
 *  - الساعات المعتمدة لا تتجاوز الساعات المطلوبة؛ ما زاد عنها يظهر إضافياً.
 *  - «الخروج» المعروض هو أول خروج و«العودة» هي آخر عودة، لكن ساعات المغادرة تُجمع من كل الأزواج
 *    إذا تساوى عدد الخروج وعدد العودة، وإلا تُحتسب صفراً ويظهر تنبيه «خروج بلا عودة».
 *  - يوم مضى انتهى دوامه وآخر حركة فيه «خروج» بلا عودة: يُعدّ وقت ذلك الخروج وقت الانصراف الفعلي (input.dayEnded)، فلا يبقى في «لم ينصرفوا».
 *  - يوم فيه حضور بلا انصراف: ساعات التواجد = 0 (يظهر عجز كامل + تنبيه) حتى يُصحَّح يدوياً.
 */

export const DAY_WORK = 'عمل';
export const DAY_HOLIDAY = 'عطلة رسمية';
export const MOVE = { IN: 'حضور', OUT: 'خروج', RETURN: 'عودة', DEPART: 'انصراف' };
export const STATUS = { ABSENT: 'غياب', LATE: 'متأخر', PRESENT: 'حاضر' };
export const ALERT = {
  NO_DEPARTURE: 'انصراف غير مسجّل',
  NO_CHECKIN: 'حضور غير مسجّل',
  EXIT_NO_RETURN: 'خروج بلا عودة',
};

/** "HH:MM" -> دقائق منذ منتصف الليل (أو null) */
export function toMin(hhmm) {
  if (hhmm === null || hhmm === undefined || hhmm === '') return null;
  const [h, m] = String(hhmm).split(':');
  return Number(h) * 60 + Number(m);
}

/** دقائق -> "HH:MM" (أو null) */
export function toHHMM(min) {
  if (min === null || min === undefined) return null;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** مثل ROUND(x, 2) في إكسل للقيم غير السالبة */
export function round2(x) {
  return Math.round(x * 100 + 1e-9) / 100;
}

/** الساعات الرسمية اليومية = (نهاية - بداية) */
export function officialHours(settings) {
  return round2((toMin(settings.end) - toMin(settings.start)) / 60);
}

/**
 * نوع اليوم: عطلة رسمية إن وُجد التاريخ في قائمة العطل، وإلا حسب يوم الأسبوع من الإعدادات.
 * settings.weekdays: مصفوفة من 7 عناصر (الأحد..السبت) قيمة كل منها «عمل» أو «عطلة أسبوعية».
 */
export function dayTypeOf(date, settings, holidays = new Set()) {
  if (holidays.has(date)) return DAY_HOLIDAY;
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = الأحد
  return settings.weekdays[dow];
}

const has = (v) => v !== null && v !== undefined && v !== '';
const sum = (a) => a.reduce((s, x) => s + x, 0);

/**
 * @param {object} input
 * @param {string} input.date                 YYYY-MM-DD
 * @param {string} input.dayType              ناتج dayTypeOf
 * @param {{type:string,time:string}[]} input.movements  حركات هذا الموظف في هذا اليوم فقط
 * @param {{in?:string,out?:string,ret?:string,dep?:string}} [input.manual]  تصحيحات يدوية (لها الأولوية)
 * @param {string} [input.leaveType]          نوع الإجازة المعتمدة لهذا اليوم أو ''
 * @param {{exit?:number,late?:number}} [input.permit]  دقائق أذونات المغادرة والتأخير المعتمدة لهذا اليوم (تُعفى من العجز والتأخير)
 * @param {string} [input.dismissAt]          إخلاء فوري معلَن لهذا اليوم (HH:MM): ينتهي الدوام الفعلي عنده، فلا عجز ولا انصراف مبكر لمن بقي حتى ذلك الوقت،
 *                                            ومن لم يسجّل انصرافه يُعدّ منصرفاً عنده. لا أثر له على يوم عليه إجازة (تُحتسب الإجازة يوماً كاملاً).
 * @param {'start'|'end'|null} [input.matHour] ساعة الأمومة سارية في هذا اليوم: تُقصَّر ساعات الدوام المطلوبة ساعة من أوله أو آخره
 * @param {boolean} [input.exception]       دوام استثنائي معتمد (work_exceptions.counted = 1) في يوم عطلة
 * @param {boolean} [input.dayEnded]        انتهى هذا اليوم (تاريخه قبل اليوم الحالي): الخروج الأخير بلا عودة يصير انصرافاً
 * @param {object} settings
 */
export function computeDay(input, settings) {
  const manual = input.manual || {};
  const leaveType = input.leaveType || '';
  const dayType = input.dayType;

  const times = (type) => input.movements.filter((m) => m.type === type).map((m) => toMin(m.time));
  const ins = times(MOVE.IN);
  let outs = times(MOVE.OUT);
  const rets = times(MOVE.RETURN);
  const deps = times(MOVE.DEPART);

  const checkIn = has(manual.in) ? toMin(manual.in) : ins.length ? Math.min(...ins) : null;
  let exitFirst = has(manual.out) ? toMin(manual.out) : outs.length ? Math.min(...outs) : null;
  const returnLast = has(manual.ret) ? toMin(manual.ret) : rets.length ? Math.max(...rets) : null;
  let departure = has(manual.dep) ? toMin(manual.dep) : deps.length ? Math.max(...deps) : null;

  // خرج ولم يعد حتى انتهى اليوم: وقت آخر خروج هو انصرافه الفعلي، ولا يُحسب خروجاً مفتوحاً (فلا تنبيه «خروج بلا عودة» ولا «انصراف غير مسجّل»)
  if (input.dayEnded === true && departure === null && checkIn !== null && outs.length > 0 && !has(manual.out) && !has(manual.ret)) {
    const lastOut = Math.max(...outs);
    if (lastOut > (rets.length ? Math.max(...rets) : -1) && lastOut > checkIn) {
      departure = lastOut;
      outs = outs.filter((x, i) => i !== outs.lastIndexOf(lastOut));
      exitFirst = outs.length ? Math.min(...outs) : null;
    }
  }

  // الإخلاء الفوري: يسري على يوم دوام بلا إجازة فقط. نهاية الدوام الفعلية = وقت الإخلاء، ومن حضر قبله ولم يسجّل انصرافاً يُعدّ منصرفاً عنده.
  const dismissMin = has(input.dismissAt) && dayType === DAY_WORK && leaveType === '' ? toMin(input.dismissAt) : null;
  let eff = dismissMin !== null && dismissMin < toMin(settings.end) ? { ...settings, end: toHHMM(dismissMin) } : settings;
  // ساعة الأمومة (للموظفة بعد إجازة الوضع): يُقصَّر دوامها ساعة في أوله أو آخره، فلا تأخر ولا انصراف مبكر على تلك الساعة
  if (dayType === DAY_WORK && leaveType === '' && (input.matHour === 'start' || input.matHour === 'end')) {
    eff = input.matHour === 'start' ? { ...eff, start: toHHMM(toMin(eff.start) + 60) } : { ...eff, end: toHHMM(toMin(eff.end) - 60) };
  }
  if (eff !== settings && checkIn !== null && checkIn < dismissMin && departure === null) departure = dismissMin;

  const anyManual = has(manual.in) || has(manual.out) || has(manual.ret) || has(manual.dep);
  const source = anyManual ? 'يدوي' : ins.length + deps.length > 0 ? 'بطاقة' : '—';

  const presenceHours =
    checkIn !== null && departure !== null ? round2(Math.max(0, departure - checkIn) / 60) : 0;

  let exitHours = 0;
  if (has(manual.out) && has(manual.ret)) {
    exitHours = round2(Math.max(0, toMin(manual.ret) - toMin(manual.out)) / 60);
  } else if (outs.length > 0 && outs.length === rets.length) {
    exitHours = round2(Math.max(0, sum(rets) - sum(outs)) / 60);
  }

  const netHours = round2(Math.max(0, presenceHours - exitHours));
  const isWork = dayType === DAY_WORK;
  // دوام استثنائي معتمد في يوم عطلة: يُحتسب ما عمله فعلاً حتى الساعات الرسمية، بلا عجز ولا تأخير ولا انصراف مبكر؛ وما زاد إضافي.
  const exc = input.exception === true && !isWork;
  const requiredHours = isWork ? officialHours(eff) : exc ? Math.min(officialHours(settings), netHours) : 0;

  // الساعات المعتمدة والإضافي (مطابق لعمودي «الساعات المعتمدة» و«الإضافي» في إكسل):
  //  - بلا إجازة: min(المطلوب، الصافي + دقائق التأخير المسموحة/60)، والباقي إضافي
  //  - إجازة محتسبة: المطلوب كاملاً، وما زاد عن الصافي فوق المطلوب إضافي
  //  - إجازة غير محتسبة: min(المطلوب، الصافي)
  const start0 = toMin(eff.start);
  const lateGross = !isWork || checkIn === null || leaveType !== '' ? 0 : Math.max(0, checkIn - start0);
  // الأذونات المعتمدة: إذن التأخير يعفي من دقائق التأخير بمقداره، وكل إذن (مغادرة/تأخير) يعوّض نقص الساعات بقدر نقصه الفعلي
  // ولا يعوّض غياب اليوم كله (يلزم حضور). بلا أذونات تبقى النتائج كما في إكسل تماماً.
  const permitExit = Math.max(0, input.permit?.exit || 0);
  const permitLate = Math.max(0, input.permit?.late || 0);
  const lateRaw = Math.max(0, lateGross - permitLate);
  const permitHours = isWork && leaveType === '' && checkIn !== null ? (permitExit + permitLate) / 60 : 0;
  const forgiven = leaveType === '' && lateRaw > 0 && lateRaw <= settings.toleranceMinutes ? lateRaw / 60 : 0;
  const counted = leaveType !== '' && settings.leaveTypes[leaveType] === true;
  // سماحية الخروج المبكر (منفصلة عن سماحية التأخير ويضبطها المسؤول): انصراف قبل نهاية الدوام بدقائق لا تتجاوزها يُعفى كاملاً؛
  // وإن تجاوزها تُحتسب المدة كلها. بلا إعداد (= 0) تبقى النتائج كما في إكسل.
  const earlyTol = Number.isFinite(settings.earlyToleranceMinutes) ? settings.earlyToleranceMinutes : 0;
  const earlyRaw = isWork && leaveType === '' && checkIn !== null && departure !== null ? Math.max(0, toMin(eff.end) - departure) : 0;
  const forgivenEarly = earlyRaw > 0 && earlyRaw <= earlyTol ? earlyRaw / 60 : 0;

  let approvedRaw;
  let overtimeRaw;
  if (leaveType === '') {
    approvedRaw = Math.min(requiredHours, netHours + forgiven + forgivenEarly + permitHours);
    // الصافي مقرَّب لمنزلتين، فالإعفاء بالسماحية قد يترك فُتاتاً (6.4967 بدل 6.5) يظهر «0.0» إجازة سنوية في التايم شيت؛ ما أُعفي يُكمَل اليوم.
    if ((forgiven > 0 || forgivenEarly > 0) && requiredHours - approvedRaw < 0.01) approvedRaw = requiredHours;
    overtimeRaw = Math.max(0, netHours + forgiven - requiredHours);
  } else if (counted) {
    approvedRaw = requiredHours;
    overtimeRaw = Math.max(0, Math.max(netHours, requiredHours) - requiredHours);
  } else {
    approvedRaw = Math.min(requiredHours, netHours);
    overtimeRaw = Math.max(0, netHours - requiredHours);
  }
  const approvedHours = Math.round(approvedRaw * 1e6) / 1e6;

  const end = toMin(eff.end);
  const lateMinutes = lateRaw;
  const earlyLeaveMinutes =
    !isWork || departure === null || leaveType !== '' ? 0 : Math.max(0, end - departure);

  const deficitHours = round2(Math.max(0, requiredHours - approvedHours));
  const overtimeHours = round2(overtimeRaw);

  let status;
  if (exc) status = checkIn === null ? dayType : STATUS.PRESENT;
  else if (!isWork) status = dayType;
  else if (leaveType !== '') status = leaveType;
  else if (checkIn === null) status = STATUS.ABSENT;
  else if (lateMinutes > settings.toleranceMinutes) status = STATUS.LATE;
  else status = STATUS.PRESENT;

  let alert = '';
  if ((isWork || exc) && leaveType === '') {
    if (checkIn !== null && departure === null) alert = ALERT.NO_DEPARTURE;
    else if (checkIn === null && departure !== null) alert = ALERT.NO_CHECKIN;
    else if (outs.length !== rets.length) alert = ALERT.EXIT_NO_RETURN;
  }

  return {
    dayType,
    checkIn: toHHMM(checkIn),
    exitFirst: toHHMM(exitFirst),
    returnLast: toHHMM(returnLast),
    departure: toHHMM(departure),
    source,
    presenceHours,
    exitHours,
    netHours,
    requiredHours,
    approvedHours,
    lateMinutes,
    earlyLeaveMinutes,
    deficitHours,
    overtimeHours,
    status,
    alert,
  };
}
