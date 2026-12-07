// موازنات المشاريع داخل تطبيق طلب الشراء في البوابة: قائمة «موازنات المشاريع» ومحرّر الموازنة.
// المحاسب يبني موازنة مشاريعه (مباشرة أو من قالب إكسل) ويرسلها، ومدير/ة الشؤون الإدارية والمالية يعتمد أو يُرجع بملاحظة.
import { h, clear, toast, confirmBox, dialog, icon } from './dom.js';
import { get, put, post } from './api.js';
import { frame } from './portal.js';
import { links } from './po.js';
import { KINDS, CURRENCIES, UNITS, META, normalizeBudget, totals, issues, lineTotal, donorShare, diffLines, lineMissing } from './budget-lib.js';
import { templateFor, readTemplate } from './budget-xlsx.js';
import { procEditor } from './proc-ui.js';

const ST = { none: ['لم تبدأ', 'no'], draft: ['مسودة', 'wa'], submitted: ['بانتظار الاعتماد', 'in'], approved: ['معتمدة', 'ok'], returned: ['أُرجعت للتعديل', 'er'] };
const money = (n, d = 2) => (n == null || n === '' ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }));
const when = (t) => { if (!t) return ''; const d = new Date(`${String(t).replace(' ', 'T')}Z`); return Number.isNaN(+d) ? t : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const pill = (s) => h('span', { class: `bd-st ${(ST[s] || ST.none)[1]}` }, (ST[s] || ST.none)[0]);
const star = () => h('img', { src: '/img/star.svg', alt: '', class: 'pt-star' });

// ---------------------------------------------------------------- القائمة
export async function renderBudgetList(root, me, { onSignOut }) {
  document.title = 'موازنات المشاريع — بوابة النوى الرقمية';
  let main = frame(root, me, { title: 'موازنات المشاريع', onSignOut, links: links('budgets', false, true) });
  let r, acc = null;
  try { r = await get('/api/budgets'); } catch (e) { clear(main).append(h('div', { class: 'notice notice-err' }, e.message)); return; }
  if (r.manage) { try { acc = (await get('/api/budgets/accountants')).accountants; } catch { acc = []; } }
  main = frame(root, me, { title: 'موازنات المشاريع', onSignOut, links: links('budgets', me.role === 'admin', true) });
  if (r.imported?.added) toast(`نُقل ${r.imported.added} بنداً سابقاً إلى مسودات ${r.imported.projects} مشروعاً للمراجعة`);
  const histBtn = (r.manage || r.approver) ? h('button', { type: 'button', class: 'pt-btn ghost', title: 'من قوائم إعدادات طلب الشراء القديمة ومن «بند الصرف» في طلبات الشراء السابقة — لا يكرر ما نُقل', onclick: async () => {
    try { const x = await post('/api/budgets/import-history'); toast(x.added ? `أُضيف ${x.added} بنداً لـ${x.projects} مشروعاً` : 'لا بنود سابقة جديدة'); if (x.added) renderBudgetList(root, me, { onSignOut }); } catch (e) { toast(e.message, 'err'); }
  } }, 'نقل البنود السابقة') : null;

  const card = (b) => {
    const seen = b.sum !== undefined;
    const meta = seen
      ? (b.lines ? `${b.lines} بنداً · ${money(b.sum)} ${b.currency}` : 'لم تُدخل بنود بعد')
      : (b.accountant ? `المحاسب: ${b.accountant}` : 'لم يُسند محاسب');
    const diff = seen && b.lines && b.diff != null && Math.abs(b.diff) > 0.009 ? h('div', { class: 'bd-warn' }, `الفرق عن الاتفاقية: ${money(b.diff)}`) : null;
    const title = seen ? h('a', { class: 'bd-open', href: `#/po/budgets/${b.id}` }, b.name) : h('b', null, b.name);
    return h('div', { class: `bd-card${seen ? ' link' : ''}` },
      h('div', { class: 'bd-card-top' }, title, pill(b.status)), h('div', { class: 'muted small' }, b.donor || ''), h('div', { class: 'small' }, meta), diff,
      b.status !== 'approved' && b.hasApproved ? h('div', { class: 'muted small' }, 'النسخة المعتمدة السابقة ما زالت سارية للطلبات') : null,
      r.manage ? assignBox(b) : seen && b.accountant ? h('div', { class: 'muted small' }, `المحاسب: ${b.accountant}`) : null);
  };
  function assignBox(b) {
    const s = h('select', { 'aria-label': `محاسب مشروع ${b.name}` }, h('option', { value: '' }, '— محاسب المشروع —'), (acc || []).map((a) => h('option', { value: a.id, selected: a.id === b.accountantId }, a.title ? `${a.name} — ${a.title}` : a.name)));
    s.addEventListener('change', async () => {
      try { await put(`/api/projects/${b.id}/accountant`, { accountantId: s.value ? Number(s.value) : null }); toast('حُفظ محاسب المشروع'); } catch (e) { toast(e.message, 'err'); }
    });
    return h('label', { class: 'bd-assign' }, h('span', { class: 'muted small' }, 'المحاسب المسؤول'), s);
  }
  const mine = r.budgets.filter((b) => b.mine);
  const waiting = r.approver ? r.budgets.filter((b) => b.status === 'submitted') : [];
  const rest = r.budgets.filter((b) => !mine.includes(b) && !waiting.includes(b));
  const grid = (list) => h('div', { class: 'bd-grid' }, list.map(card));
  clear(main).append(
    histBtn ? h('div', { class: 'po-actions' }, histBtn) : null,
    waiting.length ? h('section', { class: 'pt-panel cat-fin' }, h('h2', null, star(), 'بانتظار اعتمادك', h('small', null, waiting.length)), grid(waiting)) : null,
    mine.length ? h('section', { class: 'pt-panel cat-proj' }, h('h2', null, star(), 'موازنات مشاريعي', h('small', null, mine.length)), grid(mine)) : null,
    rest.length ? h('section', { class: 'pt-panel cat-hr' }, h('h2', null, star(), r.manage && !r.viewer ? 'محاسبو المشاريع' : 'كل المشاريع', h('small', null, rest.length)),
      r.manage && !r.viewer ? h('p', { class: 'muted small' }, 'يُختار محاسب كل مشروع من موظفي دائرة الشؤون المالية والإدارية. مبالغ الموازنات لا تظهر هنا.') : null, grid(rest)) : null,
    !r.budgets.length ? h('p', { class: 'empty' }, 'لا توجد مشاريع مسندة إليك بعد.') : null);
}

// ---------------------------------------------------------------- المحرر
export async function renderBudgetEdit(root, me, { onSignOut, id }) {
  let main = frame(root, me, { title: 'موازنة المشروع', onSignOut, links: links('budgets', false, true) });
  let r;
  try { r = await get(`/api/budgets/${id}`); } catch (e) { clear(main).append(h('div', { class: 'notice notice-err' }, e.message)); return; }
  document.title = `موازنة ${r.project.name} — بوابة النوى الرقمية`;
  main = frame(root, me, { title: `موازنة: ${r.project.name}`, onSignOut, links: links('budgets', me.role === 'admin', true) });
  let b = normalizeBudget(r.budget).budget;
  let version = r.version, status = r.status;
  const canEdit = r.canEdit, ro = !canEdit;
  let tab = 'lines';
  const kinds = [...(r.kinds || KINDS)];
  // حالة عرض البنود (تبقى بين إعادات الرسم): المرشح، والبند المفتوح في لوحة الإدخال، والمحدد للتعديل الجماعي، والأقسام المطوية
  let filter = 'all', cur = null, rowMaker = null, spend = null;
  const picked = new Set(), folded = new Set();

  // ---- الحفظ التلقائي
  const stateEl = h('span', { class: 'po-state' }, ro ? 'للاطلاع فقط' : 'محفوظ ✓');
  const setState = (t, cls = '') => { stateEl.textContent = t; stateEl.className = `po-state ${cls}`; };
  let dirty = false, saving = false, saveT = null;
  async function save(source) {
    if (!canEdit || saving || (!dirty && !source)) return;
    saving = true; dirty = false; setState('جارٍ الحفظ…', 'wait');
    try {
      const x = await put(`/api/budgets/${id}`, { budget: b, version, source });
      version = x.version; status = x.status; setState(`محفوظ ✓ ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`, 'ok'); paintHead();
    } catch (e) {
      if (e.status === 409) { toast(e.message, 'err'); setState('تعارض — أعد فتح الصفحة', 'err'); } else { dirty = true; setState(e.message || 'تعذّر الحفظ', 'err'); }
    } finally { saving = false; if (dirty) { clearTimeout(saveT); saveT = setTimeout(save, 2500); } }
  }
  const changed = (redraw = false) => { if (!canEdit) return; dirty = true; setState('تعديلات غير محفوظة', 'wait'); clearTimeout(saveT); saveT = setTimeout(save, 1500); paintTotals(); if (redraw) draw(); };
  const guard = (e) => { if (dirty) e.preventDefault(); };
  window.addEventListener('beforeunload', guard);
  window.addEventListener('hashchange', () => { window.removeEventListener('beforeunload', guard); if (dirty) save(); }, { once: true });

  // ---- الرأس: الحالة والأزرار والمجاميع
  const head = h('div', { class: 'po-bar bd-bar' });
  const totalsEl = h('div', { class: 'bd-sum' });
  const issuesEl = h('div');
  function paintHead() {
    const acts = [];
    acts.push(h('button', { type: 'button', class: 'pt-btn ghost', onclick: download }, icon('download'), 'تنزيل القالب معبّأً'));
    if (canEdit) {
      acts.push(h('button', { type: 'button', class: 'pt-btn ghost', onclick: importFile }, icon('upload'), 'استيراد من Excel'));
      if (status !== 'submitted') acts.push(h('button', { type: 'button', class: 'pt-btn', onclick: submit }, 'إرسال للاعتماد'));
    }
    if (r.canApprove && status === 'submitted') {
      acts.push(h('button', { type: 'button', class: 'pt-btn gold', onclick: approve }, 'اعتماد الموازنة'));
      acts.push(h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: giveBack }, 'إرجاع للتعديل'));
    }
    clear(head).append(pill(status), stateEl, h('span', { class: 'bd-sp' }), ...acts);
  }
  function paintTotals() {
    const t = totals(b);
    const cur = b.meta.currency || '';
    const off = t.diff != null && Math.abs(t.diff) > 0.009;
    clear(totalsEl).append(
      h('div', { class: 'bd-k' }, h('span', null, 'حسب الاتفاقية'), h('b', null, `${money(b.meta.total)} ${cur}`)),
      h('div', { class: 'bd-k' }, h('span', null, 'مجموع البنود'), h('b', null, `${money(t.sum)} ${cur}`)),
      h('div', { class: `bd-k ${off ? 'warn' : t.diff === 0 && b.lines.length ? 'good' : ''}` }, h('span', null, 'الفرق'), h('b', null, t.diff == null ? '—' : money(t.diff))),
      h('div', { class: 'bd-k' }, h('span', null, 'حصة الممول / أخرى'), h('b', null, `${money(t.donor)} / ${money(t.other)}`)));
    document.querySelectorAll('[data-sec-total]').forEach((el) => { el.textContent = money(t.bySection[el.dataset.secTotal] || 0); });
    const list = issues(b);
    clear(issuesEl).append(list.length && canEdit ? h('details', { class: 'bd-issues' }, h('summary', null, `قبل الإرسال للاعتماد: ${list.length} ملاحظة`), h('ul', null, list.map((x) => h('li', null, x)))) : null);
  }

  // ---- الإجراءات
  async function download() {
    try {
      const blob = await templateFor(b, kinds);
      const a = h('a', { href: URL.createObjectURL(blob), download: `موازنة ${r.project.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim()}.xlsx` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { toast(e.message, 'err'); }
  }
  function importFile() {
    const inp = h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      const x = await readTemplate(f);
      if (x.error) { toast(x.error, 'err'); return; }
      const d = diffLines(b, x.budget), t = totals(x.budget), list = issues(x.budget);
      const msg = h('div', null,
        h('p', null, `الملف: ${f.name}`),
        h('ul', null, h('li', null, `${x.budget.sections.length} قسماً و${x.budget.lines.length} بنداً، مجموعها ${money(t.sum)} ${x.budget.meta.currency || ''}`),
          h('li', null, `بنود جديدة: ${d.added} · معدّلة: ${d.changed} · ستُحذف: ${d.removed}`)),
        list.length ? h('p', { class: 'bd-warn' }, `في الملف ${list.length} ملاحظة تمنع الإرسال للاعتماد (يمكن تصحيحها بعد الاستيراد): ${list.slice(0, 3).join('؛ ')}${list.length > 3 ? '…' : ''}`) : h('p', { class: 'bd-good' }, 'الملف مكتمل ومتوازن.'),
        h('p', { class: 'muted small' }, 'الاستيراد يستبدل بيانات المشروع والأقسام والبنود الحالية بما في الملف.'));
      if (!(await confirmBox(msg, 'استيراد'))) return;
      b = x.budget; dirty = true; await save('excel'); draw();
    });
    inp.click();
  }
  async function submit() {
    if (dirty) await save();
    const list = issues(b);
    if (list.length) { toast(`أكمل الموازنة أولاً: ${list[0]}`, 'err'); tab = 'lines'; draw(); return; }
    if (!(await confirmBox('إرسال الموازنة إلى مدير/ة الشؤون الإدارية والمالية للاعتماد؟ بعد الاعتماد تظهر بنودها في طلبات الشراء.', 'إرسال'))) return;
    try { await post(`/api/budgets/${id}/submit`); status = 'submitted'; version += 1; toast('أُرسلت للاعتماد'); paintHead(); } catch (e) { toast(e.body?.issues?.[0] || e.message, 'err'); }
  }
  async function approve() {
    if (!(await confirmBox('اعتماد هذه الموازنة؟ ستصبح بنودها المسموح طلبها متاحة في طلبات الشراء.', 'اعتماد'))) return;
    try { await post(`/api/budgets/${id}/approve`); status = 'approved'; toast('اعتُمدت الموازنة'); paintHead(); } catch (e) { toast(e.body?.issues?.[0] || e.message, 'err'); }
  }
  function giveBack() {
    const ta = h('textarea', { rows: 4, placeholder: 'ما المطلوب تعديله؟', class: 'bd-note' });
    const d = dialog({ title: 'إرجاع الموازنة للمحاسب', content: h('div', null, ta, h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'تراجع'),
      h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => {
        try { await post(`/api/budgets/${id}/return`, { note: ta.value }); status = 'returned'; r.returnNote = ta.value; toast('أُرجعت للمحاسب'); d.close(); paintHead(); draw(); } catch (e) { toast(e.message, 'err'); }
      } }, 'إرجاع'))) });
  }

  // ---- عناصر الإدخال
  const inp = (val, set, opts = {}) => {
    const el = h('input', { value: val ?? '', readonly: ro, inputmode: opts.num ? 'decimal' : null, dir: opts.num || opts.ltr ? 'ltr' : null, list: opts.list, placeholder: opts.ph || '', 'aria-label': opts.label, class: opts.cls || null, type: opts.type || 'text' });
    el.addEventListener('input', () => { set(opts.num ? (el.value === '' ? null : Number(el.value.replace(/,/g, ''))) : el.value); opts.after?.(); changed(); });
    return el;
  };
  const sel = (val, options, set, label) => {
    const el = h('select', { disabled: ro, 'aria-label': label }, h('option', { value: '' }, '—'), options.map((o) => h('option', { value: o, selected: o === val }, o)));
    el.addEventListener('change', () => { set(el.value); changed(); });
    return el;
  };
  const chk = (val, set, label) => {
    const el = h('input', { type: 'checkbox', checked: !!val, disabled: ro, 'aria-label': label });
    el.addEventListener('change', () => { set(el.checked); changed(); });
    return el;
  };

  function metaTab() {
    const fields = META.filter(Boolean).map(([k, label, req]) => {
      let el;
      if (k === 'currency') el = sel(b.meta.currency, CURRENCIES, (v) => { b.meta.currency = v; }, label);
      else if (k === 'start' || k === 'end') el = inp(b.meta[k], (v) => { b.meta[k] = v; }, { type: 'date', label });
      else if (k === 'total' || k === 'fx') el = inp(b.meta[k], (v) => { b.meta[k] = v; }, { num: true, label });
      else if (k === 'notes') { el = h('textarea', { rows: 3, readonly: ro }); el.value = b.meta.notes || ''; el.addEventListener('input', () => { b.meta.notes = el.value; changed(); }); }
      else el = inp(b.meta[k], (v) => { b.meta[k] = v; }, { label, ltr: /En$|Email$/.test(k) });
      const isAuto = (r.auto || []).includes(k);
      if (isAuto) el.classList.add('po-auto');
      el.addEventListener('input', () => { el.classList.remove('po-auto'); el.parentElement?.querySelector('.po-chip')?.remove(); }, { once: true });
      return h('div', { class: `po-f${k === 'notes' || k === 'nameAr' || k === 'nameEn' ? ' wide' : ''}` }, h('label', null, label, req ? h('span', { class: 'bd-req' }, ' *') : null,
        isAuto ? h('span', { class: 'po-chip', title: 'من نظام الشؤون الإدارية — راجعه وعدّله إن لزم' }, 'تلقائي') : null), el);
    });
    const pr = (b.meta.procurement ||= { mode: 'default', currency: b.meta.currency || 'ILS', tiers: [] });
    const procBox = h('div');
    const paintProc = () => clear(procBox).append(pr.mode === 'custom' ? procEditor(pr, () => changed()) : h('p', { class: 'muted small' }, 'يتبع الحدود العامة في إعدادات طلب الشراء.'));
    const modeSel = h('select', { disabled: ro, 'aria-label': 'حدود الشراء للمشروع' }, [['default', 'الحدود العامة للجمعية'], ['custom', 'حدود خاصة بهذا المشروع (حسب شروط الممول)']].map(([v, t]) => h('option', { value: v, selected: pr.mode === v }, t)));
    modeSel.addEventListener('change', () => { pr.mode = modeSel.value; if (pr.mode === 'custom' && !pr.tiers.length) pr.currency = b.meta.currency || 'ILS'; paintProc(); changed(); });
    paintProc();
    const procSection = h('section', { class: 'pt-panel cat-fin' }, h('h2', null, 'حدود الشراء'),
      h('p', { class: 'muted small' }, 'آلية الشراء حسب قيمة الطلب. إن كان للممول شروط مشتريات خاصة فاختر «حدود خاصة» وأدخلها؛ تسري على طلبات المشروع بعد اعتماد الموازنة.'),
      h('div', { class: 'po-f' }, modeSel), procBox);
    return h('div', null, h('section', { class: 'pt-panel cat-proj' }, h('h2', null, 'بيانات المشروع'),
      (r.auto || []).length ? h('p', { class: 'muted small' }, 'الحقول المعلّمة «تلقائي» مأخوذة من نظام الشؤون الإدارية (سجل المشاريع والعقود وتوزيع الموظفين). راجعها؛ العملة والإجمالي ورقم الاتفاقية من اتفاقية التمويل.') : null,
      h('div', { class: 'po-grid' }, fields)), procSection);
  }

  // ---- البنود: جدول للعرض والمتابعة، ولوحة جانبية لإدخال بند واحد
  const secCodes = () => b.sections.map((x) => x.code);
  const missing = (l) => lineMissing(l, secCodes());
  const calcText = (l) => {
    if (l.qty == null || l.unitCost == null) return null;
    const parts = [money(l.qty)];
    if (l.months != null && l.months !== 1) parts.push(money(l.months));
    parts.push(money(l.unitCost));
    return parts.join(' × ');
  };
  const FIELD_LBL = { code: 'الرمز', section: 'القسم', name: 'الاسم بالعربية', nameEn: 'الاسم بالإنجليزية', kind: 'نوع الصرف', qty: 'الكمية', unitCost: 'تكلفة الوحدة' };
  const newLine = (sec) => {
    const n = b.lines.filter((l) => l.section === sec).map((l) => parseInt(String(l.code).split('.').pop(), 10)).filter(Number.isFinite);
    return { code: sec ? `${sec}.${(n.length ? Math.max(...n) : 0) + 1}` : '', section: sec || '', name: '', nameEn: '', kind: '', po: true, unit: '', qty: null, months: null, unitCost: null, share: null, center: '', closed: false, notes: '' };
  };

  function sectionsPanel() {
    const box = h('div', { class: 'bd-secs' });
    b.sections.forEach((s, i) => box.append(h('div', { class: 'bd-sec' },
      inp(s.code, (v) => { const old = s.code; s.code = v; b.lines.forEach((l) => { if (l.section === old) l.section = v; }); }, { label: 'رمز القسم', cls: 'bd-code', ph: 'رمز' }),
      inp(s.name, (v) => { s.name = v; }, { label: 'اسم القسم', ph: 'اسم القسم بالعربية' }),
      inp(s.nameEn, (v) => { s.nameEn = v; }, { label: 'Section name', ph: 'Section name (English)', ltr: true }),
      h('b', { class: 'num', 'data-sec-total': s.code }, ''),
      canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': 'حذف القسم', onclick: async () => {
        const n = b.lines.filter((l) => l.section === s.code).length;
        if (n && !(await confirmBox(`في هذا القسم ${n} بنداً ستبقى بلا قسم. حذف القسم؟`, 'حذف', true))) return;
        b.sections.splice(i, 1); changed(true);
      } }, '×') : null)));
    if (canEdit) box.append(h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { b.sections.push({ code: String(Math.max(0, ...b.sections.map((x) => parseInt(x.code, 10)).filter(Number.isFinite)) + 1), name: '', nameEn: '' }); changed(true); } }, icon('plus'), 'إضافة قسم'));
    return h('details', { class: 'pt-panel cat-fin bd-secpanel', open: !b.sections.length || null }, h('summary', null, h('h2', null, 'أقسام الموازنة', h('small', null, b.sections.length))),
      h('p', { class: 'muted small' }, 'كما في موازنة الممول. تغيير رمز القسم ينقل بنوده معه.'), box);
  }

  // ما صُرف على البند من طلبات الشراء المعتمدة وما هو قيد الاعتماد، والمتبقي بإشارة ضوئية
  function spendTag(l) {
    const s = spend?.lines?.[l.code];
    if (!s) return null;
    const amount = lineTotal(l), left = Math.round((amount - s.approved - s.pending) * 100) / 100;
    const lvl = left < -0.005 ? 'over' : amount > 0 && left < amount * 0.1 ? 'near' : 'ok';
    return h('div', { class: `bd-spend ${lvl}`, title: `صُرف ${money(s.approved)} · قيد الاعتماد ${money(s.pending)} · ${s.count} طلباً` },
      h('i', { class: `po-light ${lvl}` }), `متبقٍ ${money(left)}`);
  }

  function linesTab() {
    const codes = secCodes();
    const all = b.lines;
    const incomplete = all.filter((l) => missing(l).length);
    const counts = { all: all.length, missing: incomplete.length, po: all.filter((l) => l.po && !l.closed).length, closed: all.filter((l) => l.closed).length };
    const pass = (l) => (filter === 'missing' ? missing(l).length > 0 : filter === 'po' ? l.po && !l.closed : filter === 'closed' ? l.closed : true);
    const done = all.length - incomplete.length;

    // الجدول
    const tb = h('tbody');
    const groups = [...b.sections.map((s) => ({ code: s.code, title: s.name || '(قسم بلا اسم)' })),
      ...(all.some((l) => !codes.includes(l.section)) ? [{ code: null, title: 'بنود بلا قسم معرّف' }] : [])];
    const rowOf = (l) => {
      const miss = missing(l);
      const calc = calcText(l);
      const tr = h('tr', { class: `bd-row${cur === l ? ' cur' : ''}${l.closed ? ' bd-closed' : ''}`, tabindex: '0', onclick: (e) => { if (e.target.closest('input')) return; openLine(l); },
        onkeydown: (e) => { if (e.key === 'Enter') openLine(l); } },
        h('td', { class: 'c' }, canEdit ? h('input', { type: 'checkbox', checked: picked.has(l), 'aria-label': `تحديد البند ${l.code}`, onchange: (e) => { if (e.target.checked) picked.add(l); else picked.delete(l); paintBulk(); } }) : null),
        h('td', { class: 'num bd-c' }, l.code || '—'),
        h('td', null, h('div', { class: 'bd-nm' }, miss.length ? h('span', { class: 'bd-dot', title: `ناقص: ${miss.map((k) => FIELD_LBL[k]).join('، ')}` }) : null, l.name || h('i', { class: 'muted' }, 'بلا اسم')),
          h('div', { class: 'bd-en', dir: 'ltr' }, l.nameEn || '—')),
        h('td', null, l.kind ? h('span', { class: 'bd-kind' }, l.kind) : h('span', { class: 'muted' }, '—'), l.po && !l.closed ? null : h('span', { class: 'bd-nopo', title: 'لا يظهر في طلبات الشراء' }, l.closed ? 'مغلق' : 'لا يُطلب')),
        h('td', { class: 'num' }, calc ? h('span', { dir: 'ltr' }, calc) : h('span', { class: 'bd-miss' }, 'ناقص')),
        h('td', { class: 'num bd-tot' }, calc ? money(lineTotal(l)) : '—', spendTag(l)));
      return tr;
    };
    rowMaker = rowOf;
    for (const g of groups) {
      const rows = all.filter((l) => (g.code == null ? !codes.includes(l.section) : l.section === g.code));
      const shown = rows.filter(pass);
      if (filter !== 'all' && !shown.length) continue;
      const fold = folded.has(g.code);
      tb.append(h('tr', { class: 'bd-gh' },
        h('td', { colspan: 2 }, h('button', { type: 'button', class: 'bd-fold', 'aria-expanded': String(!fold), onclick: () => { if (fold) folded.delete(g.code); else folded.add(g.code); draw(); } }, fold ? '◂' : '▾', ' ', g.code ?? '')),
        h('td', { colspan: 3 }, g.title, h('span', { class: 'muted small' }, `  · ${rows.length} بنداً`)),
        h('td', { class: 'num' }, g.code == null ? '' : h('b', { 'data-sec-total': g.code }))));
      if (!fold) shown.forEach((l) => tb.append(rowOf(l)));
      if (!fold && canEdit && g.code != null && filter === 'all') tb.append(h('tr', { class: 'bd-addrow' }, h('td', { colspan: 6 }, h('button', { type: 'button', class: 'po-link', onclick: () => { const l = newLine(g.code); b.lines.splice(rows.length ? b.lines.indexOf(rows[rows.length - 1]) + 1 : b.lines.length, 0, l); changed(); openLine(l); } }, '+ بند في هذا القسم'))));
    }

    const chip = (k, t) => h('button', { type: 'button', class: 'bd-chip', 'aria-pressed': String(filter === k), onclick: () => { filter = k; draw(); } }, t, h('b', null, counts[k]));
    const bulk = h('div', { class: 'bd-bulk' });
    function paintBulk() {
      clear(bulk);
      if (!picked.size) { bulk.hidden = true; return; }
      bulk.hidden = false;
      const secSel = h('select', { 'aria-label': 'نقل المحدد إلى قسم' }, h('option', { value: '' }, 'نقل إلى قسم…'), b.sections.map((s) => h('option', { value: s.code }, `${s.code} — ${s.name}`)));
      secSel.addEventListener('change', () => { if (!secSel.value) return; picked.forEach((l) => { l.section = secSel.value; }); picked.clear(); changed(true); });
      const kindSel = h('select', { 'aria-label': 'نوع الصرف للمحدد' }, h('option', { value: '' }, 'نوع الصرف…'), kinds.map((k) => h('option', { value: k }, k)));
      kindSel.addEventListener('change', () => { if (!kindSel.value) return; picked.forEach((l) => { l.kind = kindSel.value; }); picked.clear(); changed(true); });
      bulk.append(h('b', null, `المحدد: ${picked.size}`), secSel, kindSel,
        h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { picked.forEach((l) => { l.po = true; }); picked.clear(); changed(true); } }, 'بطلب شراء: نعم'),
        h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { picked.forEach((l) => { l.po = false; }); picked.clear(); changed(true); } }, 'بطلب شراء: لا'),
        h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: async () => { if (!(await confirmBox(`حذف ${picked.size} بنداً؟`, 'حذف', true))) return; b.lines = b.lines.filter((l) => !picked.has(l)); if (picked.has(cur)) cur = null; picked.clear(); changed(true); } }, 'حذف'),
        h('button', { type: 'button', class: 'po-link', onclick: () => { picked.clear(); draw(); } }, 'إلغاء التحديد'));
    }
    const shownLines = () => [...tb.querySelectorAll('tr.bd-row')].length;
    const head = h('div', { class: 'bd-lhead' },
      h('div', { class: 'bd-chips' }, chip('all', 'الكل'), chip('missing', 'ناقصة'), chip('po', 'بطلب شراء'), chip('closed', 'مغلقة')),
      h('span', { class: 'bd-sp' }),
      canEdit && incomplete.length ? h('button', { type: 'button', class: 'pt-btn', onclick: () => openLine(incomplete[0]) }, `إكمال الناقص (${incomplete.length})`) : null,
      canEdit ? h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => {
        if (!b.sections.length) { toast('أضف قسماً أولاً من «أقسام الموازنة»', 'err'); return; }
        const sec = cur?.section && codes.includes(cur.section) ? cur.section : b.sections[0].code;
        const l = newLine(sec); b.lines.push(l); filter = 'all'; changed(); openLine(l);
      } }, icon('plus'), 'بند جديد') : null);
    const progress = all.length ? h('div', { class: 'bd-prog' }, h('span', { class: 'muted small' }, `اكتمال البنود: ${done} من ${all.length}`),
      h('div', { class: 'bd-pbar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(all.length), 'aria-valuenow': String(done) }, h('i', { style: { width: `${Math.round((done / all.length) * 100)}%` } }))) : null;
    paintBulk();
    const table = all.length ? h('div', { class: 'po-wrap' }, h('table', { class: 'bd-view' },
      h('thead', null, h('tr', null, ['', 'الرمز', 'البند', 'النوع', 'الحساب', 'الإجمالي'].map((c) => h('th', null, c)))), tb))
      : h('p', { class: 'empty' }, b.sections.length ? 'لا بنود بعد. أضف أول بند أو استورد القالب من Excel.' : 'أضف قسماً أولاً من «أقسام الموازنة»، ثم البنود داخله، أو استورد القالب من Excel.');
    void shownLines;
    const listPanel = h('section', { class: 'pt-panel cat-hr bd-list' }, h('h2', null, 'بنود الموازنة'), progress, head, bulk, table);
    return h('div', null, sectionsPanel(), h('div', { class: `bd-split${cur ? ' open' : ''}` }, listPanel, cur ? linePanel(cur) : null));
  }

  // نوع الصرف: من القائمة المشتركة، وآخر خيار يتيح كتابة نوع جديد يُحفظ في القائمة لكل الموازنات
  function kindField(l, refresh) {
    const box = h('div', { class: 'bd-kindf' });
    const pick = () => {
      const s = h('select', { disabled: ro, 'aria-label': 'نوع الصرف' }, h('option', { value: '' }, '—'),
        kinds.map((k) => h('option', { value: k, selected: k === l.kind }, k)),
        l.kind && !kinds.includes(l.kind) ? h('option', { value: l.kind, selected: true }, l.kind) : null,
        canEdit ? h('option', { value: '__new' }, '+ نوع صرف جديد…') : null);
      s.addEventListener('change', () => {
        if (s.value === '__new') { write(); return; }
        l.kind = s.value; refresh(); changed();
      });
      clear(box).append(s);
    };
    const write = () => {
      const t = h('input', { placeholder: 'اسم نوع الصرف الجديد', 'aria-label': 'نوع صرف جديد', maxlength: 60 });
      const add = () => {
        const v = t.value.replace(/\s+/g, ' ').trim();
        if (!v) { t.focus(); return; }
        if (!kinds.includes(v)) kinds.push(v);
        l.kind = v; refresh(); changed(); pick();
        toast(`أُضيف «${v}» إلى أنواع الصرف`);
      };
      t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') pick(); });
      clear(box).append(h('div', { class: 'bd-kindnew' }, t, h('button', { type: 'button', class: 'pt-btn', onclick: add }, 'إضافة'), h('button', { type: 'button', class: 'po-link', onclick: pick }, 'إلغاء')));
      t.focus();
    };
    pick();
    return box;
  }

  function openLine(l) { cur = l; draw(); requestAnimationFrame(() => { document.querySelector('.bd-panel [data-first]')?.focus(); document.querySelector('.bd-row.cur')?.scrollIntoView({ block: 'nearest' }); }); }

  // لوحة إدخال بند واحد: حقول مجمّعة، والحساب يظهر فوراً، والناقص مؤطّر
  function linePanel(l) {
    const miss = new Set(missing(l));
    const codes = secCodes();
    const order = b.lines;
    const i = order.indexOf(l);
    const calcBox = h('div', { class: 'bd-calc' });
    const paintCalc = () => {
      const c = calcText(l);
      clear(calcBox).append(h('div', null, c ? h('span', { dir: 'ltr' }, `${c} = `) : h('span', { class: 'bd-miss' }, `أدخل ${[l.qty == null ? 'الكمية' : null, l.unitCost == null ? 'تكلفة الوحدة' : null].filter(Boolean).join(' و')}`), c ? h('b', null, `${money(lineTotal(l))} ${b.meta.currency || ''}`) : null),
        h('div', { class: 'muted small' }, `حصة الممول ${l.share == null ? 100 : Math.round(l.share * 10000) / 100}% = ${money(donorShare(l))} · أخرى ${money(lineTotal(l) - donorShare(l))}`));
    };
    const note = h('p');
    const paintMiss = () => {
      const m = missing(l);
      document.querySelectorAll('.bd-panel .bd-fld[data-key]').forEach((f) => f.classList.toggle('miss', m.includes(f.dataset.key)));
      note.className = m.length ? 'bd-missnote' : 'bd-good small';
      note.textContent = m.length ? `ناقص: ${m.map((k) => FIELD_LBL[k]).join('، ')}` : 'البند مكتمل ✓';
    };
    const refreshRow = () => { paintCalc(); paintTotals(); paintMiss(); const old = document.querySelector('.bd-row.cur'); if (old && rowMaker) old.replaceWith(rowMaker(l)); };
    const HINT = {
      code: 'رقم البند كما في موازنة الممول، مثل 2.1', section: 'القسم الرئيسي الذي يتبع له البند',
      name: 'كما سيظهر لمقدّم طلب الشراء، مثل: تدقيق مالي داخلي وخارجي', nameEn: 'حرفياً كما في موازنة الممول',
      kind: 'طبيعة الصرف: سلع، خدمات، رواتب…', po: 'ألغِه للرواتب وما لا يُشترى بطلب شراء', unit: 'قطعة، شهر، جلسة… أو «مقطوع» لمبلغ واحد',
      center: 'إن كان البند لمركز بعينه', qty: 'عدد الوحدات', months: 'عدد الأشهر أو المرات؛ اتركه 1 إن لم ينطبق', unitCost: 'سعر الوحدة الواحدة بعملة الموازنة',
      share: 'اتركه 100% إن كان الممول يغطي البند كاملاً', closed: 'لبند انتهى: يبقى للسجل ولا يُطلب عليه',
    };
    const fld = (key, label, el, wide) => h('label', { class: `bd-fld${wide ? ' wide' : ''}${miss.has(key) ? ' miss' : ''}`, 'data-key': key }, h('span', null, label, ['code', 'section', 'name', 'nameEn', 'kind', 'qty', 'unitCost'].includes(key) ? h('i', { class: 'bd-req' }, ' *') : null), el, HINT[key] ? h('small', { class: 'bd-hint' }, HINT[key]) : null);
    const text = (key, opts = {}) => inp(l[key], (v) => { l[key] = v; }, { ...opts, label: opts.label, after: refreshRow });
    const num = (key, opts = {}) => inp(l[key], (v) => { l[key] = v; }, { num: true, ...opts, after: refreshRow });
    const nameEl = text('name', { label: 'الاسم بالعربية' }); nameEl.dataset.first = '1';
    const secSel = h('select', { disabled: ro, 'aria-label': 'القسم' }, codes.map((c) => h('option', { value: c, selected: c === l.section }, `${c} — ${b.sections.find((s) => s.code === c)?.name || ''}`)),
      codes.includes(l.section) ? null : h('option', { value: l.section, selected: true }, l.section || 'اختر القسم'));
    secSel.addEventListener('change', () => { l.section = secSel.value; changed(true); });
    const codeEl = inp(l.code, (v) => { l.code = v; }, { label: 'رمز البند', ltr: true });
    codeEl.addEventListener('change', () => draw());
    const shareEl = inp(l.share == null ? '' : Math.round(l.share * 10000) / 100, (v) => { l.share = v == null ? null : Math.min(1, Math.max(0, v / 100)); }, { num: true, label: 'نسبة مساهمة الممول', ph: '100', after: refreshRow });
    const go = (j) => { if (order[j]) openLine(order[j]); };
    const nextMissing = () => { const rest = [...order.slice(i + 1), ...order.slice(0, i)].find((x) => missing(x).length); if (rest) openLine(rest); else { toast('اكتملت كل البنود ✓'); cur = null; draw(); } };
    paintCalc();
    requestAnimationFrame(paintMiss);
    return h('aside', { class: 'pt-panel bd-panel', 'aria-label': `البند ${l.code}` },
      h('div', { class: 'bd-ph' }, h('b', null, `البند ${l.code || 'جديد'}`), h('span', { class: 'muted small' }, `${i + 1} من ${order.length}`), h('span', { class: 'bd-sp' }),
        h('button', { type: 'button', class: 'bd-nav', 'aria-label': 'البند السابق', disabled: i <= 0, onclick: () => go(i - 1) }, '‹'),
        h('button', { type: 'button', class: 'bd-nav', 'aria-label': 'البند التالي', disabled: i >= order.length - 1, onclick: () => go(i + 1) }, '›'),
        h('button', { type: 'button', class: 'po-x', 'aria-label': 'إغلاق اللوحة', onclick: () => { cur = null; draw(); } }, '×')),
      note,
      h('h3', null, 'البند'),
      h('div', { class: 'bd-fgrid' }, fld('code', 'الرمز', codeEl), fld('section', 'القسم', secSel), fld('name', 'الاسم بالعربية', nameEl, true), fld('nameEn', 'Budget line (English)', text('nameEn', { ltr: true }), true)),
      h('h3', null, 'التصنيف'),
      h('div', { class: 'bd-fgrid' },
        fld('kind', 'نوع الصرف', kindField(l, refreshRow)),
        fld('po', 'يُطلب بطلب شراء؟', chk(l.po, (v) => { l.po = v; refreshRow(); }, 'يُطلب بطلب شراء')),
        fld('unit', 'الوحدة', text('unit', { list: 'bdUnits' })), fld('center', 'المركز المستفيد', text('center'))),
      h('h3', null, 'الحساب'),
      h('div', { class: 'bd-fgrid three' }, fld('qty', 'الكمية', num('qty')), fld('months', 'المدة / التكرار', num('months', { ph: '1' })), fld('unitCost', 'تكلفة الوحدة', num('unitCost'))),
      calcBox,
      h('div', { class: 'bd-fgrid' }, fld('share', 'نسبة مساهمة الممول %', shareEl), fld('closed', 'مغلق (للسجل فقط)', chk(l.closed, (v) => { l.closed = v; refreshRow(); }, 'مغلق'))),
      h('label', { class: 'bd-fld wide' }, h('span', null, 'ملاحظات'), text('notes')),
      h('datalist', { id: 'bdUnits' }, UNITS.map((u) => h('option', { value: u }))),
      canEdit ? h('div', { class: 'bd-pacts' },
        h('button', { type: 'button', class: 'pt-btn', onclick: () => { if (dirty) save(); nextMissing(); } }, 'حفظ والتالي الناقص'),
        h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { const c = newLine(l.section); order.splice(i + 1, 0, c); changed(); openLine(c); } }, '+ بند بعده'),
        h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: async () => { if (!(await confirmBox(`حذف البند ${l.code || ''}؟`, 'حذف', true))) return; order.splice(i, 1); picked.delete(l); cur = order[i] || order[i - 1] || null; changed(true); } }, 'حذف')) : null);
  }

  async function logTab() {
    const box = h('section', { class: 'pt-panel cat-know' }, h('h2', null, 'سجل الموازنة'), h('p', { class: 'muted' }, 'جارٍ التحميل…'));
    try {
      const x = await get(`/api/budgets/${id}/log`);
      const NAMES = { 'budget.save': 'حفظ', 'budget.submit': 'إرسال للاعتماد', 'budget.approve': 'اعتماد', 'budget.return': 'إرجاع للتعديل' };
      box.lastChild.replaceWith(x.log.length ? h('ul', { class: 'bd-log' }, x.log.map((e) => {
        let d = {}; try { d = JSON.parse(e.detail || '{}') || {}; } catch { /* نص */ }
        return h('li', null, h('b', null, NAMES[e.action] || e.action), ` — ${e.actor} — ${when(e.at)}`, d.source === 'excel' ? ' (استيراد من Excel)' : '', d.note ? h('div', { class: 'muted small' }, `السبب: ${d.note}`) : null);
      })) : h('p', { class: 'muted' }, 'لا سجل بعد.'));
    } catch (e) { box.lastChild.replaceWith(h('p', { class: 'notice notice-err' }, e.message)); }
    return box;
  }

  const body = h('div', { class: 'po-form' });
  async function draw() {
    const tabs = h('div', { class: 'bd-tabs', role: 'tablist' }, [['meta', 'بيانات المشروع'], ['lines', 'الأقسام والبنود'], ['log', 'السجل']].map(([k, t]) =>
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; draw(); } }, t)));
    const note = status === 'returned' && r.returnNote ? h('div', { class: 'notice bd-return' }, h('b', null, 'أُرجعت للتعديل: '), r.returnNote) : null;
    const approvedNote = r.approved && status !== 'approved' ? h('p', { class: 'muted small' }, 'النسخة المعتمدة السابقة ما زالت سارية لطلبات الشراء حتى تُعتمد هذه.') : null;
    const content = tab === 'meta' ? metaTab() : tab === 'log' ? await logTab() : linesTab();
    clear(body).append(note, approvedNote, totalsEl, issuesEl, tabs, content);
    paintTotals();
  }
  paintHead();
  if (r.approved) get(`/api/budgets/${id}/spend`).then((x) => { spend = x; if (tab === 'lines') draw(); }).catch(() => {});
  await draw();
  clear(main).append(head, body);
  if (canEdit && (r.auto || []).length && ['none', 'draft'].includes(status)) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 1200); }
}
