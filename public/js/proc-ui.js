// محرر حدود الشراء (شرائح القيمة ← آلية الشراء وعدد عروض الأسعار)، يُستخدم في إعدادات طلب الشراء وفي موازنة المشروع.
import { h, clear } from './dom.js';
import { METHODS, CURRENCIES, normalizeProc, quotesText } from './budget-lib.js';

const money = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** proc: كائن يُعدَّل في مكانه؛ onChange يُستدعى بعد كل تعديل. */
export function procEditor(proc, onChange, { readOnly = false } = {}) {
  if (!Array.isArray(proc.tiers)) proc.tiers = [];
  if (!proc.currency) proc.currency = 'ILS';
  const box = h('div', { class: 'proc-ed' });
  const fire = () => { onChange?.(); paint(); };
  function paint() {
    const n = normalizeProc(proc);
    const cur = h('select', { disabled: readOnly, 'aria-label': 'عملة الحدود' }, CURRENCIES.map((c) => h('option', { value: c, selected: c === proc.currency }, c)));
    cur.addEventListener('change', () => { proc.currency = cur.value; fire(); });
    const rows = proc.tiers.map((t, i) => {
      const max = h('input', { value: t.max ?? '', inputmode: 'decimal', dir: 'ltr', placeholder: 'بلا حد', readonly: readOnly, 'aria-label': 'حتى مبلغ' });
      max.addEventListener('change', () => { const v = parseFloat(String(max.value).replace(/,/g, '')); t.max = Number.isFinite(v) && v > 0 ? v : null; onChange?.(); paint(); });
      const m = h('select', { disabled: readOnly, 'aria-label': 'الآلية' }, Object.entries(METHODS).map(([k, v]) => h('option', { value: k, selected: k === t.method }, v)));
      m.addEventListener('change', () => { t.method = m.value; fire(); });
      const q = h('input', { value: t.quotes ?? '', inputmode: 'numeric', dir: 'ltr', readonly: readOnly, 'aria-label': 'عدد عروض الأسعار', class: 'proc-q' });
      q.addEventListener('change', () => { t.quotes = Math.max(0, parseInt(q.value, 10) || 0); fire(); });
      const note = h('input', { value: t.note || '', readonly: readOnly, placeholder: 'ملاحظة (اختيارية)', 'aria-label': 'ملاحظة' });
      note.addEventListener('input', () => { t.note = note.value; onChange?.(); });
      return h('div', { class: 'proc-row' }, h('span', { class: 'muted small' }, 'حتى'), max, h('span', { class: 'muted small' }, proc.currency), m,
        h('span', { class: 'muted small' }, 'عروض أسعار'), q, note,
        readOnly ? null : h('button', { type: 'button', class: 'po-x', 'aria-label': 'حذف الشريحة', onclick: () => { proc.tiers.splice(i, 1); fire(); } }, '×'));
    });
    // قراءة مبسطة لما سيحدث
    const read = n.tiers.length ? h('ul', { class: 'proc-read' }, n.tiers.map((t, i) => {
      const from = i === 0 ? 0 : n.tiers[i - 1].max;
      const range = t.max == null ? `أكثر من ${money(from)}` : i === 0 ? `حتى ${money(t.max)}` : `من ${money(from)} إلى ${money(t.max)}`;
      return h('li', null, h('b', null, `${range} ${n.currency}`), ` ← ${METHODS[t.method]}${t.quotes ? ` (${quotesText(t.quotes)})` : ''}${t.note ? ` — ${t.note}` : ''}`);
    })) : h('p', { class: 'muted small' }, 'لا حدود بعد: أضف الشرائح من الأصغر إلى الأكبر، واترك آخر شريحة «بلا حد».');
    clear(box).append(h('div', { class: 'proc-cur' }, h('span', null, 'عملة الحدود'), cur), ...rows,
      readOnly ? null : h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => {
        const last = proc.tiers[proc.tiers.length - 1];
        proc.tiers.push({ max: null, method: !proc.tiers.length ? 'direct' : last?.method === 'direct' ? 'rfq' : 'tender', quotes: !proc.tiers.length ? 1 : 3, note: '' });
        fire();
      } }, '+ شريحة'), read);
  }
  paint();
  return box;
}
