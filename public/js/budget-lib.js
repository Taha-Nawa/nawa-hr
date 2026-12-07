// موازنة المشروع: التحقق والحساب بصيغة قالب Excel المعتمد (public/po/budget-template.xlsx).
// منطق خالص يستخدمه الخادم (التحقق قبل الحفظ والإرسال) والمتصفح (الحساب الحي والاستيراد) معاً.

export const KINDS = ['سلع ومواد', 'خدمات', 'أشغال وصيانة', 'رواتب وأجور', 'حوافز ومكافآت متطوعين', 'سفر ومواصلات', 'إيجارات', 'معدات وأصول', 'تكاليف إدارية غير مباشرة', 'أخرى'];
export const CURRENCIES = ['USD', 'EUR', 'ILS', 'GBP', 'CHF', 'JOD'];
export const UNITS = ['قطعة', 'حزمة', 'كرتونة', 'طرد', 'شهر', 'يوم', 'ساعة', 'جلسة', 'رحلة', 'شخص', 'خدمة', 'مقطوع', 'كيلو', 'لتر', 'متر'];
export const MAX_SECTIONS = 60, MAX_LINES = 600;
// حقول بيانات المشروع بترتيب ورقة «بيانات المشروع» في القالب (الصف 5 فما بعد، العمود B)
export const META = [
  ['nameAr', 'اسم المشروع بالعربية', true], ['nameEn', 'Project name (English)', true], ['shortName', 'الاسم المختصر', true],
  ['donor', 'الممول', true], ['donorEn', 'Donor (English)', true], ['partner', 'الشريك المنفذ / الوسيط', false],
  ['grantNo', 'رقم الاتفاقية / المنحة', false], ['start', 'تاريخ البداية', true], ['end', 'تاريخ النهاية', true],
  ['currency', 'عملة الموازنة', true], ['fx', 'سعر الصرف المعتمد إلى الشيكل', false], ['total', 'إجمالي الموازنة حسب الاتفاقية', true],
  null, null, // إجمالي البنود والفرق: محسوبان في القالب
  ['centers', 'المراكز المنفذة', false], ['managerEmail', 'مدير/ة المشروع (البريد)', false], ['accountantEmail', 'المحاسب المسؤول (البريد)', false],
  ['notes', 'ملاحظات', false],
];

const txt = (v, n = 200) => (v == null ? '' : String(v)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
const numOr = (v, d = null) => {
  if (v === '' || v == null) return d;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[,\s٬]/g, '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
  return Number.isFinite(n) ? n : d;
};
const round2 = (n) => Math.round(n * 100) / 100;
/** تاريخ إلى YYYY-MM-DD من: YYYY-MM-DD أو DD/MM/YYYY أو رقم تاريخ Excel. */
export function toIso(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const yes = (v) => v === true || /^(نعم|yes|y|1|true)$/i.test(String(v ?? '').trim());

/** الإجمالي = الكمية × المدة (1 إن فرغت) × تكلفة الوحدة، وحصة الممول = الإجمالي × النسبة (100% إن فرغت). */
export function lineTotal(l) {
  const qty = numOr(l.qty, 0), months = numOr(l.months, 1) ?? 1, cost = numOr(l.unitCost, 0);
  return round2(qty * (months || 1) * cost);
}
export const donorShare = (l) => round2(lineTotal(l) * (l.share == null || l.share === '' ? 1 : numOr(l.share, 1)));

/** تنظيف الموازنة كما تأتي من المتصفح أو من ملف Excel. يُرجع { budget } أو { error }. */
export function normalizeBudget(input) {
  if (!input || typeof input !== 'object') return { error: 'بيانات الموازنة مطلوبة' };
  const mi = input.meta && typeof input.meta === 'object' ? input.meta : {};
  const meta = {};
  for (const f of META) {
    if (!f) continue;
    const [k] = f;
    if (k === 'start' || k === 'end') meta[k] = toIso(mi[k]);
    else if (k === 'total' || k === 'fx') meta[k] = numOr(mi[k], null);
    else if (k === 'currency') meta[k] = CURRENCIES.includes(txt(mi[k], 3).toUpperCase()) ? txt(mi[k], 3).toUpperCase() : '';
    else meta[k] = txt(mi[k], k === 'notes' ? 1000 : 200);
  }
  const pr = normalizeProc(mi.procurement);
  meta.procurement = { ...pr, mode: mi.procurement?.mode === 'custom' ? 'custom' : 'default' };
  const secIn = Array.isArray(input.sections) ? input.sections : [];
  const linesIn = Array.isArray(input.lines) ? input.lines : [];
  if (secIn.length > MAX_SECTIONS) return { error: `عدد الأقسام أكبر من ${MAX_SECTIONS}` };
  if (linesIn.length > MAX_LINES) return { error: `عدد البنود أكبر من ${MAX_LINES}` };
  const sections = secIn.map((s) => ({ code: txt(s?.code, 20), name: txt(s?.name), nameEn: txt(s?.nameEn) })).filter((s) => s.code || s.name);
  const lines = linesIn.map((l) => {
    const share = numOr(l?.share, null);
    return {
      code: txt(l?.code, 20), section: txt(l?.section, 20), name: txt(l?.name), nameEn: txt(l?.nameEn),
      kind: txt(l?.kind, 60), po: yes(l?.po),
      unit: txt(l?.unit, 40), qty: numOr(l?.qty, null), months: numOr(l?.months, null), unitCost: numOr(l?.unitCost, null),
      share: share == null ? null : Math.min(1, Math.max(0, share > 1 ? share / 100 : share)),
      center: txt(l?.center, 120), closed: l?.closed === true || /^(مغلق|closed)$/i.test(txt(l?.status)), notes: txt(l?.notes, 500),
    };
  }).filter((l) => l.code || l.name || l.nameEn || l.unitCost != null);
  return { budget: { meta, sections, lines } };
}

/** المجاميع: مجموع البنود والفرق عن الاتفاقية ومجموع كل قسم. */
export function totals(b) {
  const bySection = {};
  let sum = 0, donor = 0;
  for (const l of b.lines || []) {
    const t = lineTotal(l);
    sum += t; donor += donorShare(l);
    bySection[l.section] = round2((bySection[l.section] || 0) + t);
  }
  sum = round2(sum);
  const agreed = b.meta?.total;
  return { sum, donor: round2(donor), other: round2(sum - donor), diff: agreed == null ? null : round2(agreed - sum), bySection };
}

/** ما يمنع الإرسال للاعتماد (الحفظ كمسودة مسموح دائماً). */
export function issues(b) {
  const out = [];
  for (const f of META) if (f && f[2] && (b.meta[f[0]] == null || b.meta[f[0]] === '')) out.push(`بيانات المشروع: «${f[1]}» مطلوب`);
  if (b.meta.start && b.meta.end && b.meta.end < b.meta.start) out.push('تاريخ النهاية قبل تاريخ البداية');
  const secCodes = new Set();
  for (const s of b.sections) {
    if (!s.code || !s.name) out.push(`قسم بلا رمز أو اسم${s.name ? `: ${s.name}` : ''}`);
    else if (secCodes.has(s.code)) out.push(`رمز القسم ${s.code} مكرر`);
    secCodes.add(s.code);
  }
  if (!b.lines.length) out.push('لا توجد بنود في الموازنة');
  const codes = new Set();
  b.lines.forEach((l, i) => {
    const at = `البند ${l.code || `#${i + 1}`}`;
    if (!l.code) out.push(`${at}: الرمز مطلوب`);
    else if (codes.has(l.code)) out.push(`${at}: الرمز مكرر`);
    codes.add(l.code);
    if (!secCodes.has(l.section)) out.push(`${at}: رمز القسم «${l.section || '—'}» غير معرّف في الأقسام`);
    if (!l.name) out.push(`${at}: اسم البند بالعربية مطلوب`);
    if (!l.nameEn) out.push(`${at}: اسم البند بالإنجليزية مطلوب`);
    if (!l.kind) out.push(`${at}: نوع الصرف مطلوب`);
    if (l.unitCost == null || l.qty == null) out.push(`${at}: الكمية وتكلفة الوحدة مطلوبتان`);
  });
  const t = totals(b);
  if (t.diff != null && Math.abs(t.diff) > 0.009) out.push(`مجموع البنود (${t.sum.toLocaleString('en-US')}) لا يساوي إجمالي الاتفاقية (${b.meta.total.toLocaleString('en-US')}): الفرق ${t.diff.toLocaleString('en-US')}`);
  return out.slice(0, 50);
}

/** البنود التي تظهر لمقدّم طلب الشراء: المعتمدة، المسموح طلبها، غير المغلقة — أسماء بلا مبالغ. */
export const poLines = (b) => (b?.lines || []).filter((l) => l.po && !l.closed).map((l) => ({ code: l.code, name: l.name, nameEn: l.nameEn, section: l.section }));

/** هل الموظف من دائرة الشؤون المالية والإدارية (بأي ترتيب للاسم)؟ */
export const isFinanceDept = (dep) => /مالي/.test(String(dep || '')) || /financ/i.test(String(dep || ''));

/** قراءة ملف القالب بعد تحويل أوراقه إلى صفوف (مصفوفات قيم). */
export function fromTemplate(sheets) {
  const find = (name) => sheets.find((s) => s.name.trim() === name)?.rows || [];
  const pr = find('بيانات المشروع'), sr = find('الأقسام'), lr = find('بنود الموازنة');
  if (!pr.length && !lr.length) return { error: 'هذا ليس قالب موازنة النوى: لم أجد ورقتي «بيانات المشروع» و«بنود الموازنة»' };
  const meta = {};
  META.forEach((f, i) => { if (f) meta[f[0]] = pr[4 + i]?.[1] ?? ''; });
  // الأقسام في الصفوف 5–34 والبنود في 6–305؛ صف «الإجمالي» بعدها يُتجاهل
  const total = (v) => String(v ?? '').trim() === 'الإجمالي';
  const sections = sr.slice(4, 34).filter((r) => !total(r?.[0])).map((r) => ({ code: r?.[0], name: r?.[1], nameEn: r?.[2] }));
  const lines = lr.slice(5, 305).filter((r) => !total(r?.[0])).map((r) => ({
    code: r?.[0], section: r?.[1], name: r?.[3], nameEn: r?.[4], kind: r?.[5], po: r?.[6], unit: r?.[7], qty: r?.[8], months: r?.[9],
    unitCost: r?.[10], share: r?.[11], center: r?.[15], status: r?.[16], notes: r?.[17],
  })).filter((l) => String(l.code ?? '').trim() !== 'مثال');
  return normalizeBudget({ meta, sections, lines });
}

/** ما سيتغيّر عند الاستيراد: بنود جديدة ومعدّلة ومحذوفة (بالرمز). */
export function diffLines(oldB, newB) {
  const key = (l) => l.code || `${l.section}|${l.name}`;
  const a = new Map((oldB?.lines || []).map((l) => [key(l), l]));
  const b = new Map((newB?.lines || []).map((l) => [key(l), l]));
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  return {
    added: [...b.keys()].filter((k) => !a.has(k)).length,
    changed: [...b.keys()].filter((k) => a.has(k) && !same(a.get(k), b.get(k))).length,
    removed: [...a.keys()].filter((k) => !b.has(k)).length,
  };
}

/** حقول البند الناقصة (لإبرازها في لوحة الإدخال ولمرشح «الناقصة»). */
export function lineMissing(l, sectionCodes) {
  const m = [];
  if (!l.code) m.push('code');
  if (!sectionCodes.includes(l.section)) m.push('section');
  if (!l.name) m.push('name');
  if (!l.nameEn) m.push('nameEn');
  if (!l.kind) m.push('kind');
  if (l.qty == null || l.qty === '') m.push('qty');
  if (l.unitCost == null || l.unitCost === '') m.push('unitCost');
  return m;
}

// ---- حدود الشراء: الآلية حسب قيمة الطلب (عامة في إعدادات طلب الشراء، ويمكن لكل مشروع حدود خاصة حسب شروط ممولّه)
export const METHODS = { direct: 'أمر مباشر', rfq: 'ممارسة', tender: 'مناقصة' };
export const quotesText = (n) => (n === 1 ? 'عرض سعر واحد' : n === 2 ? 'عرضا أسعار' : `${n} عروض أسعار`);
/** { currency, tiers: [{ max, method, quotes, note }] } مرتبة تصاعدياً؛ آخر شريحة بلا حد أعلى (max = null). */
export function normalizeProc(p) {
  const src = p && typeof p === 'object' ? p : {};
  const currency = CURRENCIES.includes(String(src.currency || '').toUpperCase()) ? String(src.currency).toUpperCase() : 'ILS';
  const tiers = (Array.isArray(src.tiers) ? src.tiers : []).slice(0, 8).map((t) => ({
    max: numOr(t?.max, null), method: METHODS[t?.method] ? t.method : 'direct',
    quotes: Math.max(0, Math.min(10, Math.round(numOr(t?.quotes, 0) || 0))), note: txt(t?.note, 200),
  }));
  const capped = tiers.filter((t) => t.max != null && t.max > 0).sort((a, b) => a.max - b.max);
  const open = tiers.find((t) => t.max == null || !(t.max > 0));
  const out = { currency, tiers: [...capped, ...(open ? [{ ...open, max: null }] : [])] };
  if (src.mode === 'custom' || src.mode === 'default') out.mode = src.mode;
  return out;
}
/**
 * الآلية لقيمة طلب: total بعملة الطلب cur، والحدود بعملتها. عند اختلاف العملتين يُحوَّل بسعر صرف الموازنة إلى الشيكل (fx)
 * إن كانت إحداهما الشيكل والأخرى عملة الموازنة؛ وإلا تعذّرت المقارنة.
 */
export function pickMethod(total, cur, proc, fx = null, budgetCur = null) {
  const p = normalizeProc(proc);
  if (!p.tiers.length) return { error: 'لم تُحدَّد حدود الشراء بعد' };
  let amount = Number(total) || 0;
  if (cur !== p.currency) {
    if (fx && budgetCur && cur === 'ILS' && p.currency === budgetCur) amount /= fx;
    else if (fx && budgetCur && cur === budgetCur && p.currency === 'ILS') amount *= fx;
    else return { error: `حدود الشراء بعملة ${p.currency} والطلب بعملة ${cur}، ولا يوجد سعر صرف معتمد للتحويل` };
  }
  const t = p.tiers.find((x) => x.max == null || amount <= x.max) || p.tiers[p.tiers.length - 1];
  return { method: t.method, label: METHODS[t.method], quotes: t.quotes, note: t.note, amount: round2(amount), currency: p.currency, max: t.max };
}
