// تنسيق نص جدول الأصناف في طلب الشراء والملاحظات المشتركة — منطق خالص يُختبر وحده.
// التنسيق يُحفظ مع الطلب (data.fmt للأعمدة، item.f لخانة بعينها) فتلتزم به المعاينة والطباعة وPDF وWord.

export const COLS = { a: 'الصنف / الخدمة', u: 'الوحدة', n: 'الملاحظات' };
export const ALIGNS = ['start', 'right', 'center', 'left', 'justify'];
export const DIRS = ['auto', 'rtl', 'ltr'];
// القيم الافتراضية نفسها في أداة «تنسيق النص» بالنموذج المعتمد
export const DEF = { lh: 1.15, fs: 100, pad: 1.2, nw: 32, split: 1 };
export const COMPACT = { lh: 1.05, fs: 90, pad: 0.5, nw: 28, split: 1 };
const LIM = { lh: [0.9, 1.8], fs: [70, 120], pad: [0, 3], nw: [24, 90] };

const clamp = (v, [a, b], d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };
const cellFmt = (c) => {
  const o = {};
  if (c && ALIGNS.includes(c.al)) o.al = c.al;
  if (c && DIRS.includes(c.dir)) o.dir = c.dir;
  return o;
};

/** تنسيق سليم دائماً مهما كان المحفوظ (طلبات قديمة بلا تنسيق، أو قيم خارج الحدود). */
export function normFmt(f) {
  f = f && typeof f === 'object' ? f : {};
  const out = {
    lh: clamp(f.lh, LIM.lh, DEF.lh), fs: clamp(f.fs, LIM.fs, DEF.fs), pad: clamp(f.pad, LIM.pad, DEF.pad),
    nw: clamp(f.nw, LIM.nw, DEF.nw), split: f.split === 0 ? 0 : 1,
  };
  for (const k of Object.keys(COLS)) out[k] = { al: 'start', dir: 'auto', ...cellFmt(f[k]) };
  return out;
}

/** تنسيق خانة: تنسيق العمود ثم ما خُصّصت به الخانة. */
export const effFmt = (fmt, it, k) => ({ ...fmt[k], ...cellFmt(it?.f?.[k]) });

/** اتجاه النص من أول حرف قوي: عربي → من اليمين، لاتيني → من اليسار. */
export function textDir(t, fallback = 'rtl') {
  const m = String(t || '').match(/[֐-ࣿיִ-﷿ﹰ-ﻼ]|[A-Za-zÀ-ɏ]/);
  if (!m) return fallback;
  return /[A-Za-zÀ-ɏ]/.test(m[0]) ? 'ltr' : 'rtl';
}

/** مجموعات الملاحظات المشتركة: كل صنف أول مجموعة (s > 1) تمتد ملاحظته على الأصناف التالية له. */
export function groupsOf(items) {
  const at = items.map(() => null);
  for (let i = 0; i < items.length; i++) {
    if (at[i]) continue;
    const s = Math.max(1, Math.min(Number(items[i].s) || 1, items.length - i));
    for (let j = 0; j < s; j++) at[i + j] = { a: i, s };
  }
  return at;
}

/** يصحّح امتدادات الملاحظات بعد أي تعديل: لا تتداخل ولا تتجاوز آخر صنف، والمغطّى بلا امتداد ولا نص. */
export function fixSpans(items) {
  const g = groupsOf(items);
  items.forEach((it, i) => {
    if (g[i].a === i) it.s = g[i].s;
    else { it.s = 1; it.n = ''; }
  });
  return items;
}

/** حذف صنف دون كسر ملاحظة مشتركة: إن كان أولها انتقلت الملاحظة إلى التالي. */
export function removeItem(items, i) {
  const g = groupsOf(items)[i];
  if (g && g.s > 1) {
    if (g.a === i) { items[i + 1].s = g.s - 1; items[i + 1].n = items[i].n; } else items[g.a].s = g.s - 1;
  }
  items.splice(i, 1);
  return fixSpans(items);
}

/**
 * ملاحظة واحدة لعدة أصناف: الخانة الممتدة في الورقة تتطلب أصنافاً متجاورة، فإن لم تكن كذلك تُنقل المحددة
 * لتصبح متجاورة بترتيبها (moved = true ليُسأل المستخدم قبل ذلك). المجموعات التي يمسّها النقل تُفكّ.
 */
export function shareNote(items, anchor, chosen) {
  const set = [...new Set([anchor, ...chosen])].filter((i) => i >= 0 && i < items.length).sort((x, y) => x - y);
  if (set.length < 2) return { items, moved: false };
  const contiguous = set[set.length - 1] - set[0] === set.length - 1;
  const g = groupsOf(items);
  const lo = contiguous ? set[0] : Math.min(...set), hi = contiguous ? set[set.length - 1] : items.length - 1;
  // فكّ المجموعات المتقاطعة مع المدى المتأثر
  for (let i = 0; i < items.length; i++) if (g[i].a === i && g[i].s > 1 && i <= hi && i + g[i].s - 1 >= lo) items[i].s = 1;
  const notes = [];
  for (const i of set) { const v = String(items[i].n || '').trim(); if (v && !notes.includes(v)) notes.push(v); }
  let start = set[0];
  if (!contiguous) {
    const picked = set.map((i) => items[i]);
    const rest = items.filter((_, i) => !set.includes(i));
    rest.splice(set[0], 0, ...picked); // تبدأ المجموعة حيث كان أول صنف محدد
    items.splice(0, items.length, ...rest);
    start = set[0];
  }
  items[start].s = set.length;
  items[start].n = notes.join('\n');
  for (let j = 1; j < set.length; j++) { items[start + j].s = 1; items[start + j].n = ''; }
  return { items: fixSpans(items), moved: !contiguous, start };
}

/** فكّ ملاحظة مشتركة: تبقى الملاحظة على أول صنف فقط. */
export function unshare(items, anchor) { if (items[anchor]) items[anchor].s = 1; return fixSpans(items); }

/**
 * موازنة عرض عمود الملاحظات (مم) مع عمود الصنف حسب طول النص، بحيث يقصر أطول صف.
 * عرض العمودين معاً في الورقة نحو 87 مم (بقية الأعمدة ثابتة).
 */
export function balanceNotes(items, total = 87, min = 24, max = 60) {
  const g = groupsOf(items);
  const rows = items.map((it, i) => ({ a: String(it.a || '').length, n: g[i].a === i ? String(it.n || '').length / g[i].s : 0 }));
  if (!rows.some((r) => r.n)) return DEF.nw;
  let best = DEF.nw, cost = Infinity;
  for (let nw = min; nw <= max; nw += 2) {
    const c = rows.reduce((s, r) => s + Math.max(Math.ceil(r.a / (total - nw)), Math.ceil(r.n / nw), 1), 0);
    if (c < cost - 1e-9) { cost = c; best = nw; }
  }
  return best;
}

/** يقدّر الأصناف ذات الوصف الطويل (أكثر من نحو 3 أسطر في الورقة) للتنبيه غير المانع. */
export const isLong = (it) => String(it.a || '').length > 150 || String(it.n || '').length > 110;
