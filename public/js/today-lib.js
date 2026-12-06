// منطق لوحة اليوم النقي (بلا DOM) كي يُختبر في Node: مرحلة اليوم من ساعات الدوام، وتسميات تتبع الوقت، وتوزيع أوقات الوصول.

export const toMin = (t) => {
  const [hh, mm] = String(t).split(':').map(Number);
  return hh * 60 + mm;
};
export const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;

/** الدقيقة الحالية من اليوم بتوقيت المؤسسة. */
export function nowMinutes(tz = 'Asia/Hebron', now = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  return Number(p.find((x) => x.type === 'hour').value) * 60 + Number(p.find((x) => x.type === 'minute').value);
}

/**
 * مرحلة اليوم المعروض: past (يوم سابق)، future (يوم قادم)، before (قبل بداية الدوام)، during (الدوام جارٍ)، after (انتهى الدوام)،
 * أو today (اليوم الحالي لكن ساعات الدوام غير مدخلة).
 */
export function phaseOf(date, today, work, nowMin) {
  if (date < today) return 'past';
  if (date > today) return 'future';
  if (!work) return 'today';
  if (nowMin < toMin(work.start)) return 'before';
  if (nowMin < toMin(work.end)) return 'during';
  return 'after';
}

/** من لا نتيجة له: «لم يسجّل بعد» ما دام الدوام لم ينتهِ، و«لم يحضر» بعده، و«بلا تسجيل» ليوم مضى. */
export const noneLabel = (ph) => (ph === 'past' ? 'بلا تسجيل' : ph === 'after' ? 'لم يحضر' : 'لم يسجّل بعد');
/** وضع «الآن» لمن لم يصل: «لم يصل بعد» قبل انتهاء الدوام، و«لم يحضر» بعده أو ليوم مضى. */
export const waitLabel = (ph) => (ph === 'past' || ph === 'after' ? 'لم يحضر' : 'لم يصل بعد');

/**
 * توزيع أوقات الوصول على فترات (افتراضياً 12 فترة × 10 دقائق تبدأ قبل بداية الدوام بنصف ساعة).
 * ما قبل النطاق يدخل الفترة الأولى وما بعده الأخيرة. late: الفترة كلها بعد انتهاء السماح.
 * linePct: موضع خط «بداية الدوام + السماح» بالنسبة المئوية من بداية المحور.
 */
export function arrivalBins(times, work, { before = 30, count = 12, step = 10 } = {}) {
  const start = toMin(work.start) - before;
  const lateFrom = toMin(work.start) + (work.toleranceMinutes || 0);
  const bins = Array.from({ length: count }, (_, i) => ({ from: hm(start + i * step), n: 0, late: start + i * step >= lateFrom }));
  const mins = times.filter(Boolean).map(toMin);
  for (const m of mins) bins[Math.max(0, Math.min(count - 1, Math.floor((m - start) / step)))].n++;
  return {
    bins,
    linePct: Math.max(0, Math.min(100, ((lateFrom - start) / (count * step)) * 100)),
    avg: mins.length ? hm(Math.round(mins.reduce((s, m) => s + m, 0) / mins.length)) : null,
  };
}
