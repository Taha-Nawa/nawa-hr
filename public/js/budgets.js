// موازنات المشاريع داخل تطبيق طلب الشراء في البوابة: قائمة «موازنات المشاريع» ومحرّر الموازنة.
// المحاسب يبني موازنة مشاريعه (مباشرة أو من قالب إكسل) ويرسلها، ومدير/ة الشؤون الإدارية والمالية يعتمد أو يُرجع بملاحظة.
import { h, clear, toast, confirmBox, dialog, icon } from './dom.js';
import { get, put, post } from './api.js';
import { frame } from './portal.js';
import { links } from './po.js';
import { KINDS, CURRENCIES, UNITS, META, normalizeBudget, totals, issues, lineTotal, diffLines } from './budget-lib.js';
import { templateFor, readTemplate } from './budget-xlsx.js';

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
      const blob = await templateFor(b);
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
      return h('div', { class: `po-f${k === 'notes' || k === 'nameAr' || k === 'nameEn' ? ' wide' : ''}` }, h('label', null, label, req ? h('span', { class: 'bd-req' }, ' *') : null), el);
    });
    return h('section', { class: 'pt-panel cat-proj' }, h('h2', null, 'بيانات المشروع'), h('div', { class: 'po-grid' }, fields));
  }

  function linesTab() {
    const secBox = h('div', { class: 'bd-secs' });
    b.sections.forEach((s, i) => secBox.append(h('div', { class: 'bd-sec' },
      inp(s.code, (v) => { s.code = v; }, { label: 'رمز القسم', cls: 'bd-code', ph: 'رمز', after: () => {} }),
      inp(s.name, (v) => { s.name = v; }, { label: 'اسم القسم', ph: 'اسم القسم بالعربية' }),
      inp(s.nameEn, (v) => { s.nameEn = v; }, { label: 'Section name', ph: 'Section name (English)', ltr: true }),
      h('b', { class: 'num', 'data-sec-total': s.code }, ''),
      canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': 'حذف القسم', onclick: async () => {
        const n = b.lines.filter((l) => l.section === s.code).length;
        if (n && !(await confirmBox(`في هذا القسم ${n} بنداً ستبقى بلا قسم. حذف القسم؟`, 'حذف', true))) return;
        b.sections.splice(i, 1); changed(true);
      } }, '×') : null)));
    if (canEdit) secBox.append(h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { b.sections.push({ code: String(b.sections.length + 1), name: '', nameEn: '' }); changed(true); } }, icon('plus'), 'إضافة قسم'));

    const COLS = ['الرمز', 'اسم البند', 'Budget line (English)', 'نوع الصرف', 'بطلب شراء', 'الوحدة', 'الكمية', 'المدة', 'تكلفة الوحدة', 'الإجمالي', 'نسبة الممول %', 'المركز', 'مغلق', 'ملاحظات', ''];
    const tb = h('tbody');
    const secCodes = b.sections.map((s) => s.code);
    const groups = [...b.sections.map((s) => ({ code: s.code, title: `${s.code} — ${s.name || '(بلا اسم)'}` })),
      ...(b.lines.some((l) => !secCodes.includes(l.section)) ? [{ code: null, title: 'بنود بلا قسم معرّف' }] : [])];
    for (const g of groups) {
      const rows = b.lines.filter((l) => (g.code == null ? !secCodes.includes(l.section) : l.section === g.code));
      tb.append(h('tr', { class: 'bd-gh' }, h('td', { colspan: 9 }, g.title), h('td', { class: 'num' }, g.code == null ? '' : h('b', { 'data-sec-total': g.code })), h('td', { colspan: 5 },
        canEdit && g.code != null ? h('button', { type: 'button', class: 'po-link', onclick: () => {
          const n = rows.length + 1;
          b.lines.splice(b.lines.indexOf(rows[rows.length - 1]) + 1 || b.lines.length, 0, { code: `${g.code}.${n}`, section: g.code, name: '', nameEn: '', kind: '', po: true, unit: '', qty: null, months: null, unitCost: null, share: null, center: '', closed: false, notes: '' });
          changed(true);
        } }, '+ بند في هذا القسم') : null)));
      for (const l of rows) {
        const tot = h('td', { class: 'num bd-tot' }, money(lineTotal(l)));
        const upd = () => { tot.textContent = money(lineTotal(l)); };
        const secSel = h('select', { disabled: ro, 'aria-label': 'القسم', class: 'bd-code' }, secCodes.map((c) => h('option', { value: c, selected: c === l.section }, c)), secCodes.includes(l.section) ? null : h('option', { value: l.section, selected: true }, l.section || '—'));
        secSel.addEventListener('change', () => { l.section = secSel.value; changed(true); });
        tb.append(h('tr', { class: l.closed ? 'bd-closed' : null },
          h('td', null, h('div', { class: 'bd-codes' }, inp(l.code, (v) => { l.code = v; }, { label: 'رمز البند', cls: 'bd-code' }), secSel)),
          h('td', null, inp(l.name, (v) => { l.name = v; }, { label: 'اسم البند' })),
          h('td', null, inp(l.nameEn, (v) => { l.nameEn = v; }, { label: 'Budget line', ltr: true })),
          h('td', null, sel(l.kind, KINDS, (v) => { l.kind = v; }, 'نوع الصرف')),
          h('td', { class: 'c' }, chk(l.po, (v) => { l.po = v; }, 'يُطلب بطلب شراء')),
          h('td', null, inp(l.unit, (v) => { l.unit = v; }, { label: 'الوحدة', list: 'bdUnits', cls: 'bd-s' })),
          h('td', null, inp(l.qty, (v) => { l.qty = v; }, { num: true, label: 'الكمية', cls: 'bd-n', after: upd })),
          h('td', null, inp(l.months, (v) => { l.months = v; }, { num: true, label: 'المدة', cls: 'bd-n', ph: '1', after: upd })),
          h('td', null, inp(l.unitCost, (v) => { l.unitCost = v; }, { num: true, label: 'تكلفة الوحدة', cls: 'bd-n', after: upd })),
          tot,
          h('td', null, inp(l.share == null ? '' : Math.round(l.share * 10000) / 100, (v) => { l.share = v == null ? null : Math.min(1, Math.max(0, v / 100)); }, { num: true, label: 'نسبة الممول', cls: 'bd-n', ph: '100' })),
          h('td', null, inp(l.center, (v) => { l.center = v; }, { label: 'المركز', cls: 'bd-s' })),
          h('td', { class: 'c' }, chk(l.closed, (v) => { l.closed = v; }, 'مغلق')),
          h('td', null, inp(l.notes, (v) => { l.notes = v; }, { label: 'ملاحظات' })),
          h('td', null, canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': `حذف البند ${l.code}`, onclick: () => { b.lines.splice(b.lines.indexOf(l), 1); changed(true); } }, '×') : null)));
      }
    }
    return h('div', null,
      h('section', { class: 'pt-panel cat-fin' }, h('h2', null, 'أقسام الموازنة'), h('p', { class: 'muted small' }, 'كما في موازنة الممول. مجموع كل قسم يُحسب من بنوده.'), secBox),
      h('section', { class: 'pt-panel cat-hr' }, h('h2', null, 'بنود الموازنة'),
        h('p', { class: 'muted small' }, 'الإجمالي = الكمية × المدة × تكلفة الوحدة. «بطلب شراء» يحدد ظهور البند لمقدّم الطلب (ألغِه للرواتب وما لا يُشترى). البند المغلق يبقى للسجل ولا يُطلب عليه.'),
        b.sections.length ? null : h('p', { class: 'bd-warn' }, 'أضف قسماً أولاً، ثم البنود داخله.'),
        h('div', { class: 'po-wrap' }, h('table', { class: 'bd-table' }, h('thead', null, h('tr', null, COLS.map((c) => h('th', null, c)))), tb)),
        h('datalist', { id: 'bdUnits' }, UNITS.map((u) => h('option', { value: u })))));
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
  await draw();
  clear(main).append(head, body);
}
