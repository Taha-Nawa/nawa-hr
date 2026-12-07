// «طلب شراء / خدمة» داخل بوابة النوى الرقمية: حقول منظمة بدل الورقة، والنموذج المعتمد يُولَّد منها تلقائياً (معاينة حيّة وطباعة وWord).
// كل طلب يُحفظ ببياناته (المشروع، البند، الأصناف، المبالغ) فتُبنى عليه لاحقاً لوحة المالية وحدود البنود.
// المرفقات روابط فقط (Drive/OneDrive...) ولا تُرفع ملفات إلى الخادم.
import { h, clear, toast, confirmBox, icon, dialog } from './dom.js';
import { get, post, put, del, api } from './api.js';
import { frame, resetInbox } from './portal.js';
import { procEditor } from './proc-ui.js';
import { pickMethod, quotesText, METHODS as METHODS_AR } from './budget-lib.js';
import { COLS, normFmt, effFmt, textDir, groupsOf, fixSpans, removeItem, shareNote, unshare, balanceNotes, isLong, DEF as FMT_DEF, COMPACT as FMT_COMPACT } from './po-format.js';

const STATUS = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض' };
const CUR = [['ILS', 'شيكل ₪'], ['USD', 'دولار $'], ['JOD', 'دينار أردني'], ['EUR', 'يورو €']];
const CUR_SYM = { ILS: '₪', USD: '$', JOD: 'د.أ', EUR: '€' };
const SIG_LEN = 14;
const S = { reqTitle: 0, reqName: 1, mgrTitle: 3, mgrName: 4, accountant: 6, attach: 7, finTitle: 8, finName: 9 };
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const when = (t) => { if (!t) return '—'; const d = new Date(`${t.replace(' ', 'T')}Z`); return Number.isNaN(+d) ? t : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

export function links(active, canManage, budgets) {
  return [
    { href: '#/po', label: 'طلباتي وطلبات فريقي', on: active === 'list', badge: (x) => x.pending + x.returned },
    { href: '#/po/new', label: 'طلب شراء جديد', on: active === 'new' },
    ...(budgets ? [{ href: '#/po/budgets', label: 'موازنات المشاريع', on: active === 'budgets', badge: (x) => x.budgets }] : []),
    ...(canManage ? [{ href: '#/po/settings', label: 'إعدادات طلب الشراء', on: active === 'settings' }] : []),
    { href: '#/portal', label: 'العودة إلى البوابة' },
  ];
}

// ---------------------------------------------------------------- القائمة
export async function renderPoList(root, me, { onSignOut }) {
  document.title = 'طلبات الشراء — بوابة النوى الرقمية';
  let main = frame(root, me, { title: 'طلبات الشراء', onSignOut, links: links('list') });
  let r, c;
  try { [r, c] = await Promise.all([get('/api/po'), get('/api/po/config')]); } catch (e) { clear(main).append(h('div', { class: 'notice notice-err' }, e.message)); return; }
  main = frame(root, me, { title: 'طلبات الشراء', onSignOut, links: links('list', c.canManage, c.budgets) });
  const table = (rows, mine) => (rows.length ? h('div', { class: 'po-wrap' }, h('table', { class: 'po-table' },
    h('thead', null, h('tr', null, ['الرقم', 'العنوان', 'المشروع', 'الإجمالي', 'المراحل', 'الحالة', mine ? null : 'مقدّم الطلب', 'آخر تعديل'].filter((x) => x !== null).map((t) => h('th', null, t)))),
    h('tbody', null, rows.map((o) => h('tr', null,
      h('td', { class: 'num' }, o.number || '—'),
      h('td', null, h('a', { href: `#/po/${o.id}` }, o.title || `طلب #${o.id}`)),
      h('td', null, o.project || '—'),
      h('td', { class: 'num' }, `${money(o.total)} ${CUR_SYM[o.currency] || ''}`),
      h('td', null, stageDots(o)),
      h('td', null, statusPill(o)),
      mine ? null : h('td', null, o.requester),
      h('td', { class: 'num' }, when(o.updatedAt)))))))
    : h('p', { class: 'empty' }, mine ? 'لا توجد طلبات بعد. ابدأ بـ«طلب شراء جديد».' : 'لا توجد طلبات.'));
  const waiting = r.orders.filter((o) => o.canAct);
  const mine = r.orders.filter((o) => o.mine && !o.canAct), team = r.orders.filter((o) => !o.mine && !o.canAct);
  const star = () => h('img', { src: '/img/star.svg', alt: '', class: 'pt-star' });
  clear(main).append(
    h('div', { class: 'po-actions' }, h('a', { class: 'pt-btn', href: '#/po/new' }, icon('plus'), 'طلب شراء جديد')),
    waiting.length ? h('section', { class: 'pt-panel cat-fin po-waiting' }, h('h2', null, star(), 'بانتظار اعتمادك', h('small', null, waiting.length)), table(waiting, false)) : null,
    h('section', { class: 'pt-panel cat-fin' }, h('h2', null, star(), 'طلباتي', h('small', null, mine.length)), table(mine, true)),
    team.length ? h('section', { class: 'pt-panel cat-hr' }, h('h2', null, star(), me.role === 'admin' ? 'كل الطلبات' : 'طلبات فريقي ومراجعاتي', h('small', null, team.length)), table(team, false)) : null);
}

// حالة الطلب بكلمات واضحة، ومراحل السلسلة نقاطاً ملوّنة (أخضر اعتُمد، برتقالي ينتظر الآن، رمادي لاحقاً، أحمر رُفض أو أُرجع)
export function statusPill(o) {
  if (o.status === 'draft' && o.returnNote) return h('span', { class: 'po-st returned' }, 'أُرجع للتعديل');
  if (o.status === 'submitted') {
    const st = (o.chain || []).find((x) => x.key === o.step);
    return h('span', { class: 'po-st submitted', title: st?.name ? `${st.label}: ${st.name}` : '' }, `بانتظار ${st?.label || 'الاعتماد'}`);
  }
  return h('span', { class: `po-st ${o.status}` }, STATUS[o.status] || o.status);
}
export function stageDots(o) {
  const chain = (o.chain || []).filter((x) => x.status !== 'skipped');
  if (!chain.length) return h('span', { class: 'muted small' }, o.status === 'draft' ? 'لم يُرسل بعد' : '—');
  return h('span', { class: 'po-dots', role: 'img', 'aria-label': chain.map((x) => `${x.label}: ${DOT_LBL[dotOf(o, x)]}`).join('، ') },
    chain.map((x) => h('i', { class: `po-dot ${dotOf(o, x)}`, title: `${x.label}${x.name ? ` — ${x.name}` : ''}: ${DOT_LBL[dotOf(o, x)]}` })));
}
const DOT_LBL = { done: 'اعتُمد', now: 'بانتظاره الآن', later: 'لاحقاً', bad: 'رفض أو أرجع' };
const dotOf = (o, x) => (x.status === 'approved' ? 'done' : x.status === 'rejected' || x.status === 'returned' ? 'bad' : o.status === 'submitted' && x.key === o.step ? 'now' : 'later');

// ---------------------------------------------------------------- المحرر
export async function renderPoEdit(root, me, { onSignOut, id }) {
  const isNew = id === 'new';
  let main = frame(root, me, { title: 'طلب شراء / خدمة', onSignOut, links: links(isNew ? 'new' : '') });
  let cfgR, pre, ordR, order;
  try {
    [cfgR, pre, ordR] = await Promise.all([get('/api/po/config'), get('/api/po/prefill'), isNew ? null : get(`/api/po/${id}`)]);
  } catch (e) { clear(main).append(h('div', { class: 'notice notice-err', role: 'alert' }, e.message)); return; }
  const cfg = cfgR.form;
  // مشاريع الموظف فقط (من توزيع المشاريع في نظام الشؤون الإدارية)؛ من لا توزيع له يرى كل المشاريع
  const funders = (pre.prefill.funders || []).map((x) => x.toLowerCase());
  const mine = cfg.projects.filter((x) => { const d = x.donor.toLowerCase(); return d && funders.some((y) => d.includes(y) || y.includes(d)); });
  const legacy = mine.length ? mine : cfg.projects;
  // سجل المشاريع أولاً (الاسم العربي إن وُجد، والممول والمحاسب من السجل)، ثم ما في القوائم القديمة ولم يقابله مشروع
  const reg0 = (pre.prefill.projects || []).map((p) => ({ name: p.nameAr || p.name, code: p.name, donor: p.donor || '', budgets: [], accountant: p.accountant ? { name: p.accountant, nameEn: p.accountantEn || '' } : {} }));
  const seen0 = new Set(reg0.flatMap((p) => [p.name, p.code].map((x) => String(x).trim().toLowerCase())));
  const myProjects = [...reg0, ...legacy.filter((p) => !seen0.has(p.name.trim().toLowerCase()))];
  for (const p of myProjects) { const old = legacy.find((x) => x.name.trim().toLowerCase() === String(p.code || '').toLowerCase() || x.name.trim() === p.name); if (old && !p.budgets.length) p.budgets = old.budgets; }
  main = frame(root, me, { title: 'طلب شراء / خدمة', onSignOut, links: links(isNew ? 'new' : '', cfgR.canManage, cfgR.budgets) });

  // الحالة: نفس صيغة بيانات النموذج المعتمد (meta/addr/items/sig) كي تولّد المعاينة والطباعة منها مباشرة
  let st = { meta: { project: '', donor: '', budget: '', center: '', date: '', currency: 'ILS' }, addr: '', items: [], sig: Array(SIG_LEN).fill(''), lang: 'ar', auto: [], links: [] };
  let title = '', planned = '', version = 0, canEdit = true, oid = isNew ? null : Number(id);

  if (isNew) {
    const p = pre.prefill, auto = new Set();
    const setA = (key, v, fn) => { if (v) { fn(v); auto.add(key); } };
    setA('meta:center', p.center, (v) => { st.meta.center = v; });
    setA('addr', p.name, (v) => { st.addr = v; });
    setA(`sig:${S.reqTitle}`, p.title, (v) => { st.sig[S.reqTitle] = v; });
    setA(`sig:${S.reqName}`, p.name, (v) => { st.sig[S.reqName] = v; });
    if (p.manager) { setA(`sig:${S.mgrTitle}`, p.manager.title, (v) => { st.sig[S.mgrTitle] = v; }); setA(`sig:${S.mgrName}`, p.manager.name, (v) => { st.sig[S.mgrName] = v; }); }
    setA(`sig:${S.finTitle}`, cfg.signers.financeTitle, (v) => { st.sig[S.finTitle] = v; });
    setA(`sig:${S.finName}`, cfg.signers.financeName, (v) => { st.sig[S.finName] = v; });
    // مشروع واحد للموظف في سجل المشاريع (أو في القوائم القديمة) يُختار تلقائياً مع ممولّه ومحاسبه
    const hits = p.projectsMine ? reg0 : mine;
    if (hits.length === 1) {
      setA('meta:project', hits[0].name, (v) => { st.meta.project = v; });
      setA('meta:donor', hits[0].donor, (v) => { st.meta.donor = v; });
      setA(`sig:${S.accountant}`, hits[0].accountant?.name, (v) => { st.sig[S.accountant] = v; });
    }
    st.items = [{ a: '', u: '', q: '', p: '', n: '', s: 1 }];
    st.auto = [...auto];
  } else {
    order = ordR.order;
    const d = order.data || {};
    st = { ...st, ...d, meta: { ...st.meta, ...(d.meta || {}) }, sig: [...(d.sig || []), ...Array(SIG_LEN).fill('')].slice(0, Math.max(SIG_LEN, (d.sig || []).length)), auto: d.auto || [], links: d.links || [] };
    st.items = (d.items || []).filter((it) => it && (it.a || it.u || it.q || it.p || it.n));
    if (!st.items.length) st.items = [{ a: '', u: '', q: '', p: '', n: '', s: 1 }];
    title = order.title || ''; planned = order.plannedDate || ''; version = order.version; canEdit = order.canEdit;
  }
  st.fmt = normFmt(st.fmt); fixSpans(st.items);

  // ---- المعاينة الحيّة (النموذج المعتمد في إطار من نفس الموقع)
  const frameEl = h('iframe', { src: '/po/print.html', class: 'po-preview', title: 'معاينة النموذج المعتمد', tabindex: '-1' });
  const PAPER = 840; // عرض الورقة داخل المعاينة بالبكسل
  const frameBox = h('div', { class: 'po-frame-box' }, frameEl);
  const fit = () => {
    const w = frameBox.clientWidth; if (!w) return;
    const k = Math.min(1, w / PAPER), hgt = Math.max(560, window.innerHeight - 160);
    frameEl.style.width = `${PAPER}px`; frameEl.style.height = `${Math.round(hgt / k)}px`;
    frameEl.style.transform = `scale(${k})`; frameBox.style.height = `${hgt}px`;
  };
  const ro = new ResizeObserver(fit); ro.observe(frameBox);
  let previewReady = false, previewT = null, outputting = false, outT = null, pages = 0;
  const pagesLabel = () => (pages ? `الطباعة: ${pages === 1 ? 'صفحة واحدة' : pages === 2 ? 'صفحتان' : `${pages} صفحات`}` : '');
  // صفوف الورقة بقدر الأصناف المدخلة (لا 12 صفاً ثابتاً)؛ للطباعة والتصدير تُحذف الصفوف الفارغة أيضاً
  const filled = (it) => it && (it.a || it.u || it.q || it.p || it.n);
  const asTemplate = (forOutput = false) => {
    let items = st.items.map((it) => ({ ...it, f: it.f ? JSON.parse(JSON.stringify(it.f)) : undefined }));
    if (forOutput) for (let i = items.length - 1; i >= 0; i--) if (!filled(items[i]) && !(groupsOf(items)[i].a === i && groupsOf(items)[i].s > 1)) items = removeItem(items, i);
    if (!items.length) items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 });
    const sig = [...st.sig];
    sig[S.attach] = st.links.map((l) => l.name || l.url).join('، ');
    const accStep = (order?.chain || []).find((x) => x.key === 'accountant');
    const budgetAllow = accStep?.budgetOk === true ? 'yes' : accStep?.budgetOk === false ? 'no' : '';
    return { ...st, meta: { ...st.meta, budgetAllow }, items, sig };
  };
  const pushPreview = () => {
    clearTimeout(previewT);
    previewT = setTimeout(() => { if (previewReady && !outputting) frameEl.contentWindow.postMessage({ type: 'po-data', data: asTemplate(), lang: st.lang, config: cfg }, location.origin); }, 350);
  };
  // الطباعة/التصدير: تُرسل الورقة بلا الصفوف الفارغة، ويُطلب الإخراج بعد رسمها، ثم تعود المعاينة كما في المحرّر
  // بعد انتهاء الإخراج (po-done)؛ وحتى ذلك الحين لا تُحدَّث المعاينة كي لا تتغيّر الورقة أثناء بناء ملف Word
  function output(type) {
    if (!previewReady || outputting) return;
    clearTimeout(previewT);
    outputting = true;
    if (type === 'po-word') toast('جارٍ تجهيز ملف Word…');
    const once = (e) => {
      if (e.origin !== location.origin || e.source !== frameEl.contentWindow || e.data?.type !== 'po-rendered') return;
      window.removeEventListener('message', once);
      setTimeout(() => {
        frameEl.contentWindow.postMessage({ type }, location.origin);
        outT = setTimeout(finish, 60000);
      }, st.lang === 'en' ? 900 : 300);
    };
    window.addEventListener('message', once);
    frameEl.contentWindow.postMessage({ type: 'po-data', data: asTemplate(true), lang: st.lang, config: cfg }, location.origin);
  }
  function finish() { clearTimeout(outT); if (!outputting) return; outputting = false; pushPreview(); }
  const onMsg = (e) => {
    if (e.origin !== location.origin || e.source !== frameEl.contentWindow) return;
    if (e.data?.type === 'po-ready') { previewReady = true; pushPreview(); }
    else if (e.data?.type === 'po-done') setTimeout(finish, 300);
    else if (e.data?.type === 'po-error') toast(e.data.message || 'تعذّر تصدير الملف', 'err');
    else if (e.data?.type === 'po-pages') { pages = e.data.pages; document.querySelectorAll('.po-fmt-pages').forEach((x) => { x.textContent = pagesLabel(); }); }
  };
  window.addEventListener('message', onMsg);
  const cleanup = () => { window.removeEventListener('message', onMsg); clearInterval(poll); ro.disconnect(); window.removeEventListener('hashchange', cleanup); };
  window.addEventListener('hashchange', cleanup);

  // ---- الحفظ التلقائي والتحديث من الطرف الآخر
  const stateEl = h('span', { class: 'po-state' }, isNew ? 'جارٍ إنشاء المسودة…' : canEdit ? 'محفوظ ✓' : 'للاطلاع فقط');
  const setState = (t, cls = '') => { stateEl.textContent = t; stateEl.className = `po-state ${cls}`; };
  let dirty = false, saving = false, saveT = null;
  const payload = () => ({ data: asTemplate(), title, plannedDate: planned || null, version });
  async function save() {
    if (!oid || !canEdit || saving || !dirty) return;
    saving = true; dirty = false; setState('جارٍ الحفظ…', 'wait');
    try {
      const r = await put(`/api/po/${oid}`, payload());
      version = r.version; setState(`محفوظ ✓ ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`, 'ok');
    } catch (e) {
      if (e.status === 409) { toast(e.message, 'err'); await refresh(true); } else { dirty = true; setState(e.message || 'تعذّر الحفظ', 'err'); }
    } finally {
      saving = false;
      if (dirty) { clearTimeout(saveT); saveT = setTimeout(save, 3000); }
    }
  }
  const changed = () => { if (!canEdit) return; dirty = true; setState('تعديلات غير محفوظة', 'wait'); clearTimeout(saveT); saveT = setTimeout(save, 1500); pushPreview(); };
  async function refresh(force) {
    if (!oid || (!force && (dirty || saving))) return;
    try {
      const r = await api('GET', `/api/po/${oid}`);
      if (force || r.order.version > version) {
        const d = r.order.data || {};
        st = { ...st, ...d, meta: { ...st.meta, ...(d.meta || {}) }, sig: d.sig || st.sig, auto: d.auto || [], links: d.links || [] };
        st.items = (d.items || []).filter((it) => it && (it.a || it.u || it.q || it.p || it.n));
        if (!st.items.length) st.items = [{ a: '', u: '', q: '', p: '', n: '', s: 1 }];
        st.fmt = normFmt(d.fmt); fixSpans(st.items);
        title = r.order.title || ''; planned = r.order.plannedDate || ''; version = r.order.version;
        draw(); pushPreview();
        if (!force) toast(`حُدّث الطلب بتعديلات ${r.order.updatedBy || 'طرف آخر'}`);
        setState('محدَّث ✓', 'ok');
      }
    } catch { /* المحاولة التالية */ }
  }
  const poll = setInterval(() => { if (!document.hidden) refresh(false); }, 5000);

  // ---- الحقول
  const autoSet = () => new Set(st.auto);
  const isAuto = (k) => st.auto.includes(k);
  const unAuto = (k) => { if (isAuto(k)) st.auto = st.auto.filter((x) => x !== k); };
  const chip = (k) => (isAuto(k) ? h('span', { class: 'po-chip', title: 'من نظام الشؤون الإدارية — يمكنك تعديله' }, 'تلقائي') : null);
  let uid = 0;
  function input(label, key, get, set, opts = {}) {
    const fid = `pof${uid++}`;
    const el = h(opts.area ? 'textarea' : 'input', { id: fid, type: opts.type || 'text', list: opts.list, dir: opts.dir, rows: opts.area ? 2 : null, placeholder: opts.ph || '', readonly: !canEdit, class: isAuto(key) ? 'po-auto' : null, value: get() });
    if (opts.area) el.value = get();
    el.addEventListener('input', () => { set(el.value); if (isAuto(key)) { unAuto(key); el.classList.remove('po-auto'); el.parentElement.querySelector('.po-chip')?.remove(); } opts.after?.(el.value); changed(); });
    return h('div', { class: `po-f${opts.wide ? ' wide' : ''}` }, h('label', { for: fid }, label, chip(key)), el);
  }
  const datalist = (idName, values) => h('datalist', { id: idName }, values.map((v) => h('option', { value: v })));
  // بنود الصرف من الموازنة المعتمدة للمشروع (أسماء بلا مبالغ) ومحاسبه من سجل المشاريع؛ القوائم القديمة احتياط إن لم تُعتمد موازنة
  let reg = { name: null, lines: [], accountant: null }, linesT = null;
  async function loadBudgetLines() {
    const name = (st.meta.project || '').trim();
    if (name === reg.name) return;
    reg = { name, lines: [], accountant: null };
    if (!name) { paintBudgetList(); return; }
    try {
      const x = await get(`/api/budgets/lines?project=${encodeURIComponent(name)}`);
      if ((st.meta.project || '').trim() !== name) return;
      reg = { name, lines: x.lines || [], accountant: x.accountant, procurement: x.procurement, fx: x.fx, budgetCurrency: x.budgetCurrency };
    } catch { /* القوائم الاحتياطية */ }
    paintBudgetList(); updTotal();
    const k = `sig:${S.accountant}`;
    if (canEdit && reg.accountant?.name && (!String(st.sig[S.accountant] || '').trim() || isAuto(k)) && st.sig[S.accountant] !== reg.accountant.name) {
      st.sig[S.accountant] = reg.accountant.name; if (!st.auto.includes(k)) st.auto.push(k); draw(); changed();
    }
  }
  function budgetValues() {
    if (reg.lines.length) return reg.lines.map((l) => `${l.code} ${l.name}`);
    const prj = projectOf();
    return prj ? prj.budgets : [...new Set(myProjects.flatMap((p) => p.budgets))];
  }
  function paintBudgetList() {
    const dl = document.getElementById('poBudgets');
    if (dl) clear(dl).append(...budgetValues().map((v) => h('option', { value: v })));
    const hint = document.getElementById('poBudgetHint');
    if (hint) hint.textContent = reg.lines.length ? `من الموازنة المعتمدة للمشروع (${reg.lines.length} بنداً)` : '';
  }
  const projectOf = () => { const n = st.meta.project.trim(); return myProjects.find((p) => p.name.trim() === n || (p.code && p.code === n)) || cfg.projects.find((p) => p.name.trim() === n); };

  const body = h('div', { class: 'po-form' });
  const totalEl = h('b', { class: 'num' });
  // آلية الشراء حسب حدود المشروع (من موازنته المعتمدة) أو الحدود العامة، وتُعلَّم في النموذج المطبوع
  const methodEl = h('div', { class: 'po-method', 'aria-live': 'polite' });
  function updTotal() {
    const total = st.items.reduce((s, it) => s + num(it.q) * num(it.p), 0);
    totalEl.textContent = `${money(total)} ${CUR_SYM[st.meta.currency] || ''}`;
    const proc = reg.procurement || { ...(cfg.procurement || {}), source: 'general' };
    const m = total > 0 ? pickMethod(total, st.meta.currency || 'ILS', proc, reg.fx, reg.budgetCurrency) : null;
    const src = proc.source === 'project' ? 'حسب حدود الشراء الخاصة بالمشروع' : 'حسب حدود الشراء العامة';
    clear(methodEl).append(!m ? h('span', { class: 'muted small' }, 'تظهر آلية الشراء بعد إدخال الأصناف وأسعارها.')
      : m.error ? h('span', { class: 'muted small' }, `آلية الشراء: ${m.error}.`)
        : h('span', null, h('b', null, 'آلية الشراء: '), h('span', { class: `po-mth ${m.method}` }, m.label), m.quotes ? ` — ${quotesText(m.quotes)} على الأقل` : '', m.note ? ` — ${m.note}` : '', h('small', { class: 'muted' }, ` (${src})`)));
    const key = m && !m.error ? m.method : '';
    const q = m && !m.error ? m.quotes || 0 : 0;
    if ((st.meta.method || '') !== key || (st.meta.quotes || 0) !== q) { st.meta.method = key; st.meta.quotes = q; pushPreview(); }
  }

  // ---- تنسيق نص الجدول: على العمود كاملاً أو على خانة بعينها، ويُحفظ مع الطلب
  let selCell = null; // { i, k } آخر خانة نُقر عليها
  let fmtScope = 'col', fmtCol = 'a';
  const AL_LBL = { start: 'تلقائي (حسب اتجاه النص)', right: 'محاذاة لليمين', center: 'توسيط', left: 'محاذاة لليسار', justify: 'ضبط' };
  const DIR_LBL = { auto: 'تلقائي حسب لغة النص', rtl: 'من اليمين إلى اليسار', ltr: 'من اليسار إلى اليمين' };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function lines(kind) { // أيقونات المحاذاة والاتجاه بخطوط بسيطة
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 18 14'); svg.setAttribute('width', '18'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
    const W = { start: [14, 10, 14, 8], right: [14, 10, 14, 8], center: [14, 10, 14, 8], left: [14, 10, 14, 8], justify: [16, 16, 16, 10] }[kind] || [14, 14, 14, 14];
    W.forEach((w, r) => {
      const x = kind === 'center' ? (18 - w) / 2 : kind === 'left' ? 1 : 17 - w;
      const el = document.createElementNS(SVGNS, 'rect');
      el.setAttribute('x', String(x)); el.setAttribute('y', String(1 + r * 3.5)); el.setAttribute('width', String(w)); el.setAttribute('height', '1.6'); el.setAttribute('rx', '0.8'); el.setAttribute('fill', 'currentColor');
      svg.append(el);
    });
    return svg;
  }
  const targetFmt = () => (fmtScope === 'cell' && selCell ? effFmt(st.fmt, st.items[selCell.i], selCell.k) : st.fmt[fmtCol]);
  function setFmt(prop, v) {
    if (fmtScope === 'cell') {
      if (!selCell || !st.items[selCell.i]) { toast('انقر أولاً على خانة في جدول الأصناف', 'err'); return; }
      const it = st.items[selCell.i];
      it.f = it.f || {}; it.f[selCell.k] = { ...(it.f[selCell.k] || {}), [prop]: v };
    } else st.fmt[fmtCol][prop] = v;
    paintFields(); refreshBar(); changed();
  }
  function setGlobal(prop, v) { st.fmt = normFmt({ ...st.fmt, [prop]: v }); refreshBar(); changed(); }
  // يعكس التنسيق على حقول المحرّر نفسها (الاتجاه والمحاذاة) كي يرى الكاتب ما سيُطبع
  function paintFields() {
    body.querySelectorAll('.po-items [data-k]').forEach((el) => {
      const it = st.items[+el.dataset.i]; if (!it) return;
      const f = effFmt(st.fmt, it, el.dataset.k);
      el.dir = f.dir === 'auto' ? textDir(el.value, 'rtl') : f.dir;
      el.style.textAlign = f.al === 'start' ? 'start' : f.al;
      el.classList.toggle('po-own', !!(it.f && it.f[el.dataset.k] && Object.keys(it.f[el.dataset.k]).length));
      el.classList.toggle('po-sel', !!selCell && selCell.i === +el.dataset.i && selCell.k === el.dataset.k);
    });
  }
  let refreshBar = () => {};
  function fmtBar() {
    if (!canEdit) return null;
    const btn = (label, title, on, child) => h('button', { type: 'button', class: 'po-fb', title, 'aria-label': title, 'aria-pressed': 'false', onclick: on }, child || label);
    const scopeCol = btn('العمود', 'تطبيق التنسيق على العمود كاملاً', () => { fmtScope = 'col'; refreshBar(); });
    const scopeCell = btn('الخانة المحددة', 'تطبيق التنسيق على الخانة التي نقرتَ عليها فقط', () => { fmtScope = 'cell'; refreshBar(); });
    const colSel = h('select', { 'aria-label': 'العمود' }, Object.entries(COLS).map(([k, t]) => h('option', { value: k }, t)));
    colSel.addEventListener('change', () => { fmtCol = colSel.value; fmtScope = 'col'; refreshBar(); });
    const cellInfo = h('span', { class: 'po-fmt-cell muted small' });
    const clearCell = h('button', { type: 'button', class: 'po-fb', title: 'إزالة تنسيق هذه الخانة لتتبع عمودها', onclick: () => {
      const it = selCell && st.items[selCell.i]; if (!it?.f) return;
      delete it.f[selCell.k]; if (!Object.keys(it.f).length) delete it.f; paintFields(); refreshBar(); changed();
    } }, 'يتبع العمود');
    const alBtns = ['start', 'right', 'center', 'left', 'justify'].map((a) => {
      const b = btn('', AL_LBL[a], () => setFmt('al', a), a === 'start' ? h('span', { class: 'po-fb-t' }, 'تلقائي') : lines(a));
      b.dataset.v = a; return b;
    });
    const dirBtns = [['auto', 'تلقائي'], ['rtl', '¶◂'], ['ltr', '▸¶']].map(([d, t]) => { const b = btn(t, DIR_LBL[d], () => setFmt('dir', d)); b.dataset.v = d; return b; });
    const lh = h('select', { 'aria-label': 'التباعد بين الأسطر', title: 'التباعد بين الأسطر' }, [1, 1.05, 1.15, 1.25, 1.35, 1.5].map((v) => h('option', { value: v }, v.toFixed(2))));
    lh.addEventListener('change', () => setGlobal('lh', +lh.value));
    const fsOut = h('b', { class: 'po-fb-v' });
    const fsDn = btn('−', 'تصغير خط الجدول', () => setGlobal('fs', st.fmt.fs - 5));
    const fsUp = btn('+', 'تكبير خط الجدول', () => setGlobal('fs', st.fmt.fs + 5));
    // المزيد: بقية أداة «تنسيق النص» في النموذج المعتمد
    const range = (label, prop, min, max, step, unit) => {
      const out = h('b', { class: 'po-fb-v' });
      const r = h('input', { type: 'range', min, max, step, 'aria-label': label });
      r.addEventListener('input', () => { out.textContent = `${r.value}${unit}`; });
      r.addEventListener('change', () => setGlobal(prop, +r.value));
      return { el: h('label', { class: 'po-fmt-r' }, h('span', null, label), r, out), sync: () => { r.value = st.fmt[prop]; out.textContent = `${st.fmt[prop]}${unit}`; } };
    };
    const padR = range('المسافة داخل الخانة (أعلى/أسفل)', 'pad', 0, 3, 0.1, ' مم');
    const nwR = range('عرض عمود الملاحظات', 'nw', 24, 90, 2, ' مم');
    const split = h('select', { 'aria-label': 'انقسام الصف بين صفحتين' }, [[1, 'ذكي: الصف القصير ينتقل كاملاً والطويل فقط ينقسم'], [0, 'لا ينقسم الصف أبداً']].map(([v, t]) => h('option', { value: v }, t)));
    split.addEventListener('change', () => setGlobal('split', +split.value));
    const more = h('details', { class: 'po-fmt-more' }, h('summary', null, 'المزيد'),
      h('div', { class: 'po-fmt-grid' }, padR.el, nwR.el,
        h('div', { class: 'po-fmt-r' }, h('span', null, 'الصف الطويل عند الطباعة'), split),
        h('div', { class: 'po-fmt-acts' },
          h('button', { type: 'button', class: 'pt-btn ghost', title: 'يوزّع العرض بين عمودي الصنف والملاحظات حسب طول النص', onclick: () => { const nw = balanceNotes(st.items); setGlobal('nw', nw); toast(`عرض الملاحظات: ${nw} مم`); } }, 'موازنة الأعمدة'),
          h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { st.fmt = normFmt({ ...st.fmt, ...FMT_COMPACT }); refreshBar(); changed(); } }, 'ضغط لتقليل الصفحات'),
          h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { st.fmt = normFmt({ a: st.fmt.a, u: st.fmt.u, n: st.fmt.n, ...FMT_DEF }); refreshBar(); changed(); } }, 'الافتراضي'))));
    refreshBar = () => {
      const f = targetFmt();
      scopeCol.setAttribute('aria-pressed', String(fmtScope === 'col')); scopeCell.setAttribute('aria-pressed', String(fmtScope === 'cell'));
      colSel.value = fmtCol; colSel.disabled = fmtScope === 'cell';
      const it = selCell && st.items[selCell.i];
      cellInfo.textContent = fmtScope === 'cell' ? (it ? `${COLS[selCell.k]} — الصنف ${selCell.i + 1}` : 'انقر خانة في الجدول') : '';
      clearCell.hidden = !(fmtScope === 'cell' && it?.f?.[selCell.k]);
      alBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === f.al)));
      dirBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === f.dir)));
      lh.value = String(st.fmt.lh); fsOut.textContent = `${st.fmt.fs}%`; padR.sync(); nwR.sync(); split.value = String(st.fmt.split);
      paintFields();
    };
    return h('div', { class: 'po-fmt', role: 'toolbar', 'aria-label': 'تنسيق نص الجدول' },
      h('div', { class: 'po-fmt-g' }, h('span', { class: 'po-fmt-l' }, 'تطبيق على'), scopeCol, colSel, scopeCell, cellInfo, clearCell),
      h('div', { class: 'po-fmt-g' }, h('span', { class: 'po-fmt-l' }, 'المحاذاة'), ...alBtns),
      h('div', { class: 'po-fmt-g' }, h('span', { class: 'po-fmt-l' }, 'الاتجاه'), ...dirBtns),
      h('div', { class: 'po-fmt-g' }, h('span', { class: 'po-fmt-l' }, 'التباعد'), lh, h('span', { class: 'po-fmt-l' }, 'الخط'), fsDn, fsOut, fsUp),
      h('div', { class: 'po-fmt-g' }, more, h('span', { class: 'po-fmt-pages muted small' }, pagesLabel())));
  }

  // ---- الملاحظة المشتركة: ملاحظة واحدة تمتد على عدة أصناف متجاورة (خانة مدموجة في الورقة)
  let sharing = null; // رقم الصنف الذي تُختار له الأصناف
  function sharePanel(i, cols) {
    const g = groupsOf(st.items);
    const picks = st.items.map((it, j) => {
      if (j === i) return null;
      const cb = h('input', { type: 'checkbox', value: j, checked: g[j].a === g[i].a && g[i].s > 1 });
      return h('label', { class: 'po-share-it' }, cb, h('b', null, `${j + 1}.`), ` ${String(it.a || '(بلا اسم)').slice(0, 60)}`);
    }).filter(Boolean);
    const apply = async () => {
      const chosen = [...panelRow.querySelectorAll('input:checked')].map((x) => +x.value);
      if (!chosen.length) { toast('اختر صنفاً واحداً على الأقل', 'err'); return; }
      const all = [i, ...chosen].sort((x, y) => x - y);
      if (all[all.length - 1] - all[0] !== all.length - 1
        && !(await confirmBox('الملاحظة المشتركة تُكتب في خانة واحدة ممتدة، فيجب أن تكون الأصناف متجاورة. سأنقل الأصناف المحددة لتصبح متتالية بدءاً من موضع أولها، مع الحفاظ على ترتيبها. متابعة؟', 'نقل ودمج'))) return;
      const r = shareNote(st.items, i, chosen);
      sharing = null; selCell = null; draw(); changed();
      toast(r.moved ? 'نُقلت الأصناف ودُمجت ملاحظتها' : 'صارت الملاحظة مشتركة');
    };
    const panelRow = h('tr', { class: 'po-share' }, h('td', { colspan: cols },
      h('div', { class: 'po-share-box' },
        h('p', null, h('b', null, `ملاحظة الصنف ${i + 1} تنطبق أيضاً على:`), h('span', { class: 'muted small' }, ' تظهر في الورقة خانةً واحدة ممتدة بجانب الأصناف المختارة.')),
        picks.length ? h('div', { class: 'po-share-list' }, picks) : h('p', { class: 'muted small' }, 'أضف أصنافاً أخرى أولاً.'),
        h('div', { class: 'po-share-acts' },
          h('button', { type: 'button', class: 'pt-btn', onclick: apply }, 'تطبيق'),
          h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { sharing = null; draw(); } }, 'إلغاء')))));
    return panelRow;
  }

  const growTa = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 3}px`; };
  function itemsTable() {
    const tb = h('tbody');
    const groups = groupsOf(st.items);
    const longOnes = [];
    const row = (it, i) => {
      const g = groups[i];
      const cell = (k, opts = {}) => {
        const area = !opts.num && k !== 'u';
        const el = h(area ? 'textarea' : 'input', { value: it[k] || '', rows: area ? 1 : null, inputmode: opts.num ? 'decimal' : null, dir: opts.num ? 'ltr' : null, readonly: !canEdit, 'aria-label': `${opts.label} — الصنف ${i + 1}`, placeholder: opts.ph || '' });
        if (area) el.value = it[k] || '';
        if (!opts.num) { el.dataset.k = k; el.dataset.i = i; }
        el.addEventListener('focus', () => { if (!opts.num) { selCell = { i, k }; refreshBar(); } });
        el.addEventListener('input', () => {
          it[k] = el.value;
          if (area) growTa(el);
          if (opts.num) { lineT.textContent = money(num(it.q) * num(it.p)); updTotal(); } else paintFields();
          changed();
        });
        if (area) requestAnimationFrame(() => growTa(el));
        return h('td', { class: opts.num ? 'n' : k === 'u' ? 'u' : k === 'a' ? 'a' : 'nn' }, el);
      };
      const lineT = h('td', { class: 'num t' }, money(num(it.q) * num(it.p)));
      if (isLong(it)) longOnes.push(i + 1);
      let notes;
      if (g.a !== i) {
        notes = h('td', { class: 'po-covered' }, h('span', { class: 'po-chip' }, `ضمن ملاحظة الصنف ${g.a + 1}`));
      } else {
        notes = cell('n', { label: 'ملاحظات' });
        if (canEdit && st.items.length > 1) {
          notes.append(h('div', { class: 'po-note-acts' },
            g.s > 1 ? h('span', { class: 'po-chip' }, `مشتركة مع ${g.s - 1}`) : null,
            h('button', { type: 'button', class: 'po-link', onclick: () => { sharing = sharing === i ? null : i; draw(); } }, g.s > 1 ? 'تعديل الأصناف' : 'مشتركة مع أصناف أخرى'),
            g.s > 1 ? h('button', { type: 'button', class: 'po-link', onclick: () => { unshare(st.items, i); draw(); changed(); } }, 'فكّ') : null));
        }
      }
      const tr = h('tr', null, h('td', { class: 'num i' }, i + 1),
        cell('a', { label: 'الصنف / الخدمة', ph: 'الصنف أو الخدمة' }), cell('u', { label: 'الوحدة', ph: 'قطعة' }),
        cell('q', { num: true, label: 'الكمية' }), cell('p', { num: true, label: 'سعر الوحدة' }), lineT, notes,
        h('td', null, canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': `حذف الصنف ${i + 1}`, onclick: () => { removeItem(st.items, i); if (!st.items.length) st.items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 }); selCell = null; sharing = null; draw(); changed(); } }, '×') : null));
      tb.append(tr);
      if (sharing === i) tb.append(sharePanel(i, 8));
    };
    st.items.forEach(row);
    updTotal();
    const wrap = h('div', null, fmtBar(), h('div', { class: 'po-wrap' }, h('table', { class: 'po-items' },
      h('thead', null, h('tr', null, ['#', 'الصنف / الخدمة', 'الوحدة', 'الكمية', 'سعر الوحدة', 'الإجمالي', 'ملاحظات', ''].map((t) => h('th', null, t)))), tb,
      h('tfoot', null, h('tr', null, h('td', { colspan: 5 }, canEdit ? h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { st.items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 }); draw(); changed(); body.querySelector('.po-items tbody tr:last-child textarea')?.focus(); } }, icon('plus'), 'إضافة صنف') : null),
        h('td', { colspan: 3, class: 'po-total' }, 'المجموع: ', totalEl))))),
      methodEl,
      longOnes.length ? h('p', { class: 'po-hint' }, `الوصف طويل في الصنف ${longOnes.join('، ')}: يُفضَّل اسم مختصر للصنف، والمواصفات التفصيلية في رابط مرفق (عرض سعر أو مواصفات) — الطلب يبقى صالحاً كما هو.`) : null);
    requestAnimationFrame(() => refreshBar());
    return wrap;
  }

  function linksBox() {
    const list = h('ul', { class: 'po-links plain' }, st.links.map((l, i) => h('li', null,
      h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.name || l.url),
      canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': 'حذف الرابط', onclick: () => { st.links.splice(i, 1); draw(); changed(); } }, '×') : null)));
    if (!canEdit) return h('div', null, st.links.length ? list : h('p', { class: 'muted small' }, 'لا مرفقات.'));
    const n = h('input', { placeholder: 'اسم المرفق (مثال: عرض سعر 1)', 'aria-label': 'اسم المرفق' });
    const u = h('input', { placeholder: 'https://', dir: 'ltr', 'aria-label': 'رابط المرفق' });
    return h('div', null, list, h('div', { class: 'po-linkadd' }, n, u, h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => {
      const url = u.value.trim();
      if (!/^https:\/\/[^\s]+\.[^\s]+/.test(url)) { toast('الرابط يجب أن يبدأ بـ https://', 'err'); return; }
      st.links.push({ name: n.value.trim(), url }); draw(); changed();
    } }, 'إضافة رابط')), h('p', { class: 'muted small' }, 'المرفقات روابط فقط (Google Drive أو OneDrive مثلاً) ولا تُرفع ملفات إلى النظام. تُطبع أسماؤها في خانة «المرفقات».'));
  }

  function draw() {
    uid = 0;
    const prj = projectOf();
    clear(body).append(
      h('section', { class: 'pt-panel cat-fin' }, h('h2', null, 'بيانات الطلب'),
        h('div', { class: 'po-grid' },
          input('عنوان الطلب (للمتابعة، لا يُطبع)', 'title', () => title, (v) => { title = v; }, { wide: true, ph: 'مثال: قرطاسية أنشطة يناير' }),
          input('تاريخ التنفيذ المخطط', 'planned', () => planned, (v) => { planned = v; }, { type: 'date' }),
          input('تاريخ الطلب (يُطبع)', 'meta:date', () => st.meta.date, (v) => { st.meta.date = v; }, { ph: 'DD/MM/YYYY', dir: 'ltr' }),
          h('div', { class: 'po-f' }, h('label', { for: 'poCur' }, 'العملة'), (() => { const s = h('select', { id: 'poCur', disabled: !canEdit }, CUR.map(([v, t]) => h('option', { value: v, selected: v === st.meta.currency }, t))); s.addEventListener('change', () => { st.meta.currency = s.value; updTotal(); changed(); }); return s; })()),
          h('div', { class: 'po-f' }, h('label', { for: 'poLang' }, 'لغة النموذج المطبوع'), (() => { const s = h('select', { id: 'poLang', disabled: !canEdit }, [['ar', 'عربي'], ['en', 'English']].map(([v, t]) => h('option', { value: v, selected: v === st.lang }, t))); s.addEventListener('change', () => { st.lang = s.value; changed(); }); return s; })()))),
      h('section', { class: 'pt-panel cat-proj' }, h('h2', null, 'المشروع والموازنة'),
        h('div', { class: 'po-grid' },
          input('اسم المشروع', 'meta:project', () => st.meta.project, (v) => { st.meta.project = v; }, { list: 'poProjects', wide: true, after: () => {
            clearTimeout(linesT); linesT = setTimeout(loadBudgetLines, 500);
            const p = projectOf();
            if (p) {
              if (!String(st.meta.donor || '').trim() || isAuto('meta:donor')) { st.meta.donor = p.donor; if (!st.auto.includes('meta:donor')) st.auto.push('meta:donor'); }
              if (p.accountant?.name && (!String(st.sig[S.accountant] || '').trim() || isAuto(`sig:${S.accountant}`))) { st.sig[S.accountant] = p.accountant.name; if (!st.auto.includes(`sig:${S.accountant}`)) st.auto.push(`sig:${S.accountant}`); }
              draw();
            }
          } }),
          input('اسم الممول', 'meta:donor', () => st.meta.donor, (v) => { st.meta.donor = v; }, { list: 'poDonors' }),
          input('بند الصرف', 'meta:budget', () => st.meta.budget, (v) => { st.meta.budget = v; }, { list: 'poBudgets', wide: true }),
          h('p', { id: 'poBudgetHint', class: 'muted small po-bhint' }, reg.lines.length ? `من الموازنة المعتمدة للمشروع (${reg.lines.length} بنداً)` : ''),
          input('المركز', 'meta:center', () => st.meta.center, (v) => { st.meta.center = v; }, { list: 'poCenters' })),
        datalist('poProjects', myProjects.map((p) => p.name)),
        datalist('poDonors', [...new Set(myProjects.map((p) => p.donor).filter(Boolean))]),
        datalist('poBudgets', budgetValues()),
        datalist('poCenters', pre.prefill.centers || [])),
      h('section', { class: 'pt-panel cat-hr' }, h('h2', null, 'الأصناف والخدمات'), itemsTable()),
      h('section', { class: 'pt-panel cat-it' }, h('h2', null, 'المرفقات (روابط)'), linksBox()),
      h('section', { class: 'pt-panel cat-know' }, h('h2', null, 'مقدّم الطلب وخانات الاعتماد'),
        h('div', { class: 'po-grid' },
          input('من (اسم مقدّم الطلب في الخطاب)', 'addr', () => st.addr, (v) => { st.addr = v; }, { wide: true }),
          input('صفة مقدّم الطلب', `sig:${S.reqTitle}`, () => st.sig[S.reqTitle], (v) => { st.sig[S.reqTitle] = v; }),
          input('اسم مقدّم الطلب', `sig:${S.reqName}`, () => st.sig[S.reqName], (v) => { st.sig[S.reqName] = v; }),
          input('المسؤول المباشر — المسمى', `sig:${S.mgrTitle}`, () => st.sig[S.mgrTitle], (v) => { st.sig[S.mgrTitle] = v; }),
          input('المسؤول المباشر — الاسم', `sig:${S.mgrName}`, () => st.sig[S.mgrName], (v) => { st.sig[S.mgrName] = v; }),
          input('محاسب المشروع', `sig:${S.accountant}`, () => st.sig[S.accountant], (v) => { st.sig[S.accountant] = v; }),
          input('الشؤون الإدارية والمالية — المسمى', `sig:${S.finTitle}`, () => st.sig[S.finTitle], (v) => { st.sig[S.finTitle] = v; }),
          input('الشؤون الإدارية والمالية — الاسم', `sig:${S.finName}`, () => st.sig[S.finName], (v) => { st.sig[S.finName] = v; }))));
  }
  void autoSet;

  // إخفاء المعاينة يوسّع مساحة العمل؛ تبقى الورقة محمّلة خارج الشاشة لأن الطباعة وملف Word يُبنيان منها
  const PREV_KEY = 'nawa-po-preview';
  let showPrev = true;
  try { showPrev = localStorage.getItem(PREV_KEY) !== '0'; } catch { /* المتصفح يمنع التخزين */ }
  const layout = h('div', { class: 'po-layout' });
  // زر الإخفاء في رأس المعاينة، وبعد الإخفاء زر عائم ثابت على حافة الشاشة يُعيدها من أي موضع في الصفحة
  const prevBtn = h('button', { type: 'button', class: 'po-prev-hide', title: 'إخفاء المعاينة لتوسيع مساحة العمل' }, 'إخفاء ✕');
  const floatBtn = h('button', { type: 'button', class: 'po-prev-float', title: 'إظهار معاينة النموذج' }, 'إظهار المعاينة');
  const setPrev = (v) => {
    showPrev = v;
    layout.classList.toggle('no-prev', !v);
    floatBtn.hidden = v;
    try { localStorage.setItem(PREV_KEY, v ? '1' : '0'); } catch { /* لا بأس */ }
    requestAnimationFrame(fit);
  };
  prevBtn.addEventListener('click', () => setPrev(false));
  floatBtn.addEventListener('click', () => setPrev(true));
  // ---- سلسلة الاعتماد: المراحل ومعتمِدوها، وأزرار القرار لمعتمِد الخطوة الحالية، والملاحظات والسجل
  const reopen = () => { cleanup(); floatBtn.remove(); renderPoEdit(root, me, { onSignOut, id: String(oid) }); };
  async function submitOrder() {
    if (dirty || saving) { clearTimeout(saveT); dirty = true; await save(); }
    const need = st.meta.quotes || 0, have = st.links.length;
    const warn = need > have ? h('p', { class: 'po-qwarn' }, `آلية الشراء لهذا الطلب «${METHODS_AR[st.meta.method] || ''}» تتطلب ${quotesText(need)} على الأقل، والمرفق ${have ? `${have} فقط` : 'لا شيء'}. أضف روابط عروض الأسعار في «المرفقات» قبل الإرسال، أو أرسل الآن وسيرى المعتمِدون النقص.`) : null;
    if (!(await confirmBox(h('div', null, warn, h('p', null, 'إرسال الطلب للاعتماد؟ بعد الإرسال لا يُعدَّل إلا إذا أُرجع إليك.')), warn ? 'إرسال رغم النقص' : 'إرسال'))) return;
    try { const x = await post(`/api/po/${oid}/submit`); resetInbox(); toast(x.status === 'approved' ? `اعتُمد الطلب ${x.number}` : `أُرسل الطلب ${x.number} للاعتماد`); reopen(); } catch (e) { toast(e.message, 'err'); }
  }
  function decideDialog(action) {
    const T = { approve: ['اعتماد الطلب', 'اعتماد', 'ملاحظة (اختيارية)'], return: ['إرجاع الطلب لمقدّمه للتعديل', 'إرجاع', 'ما المطلوب تعديله؟ (مطلوب)'], reject: ['رفض الطلب نهائياً', 'رفض', 'سبب الرفض (مطلوب)'] }[action];
    const ta = h('textarea', { rows: 3, placeholder: T[2], class: 'bd-note' });
    // المحاسب: هل يسمح بند الموازنة؟ يُطبع في خانة «بند الموازنة: يسمح ( ) لا يسمح ( )»
    const isAcc = order?.step === 'accountant';
    const allow = h('input', { type: 'checkbox', checked: action === 'approve' });
    const accBox = isAcc ? h('label', { class: 'po-allow' }, allow, ` بند الموازنة «${st.meta.budget || '—'}» يسمح بالصرف لهذا الطلب`) : null;
    const check = ['accountant', 'finance', 'ed'].includes(order?.step) ? budgetCheckBox((lvl) => { if (isAcc && action === 'approve' && lvl === 'over') allow.checked = false; }) : null;
    const d = dialog({ title: T[0], content: h('div', null, check, accBox, ta, h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'تراجع'),
      h('button', { type: 'button', class: action === 'approve' ? 'btn btn-primary' : 'btn btn-danger', onclick: async () => {
        try { const x = await post(`/api/po/${oid}/decide`, { action, note: ta.value, ...(isAcc ? { budgetOk: allow.checked } : {}) }); resetInbox(); d.close(); toast(x.status === 'approved' ? 'اعتُمد الطلب نهائياً' : action === 'approve' ? 'اعتُمد وانتقل للخطوة التالية' : action === 'return' ? 'أُرجع لمقدّمه' : 'رُفض الطلب'); reopen(); } catch (e) { toast(e.message, 'err'); }
      } }, T[1]))) });
    ta.focus();
  }
  // رصيد بند الصرف قبل القرار: المبلغ، والمصروف المعتمد، وقيد الاعتماد، وهذا الطلب، والمتبقي بعده — بإشارة ضوئية
  function budgetCheckBox(onLevel) {
    const box = h('div', { class: 'po-bcheck' }, h('span', { class: 'muted small' }, 'جارٍ حساب رصيد البند…'));
    (async () => {
      let x;
      try { x = await get(`/api/po/${oid}/budget-check`); } catch { box.remove(); return; }
      if (x.state !== 'ok') { clear(box).append(h('span', { class: 'muted small' }, `رصيد البند: ${x.message}`)); return; }
      const c = x.currency;
      const L = { ok: ['متاح', 'ok'], near: ['قارب على النفاد', 'near'], over: ['يتجاوز رصيد البند', 'over'], unknown: ['تعذّر الحساب', 'near'] }[x.level];
      const pct = x.amount > 0 ? Math.min(100, Math.max(0, ((x.approved + x.pending) / x.amount) * 100)) : 100;
      const pctThis = x.amount > 0 && x.thisPo != null ? Math.min(100 - pct, Math.max(0, (x.thisPo / x.amount) * 100)) : 0;
      clear(box).append(
        h('div', { class: 'po-bc-head' }, h('i', { class: `po-light ${L[1]}` }), h('b', null, `البند ${x.line.code} — ${x.line.name}`), h('span', { class: `po-bc-lvl ${L[1]}` }, L[0])),
        h('div', { class: 'po-bc-bar' }, h('i', { class: 'used', style: { width: `${pct}%` } }), h('i', { class: `this ${L[1]}`, style: { width: `${pctThis}%` } })),
        h('div', { class: 'po-bc-grid' },
          h('span', null, 'موازنة البند', h('b', null, `${money(x.amount)} ${c}`)),
          h('span', null, 'صُرف (معتمد)', h('b', null, money(x.approved))),
          h('span', null, 'قيد الاعتماد', h('b', null, money(x.pending))),
          h('span', null, 'هذا الطلب', h('b', null, x.thisPo == null ? '—' : money(x.thisPo))),
          h('span', null, 'المتبقي بعده', h('b', { class: L[1] }, x.after == null ? '—' : money(x.after)))),
        x.line.closed ? h('p', { class: 'po-qwarn' }, 'هذا البند مغلق في الموازنة.') : null,
        x.message ? h('p', { class: 'muted small' }, x.message) : null);
      onLevel?.(x.level);
    })();
    return box;
  }
  function approvalBox() {
    if (isNew || !order) return null;
    const o = order;
    const chain = o.chain || [];
    const DOT = { approved: 'done', rejected: 'bad', returned: 'bad', skipped: 'skip', pending: 'later' };
    const steps = h('ol', { class: 'po-chain' }, h('li', { class: 'done' }, h('i', null), h('b', null, 'مقدّم الطلب'), h('span', null, o.requester), o.submittedAt ? h('small', null, when(o.submittedAt)) : h('small', null, 'لم يُرسل بعد')),
      chain.map((x) => {
        const cls = o.status === 'submitted' && x.key === o.step ? 'now' : DOT[x.status] || 'later';
        return h('li', { class: cls }, h('i', null), h('b', null, x.label), h('span', null, x.name || '—'),
          x.key === 'accountant' && x.budgetOk != null ? h('span', { class: `po-allowtag ${x.budgetOk ? 'ok' : 'no'}` }, x.budgetOk ? 'البند يسمح' : 'البند لا يسمح') : null,
          h('small', null, x.status === 'skipped' ? `تُخطّيت: ${x.note}` : x.at ? `${{ approved: 'اعتمد', returned: 'أرجع', rejected: 'رفض' }[x.status] || ''} ${when(x.at)}` : cls === 'now' ? 'بانتظاره الآن' : ''),
          x.note && x.status !== 'skipped' ? h('q', null, x.note) : null);
      }));
    const acts = o.canAct ? h('div', { class: 'po-decide' }, h('b', null, 'قرارك:'),
      h('button', { type: 'button', class: 'pt-btn', onclick: () => decideDialog('approve') }, 'اعتماد'),
      h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => decideDialog('return') }, 'إرجاع للتعديل'),
      h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: () => decideDialog('reject') }, 'رفض')) : null;
    const returned = o.status === 'draft' && o.returnNote ? h('div', { class: 'notice bd-return' }, h('b', null, o.mine ? 'أُرجع إليك للتعديل: ' : 'أُرجع لمقدّمه للتعديل: '), o.returnNote, o.mine ? h('div', { class: 'small' }, 'عدّل الطلب ثم أرسله للاعتماد من جديد.') : null) : null;
    // الملاحظات والسجل
    const log = h('ul', { class: 'po-log' });
    const KIND = { submit: 'أرسل الطلب', approve: 'اعتمد', return: 'أرجع للتعديل', reject: 'رفض', note: 'ملاحظة', skip: 'تخطّي' };
    (async () => { try { const x = await get(`/api/po/${oid}/events`); clear(log).append(...x.events.slice().reverse().map((e) => h('li', { class: e.kind }, h('b', null, `${e.name} — ${KIND[e.kind] || e.kind}`), h('small', null, when(e.at)), e.note ? h('p', null, e.note) : null))); if (!x.events.length) log.append(h('li', { class: 'muted small' }, 'لا سجل بعد.')); } catch { /* */ } })();
    const noteIn = h('textarea', { rows: 2, placeholder: 'ملاحظة أو سؤال للأطراف (لا تغيّر حالة الطلب)', 'aria-label': 'ملاحظة' });
    const noteBox = o.status !== 'draft' || o.chain?.length ? h('div', { class: 'po-notein' }, noteIn, h('button', { type: 'button', class: 'pt-btn ghost', onclick: async () => {
      try { await post(`/api/po/${oid}/note`, { note: noteIn.value }); noteIn.value = ''; toast('أُضيفت الملاحظة'); reopen(); } catch (e) { toast(e.message, 'err'); }
    } }, 'إضافة ملاحظة')) : null;
    const need = st.meta.quotes || 0, have = st.links.length;
    const quotes = o.status !== 'draft' && need ? h('p', { class: need > have ? 'po-qwarn' : 'po-qok' },
      `عروض الأسعار: المرفق ${have} من ${quotesText(need)} المطلوبة حسب آلية الشراء «${METHODS_AR[st.meta.method] || ''}»${need > have ? ' — ناقصة' : ''}`) : null;
    const showCheck = o.status === 'submitted' && !o.mine && o.chain?.some((x) => ['accountant', 'finance', 'ed'].includes(x.key));
    return h('section', { class: 'pt-panel cat-know po-approval' },
      h('h2', null, 'مسار الاعتماد', o.number ? h('small', { class: 'num' }, o.number) : null, statusPill(o)),
      returned, steps, quotes, showCheck ? budgetCheckBox() : null, acts,
      chain.length ? h('details', { class: 'po-logbox' }, h('summary', null, 'الملاحظات والسجل'), noteBox, log) : null);
  }

  const actions = h('div', { class: 'po-bar' },
    stateEl,
    canEdit ? h('button', { type: 'button', class: 'pt-btn', onclick: () => { dirty = true; save(); } }, 'حفظ كمسودة') : null,
    isNew || order?.canSubmit ? h('button', { type: 'button', class: 'pt-btn gold po-send', onclick: () => (oid ? submitOrder() : toast('انتظر حفظ المسودة أولاً', 'err')) }, 'إرسال للاعتماد') : null,
    h('button', { type: 'button', class: 'pt-btn gold', onclick: () => output('po-print') }, 'طباعة / PDF'),
    h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => output('po-word') }, 'تصدير Word'),
    !isNew && order?.mine && order.status === 'draft' ? h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: async () => {
      if (!(await confirmBox('حذف هذه المسودة نهائياً؟', 'حذف', true))) return;
      try { await del(`/api/po/${oid}`); toast('حُذفت المسودة'); location.hash = '#/po'; } catch (e) { toast(e.message, 'err'); }
    } }, 'حذف المسودة') : null);

  draw();
  loadBudgetLines();
  layout.append(body, h('aside', { class: 'po-side-preview' }, h('div', { class: 'po-prev-head' }, h('span', null, 'معاينة النموذج المعتمد'), prevBtn), frameBox));
  document.querySelectorAll('.po-prev-float').forEach((x) => x.remove());
  document.body.append(floatBtn); // خارج حاويات الصفحة كي يبقى ثابتاً على حافة الشاشة
  window.addEventListener('hashchange', () => floatBtn.remove(), { once: true });
  clear(main).append(actions, approvalBox(), layout);
  setPrev(showPrev);

  if (isNew) {
    try {
      const r = await post('/api/po', payload());
      oid = r.id; version = 1;
      history.replaceState(null, '', `#/po/${oid}`);
      setState('مسودة جديدة محفوظة ✓', 'ok');
    } catch (e) { setState(e.message || 'تعذّر إنشاء المسودة', 'err'); }
  }
}

// ---------------------------------------------------------------- إعدادات طلب الشراء (المسؤول)
// المراكز والمسؤول المباشر من الهيكلية تلقائياً، والمشاريع وبنودها ومحاسبوها في «موازنات المشاريع»؛ هنا فقط من يعتمد عن
// الشؤون الإدارية والمالية والمديرة التنفيذية — كلهم يُختارون من موظفي الهيكلية لا تُكتب أسماؤهم.
export async function renderPoSettings(root, me, { onSignOut }) {
  let main = frame(root, me, { title: 'إعدادات طلب الشراء', onSignOut, links: links('settings', true, true) });
  let r;
  try { r = await get('/api/po/config'); } catch (e) { clear(main).append(h('div', { class: 'notice notice-err' }, e.message)); return; }
  if (!r.canManage) { location.replace('#/po'); return; }
  main = frame(root, me, { title: 'إعدادات طلب الشراء', onSignOut, links: links('settings', true, true) });
  const cfg = structuredClone(r.config);
  const people = r.people || [];
  const field = (label, el) => h('div', { class: 'po-f' }, h('label', null, label), el);
  const personSelect = (value, onChange) => {
    const s = h('select', null, h('option', { value: '' }, '— اختر من الموظفين —'), people.map((p) => h('option', { value: p.id, selected: Number(value) === p.id }, p.title ? `${p.name} — ${p.title}` : p.name)));
    s.addEventListener('change', () => onChange(s.value ? Number(s.value) : null));
    return s;
  };
  const box = h('div', { class: 'po-form' });
  // أنواع الصرف المشتركة لكل الموازنات: يضيفها المحاسب من لوحة البند، وتُرتَّب وتُحذف هنا
  const kindsBox = h('section', { class: 'pt-panel cat-fin' }, h('h2', null, 'أنواع الصرف'), h('p', { class: 'muted' }, 'جارٍ التحميل…'));
  (async () => {
    let kinds = [];
    try { kinds = (await get('/api/budgets/kinds')).kinds; } catch (e) { kindsBox.lastChild.replaceWith(h('p', { class: 'notice notice-err' }, e.message)); return; }
    const list = h('div', { class: 'po-kinds' });
    const paint = () => clear(list).append(...kinds.map((k, i) => h('span', { class: 'po-kind' }, k,
      h('button', { type: 'button', 'aria-label': `حذف ${k}`, onclick: () => { kinds.splice(i, 1); paint(); } }, '×'))));
    const t = h('input', { placeholder: 'نوع صرف جديد', maxlength: 60, 'aria-label': 'نوع صرف جديد' });
    const addK = () => { const v = t.value.replace(/\s+/g, ' ').trim(); if (v && !kinds.includes(v)) { kinds.push(v); paint(); } t.value = ''; t.focus(); };
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addK(); } });
    paint();
    kindsBox.lastChild.replaceWith(h('div', null,
      h('p', { class: 'muted small' }, 'قائمة واحدة لكل الموازنات وقالب Excel. المحاسب يستطيع إضافة نوع جديد من لوحة البند مباشرة فيظهر هنا. حذف نوع لا يغيّر البنود التي استخدمته.'),
      list, h('div', { class: 'po-linkadd po-kindadd' }, t, h('button', { type: 'button', class: 'pt-btn ghost', onclick: addK }, 'إضافة'),
        h('button', { type: 'button', class: 'pt-btn', onclick: async () => { try { const x = await put('/api/budgets/kinds', { kinds }); kinds = x.kinds; paint(); toast('حُفظت أنواع الصرف'); } catch (e) { toast(e.message, 'err'); } } }, 'حفظ الأنواع'))));
  })();
  // نافذة المخوَّلين بالاعتماد: لكل خطوة المصدر التلقائي، أو شخص بديل، أو بلا اعتماد
  cfg.chain = cfg.chain || {};
  const CH = [
    ['manager', 'المسؤول المباشر', 'تلقائي: المسؤول المباشر لمقدّم الطلب من الهيكلية (أو من ينوب عنه)'],
    ['accountant', 'محاسب المشروع', 'تلقائي: محاسب مشروع الطلب من «موازنات المشاريع»'],
    ['finance', 'الشؤون الإدارية والمالية', 'تلقائي: مدير/ة الشؤون الإدارية والمالية المحدد أعلاه'],
    ['ed', 'المديرة التنفيذية', 'تلقائي: المديرة التنفيذية المحددة أعلاه'],
  ];
  function chainSection() {
    return h('section', { class: 'pt-panel cat-fin' }, h('h2', null, 'سلسلة الاعتماد'),
      h('p', { class: 'muted small' }, 'مقدّم الطلب ← المسؤول المباشر ← محاسب المشروع ← الشؤون الإدارية والمالية ← المديرة التنفيذية. لكل خطوة اختر: المعتمِد التلقائي، أو شخصاً بديلاً يوقّع عنها، أو «بلا اعتماد» لتُتخطّى. تُتخطّى تلقائياً أيضاً الخطوة التي معتمِدها هو مقدّم الطلب أو معتمِد الخطوة السابقة نفسه. التغيير يسري على الطلبات التي تُرسل بعده.'),
      h('div', { class: 'po-chainset' }, CH.map(([k, label, hint], i) => {
        const c = (cfg.chain[k] ||= { mode: 'auto', id: null });
        const mode = h('select', { 'aria-label': `طريقة اعتماد ${label}` }, [['auto', 'تلقائي'], ['person', 'شخص محدد'], ['skip', 'بلا اعتماد']].map(([v, t]) => h('option', { value: v, selected: c.mode === v }, t)));
        const person = personSelect(c.id, (v) => { c.id = v; });
        person.hidden = c.mode !== 'person';
        const note = h('small', { class: 'muted' }, c.mode === 'auto' ? hint : c.mode === 'skip' ? 'هذه الخطوة تُتخطّى في كل الطلبات' : 'هذا الشخص يعتمد الخطوة بدل المعتمِد التلقائي');
        mode.addEventListener('change', () => { c.mode = mode.value; if (c.mode !== 'person') c.id = null; draw(); });
        return h('div', { class: `po-chainrow ${c.mode}` }, h('span', { class: 'po-chainno' }, String(i + 1)), h('div', null, h('b', null, label), note), mode, person);
      })));
  }
  function draw() {
    clear(box).append(
      h('section', { class: 'pt-panel cat-hr' }, h('h2', null, 'الاعتمادات من الهيكلية'),
        h('p', { class: 'muted small' }, 'المسؤول المباشر لكل موظف يُؤخذ من الهيكلية الإدارية تلقائياً. حدّد هنا من يعتمد عن الشؤون الإدارية والمالية ومن هي المديرة التنفيذية: اسماهما ومسمياتهما تُطبع في الطلبات من بطاقتيهما.'),
        h('div', { class: 'po-grid' },
          field('مدير/ة الشؤون الإدارية والمالية', personSelect(cfg.signers.financeId, (v) => { cfg.signers.financeId = v; })),
          field('المديرة التنفيذية', personSelect(cfg.signers.edId, (v) => { cfg.signers.edId = v; })))),
      chainSection(),
      h('section', { class: 'pt-panel cat-proj' }, h('h2', null, 'حدود الشراء العامة'),
        h('p', { class: 'muted small' }, 'تحدد آلية الشراء حسب إجمالي الطلب: أمر مباشر، أو ممارسة بعدد من عروض الأسعار، أو مناقصة. تسري على كل المشاريع، إلا مشروعاً حدّد له محاسبه حدوداً خاصة في موازنته حسب شروط ممولّه. تظهر الآلية في الطلب وتُعلَّم في النموذج المطبوع تلقائياً.'),
        procEditor((cfg.procurement ||= { currency: 'ILS', tiers: [] }), () => {})),
      h('section', { class: 'pt-panel cat-proj' }, h('h2', null, 'المشاريع وبنود الصرف ومحاسبوها'),
        h('p', null, 'انتقلت إلى «موازنات المشاريع»: الموارد البشرية أو المسؤول يُسند محاسب كل مشروع من دائرة الشؤون المالية والإدارية، والمحاسب يبني الموازنة وبنودها (أو يستوردها من قالب Excel)، ومدير/ة الشؤون الإدارية والمالية يعتمدها؛ وبعدها فقط تظهر بنودها في طلبات الشراء.'),
        cfg.projects.length ? h('p', { class: 'muted small' }, `القوائم القديمة لـ${cfg.projects.length} مشروعاً محفوظة كما هي وتُستخدم احتياطاً فقط لمشروع لم تُعتمد موازنته بعد.`) : null,
        h('a', { class: 'pt-btn', href: '#/po/budgets' }, 'فتح موازنات المشاريع')),
      kindsBox);
  }
  draw();
  clear(main).append(
    h('div', { class: 'po-bar' }, h('span', { class: 'muted' }, 'يرى كل موظف مشاريعه فقط (حسب توزيع المشاريع) وبنودها.'),

      h('button', { type: 'button', class: 'pt-btn gold', onclick: async () => {
        try { const x = await put('/api/po/config', { config: cfg }); Object.assign(cfg, x.config); toast('حُفظت الإعدادات'); draw(); } catch (e) { toast(e.message, 'err'); }
      } }, 'حفظ الإعدادات')),
    box);
}
