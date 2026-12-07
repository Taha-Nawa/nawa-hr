// «طلب شراء / خدمة» داخل بوابة النوى الرقمية: حقول منظمة بدل الورقة، والنموذج المعتمد يُولَّد منها تلقائياً (معاينة حيّة وطباعة وWord).
// كل طلب يُحفظ ببياناته (المشروع، البند، الأصناف، المبالغ) فتُبنى عليه لاحقاً لوحة المالية وحدود البنود.
// المرفقات روابط فقط (Drive/OneDrive...) ولا تُرفع ملفات إلى الخادم.
import { h, clear, toast, confirmBox, icon } from './dom.js';
import { get, post, put, del, api } from './api.js';
import { frame } from './portal.js';

const STATUS = { draft: 'مسودة', submitted: 'مقدَّم', approved: 'معتمد', rejected: 'مرفوض' };
const CUR = [['ILS', 'شيكل ₪'], ['USD', 'دولار $'], ['JOD', 'دينار أردني'], ['EUR', 'يورو €']];
const CUR_SYM = { ILS: '₪', USD: '$', JOD: 'د.أ', EUR: '€' };
const SIG_LEN = 14;
const S = { reqTitle: 0, reqName: 1, mgrTitle: 3, mgrName: 4, accountant: 6, attach: 7, finTitle: 8, finName: 9 };
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const when = (t) => { if (!t) return '—'; const d = new Date(`${t.replace(' ', 'T')}Z`); return Number.isNaN(+d) ? t : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

function links(active, canManage) {
  return [
    { href: '#/po', label: 'طلباتي وطلبات فريقي', on: active === 'list' },
    { href: '#/po/new', label: 'طلب شراء جديد', on: active === 'new' },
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
  main = frame(root, me, { title: 'طلبات الشراء', onSignOut, links: links('list', c.canManage) });
  const table = (rows, mine) => (rows.length ? h('div', { class: 'po-wrap' }, h('table', { class: 'po-table' },
    h('thead', null, h('tr', null, ['العنوان', 'المشروع', 'التنفيذ المخطط', 'الإجمالي', 'الحالة', mine ? null : 'مقدّم الطلب', 'آخر تعديل'].filter((x) => x !== null).map((t) => h('th', null, t)))),
    h('tbody', null, rows.map((o) => h('tr', null,
      h('td', null, h('a', { href: `#/po/${o.id}` }, o.title || `طلب #${o.id}`)),
      h('td', null, o.project || '—'),
      h('td', { class: 'num' }, o.plannedDate || '—'),
      h('td', { class: 'num' }, `${money(o.total)} ${CUR_SYM[o.currency] || ''}`),
      h('td', null, h('span', { class: `po-st ${o.status}` }, STATUS[o.status] || o.status)),
      mine ? null : h('td', null, o.requester),
      h('td', { class: 'num' }, when(o.updatedAt)))))))
    : h('p', { class: 'empty' }, mine ? 'لا توجد طلبات بعد. ابدأ بـ«طلب شراء جديد».' : 'لا توجد طلبات لفريقك.'));
  const mine = r.orders.filter((o) => o.mine), team = r.orders.filter((o) => !o.mine);
  const star = () => h('img', { src: '/img/star.svg', alt: '', class: 'pt-star' });
  clear(main).append(
    h('div', { class: 'po-actions' }, h('a', { class: 'pt-btn', href: '#/po/new' }, icon('plus'), 'طلب شراء جديد')),
    h('section', { class: 'pt-panel cat-fin' }, h('h2', null, star(), 'طلباتي', h('small', null, mine.length)), table(mine, true)),
    team.length ? h('section', { class: 'pt-panel cat-hr' }, h('h2', null, star(), 'طلبات فريقي', h('small', null, team.length)), table(team, false)) : null);
}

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
  const myProjects = mine.length ? mine : cfg.projects;
  main = frame(root, me, { title: 'طلب شراء / خدمة', onSignOut, links: links(isNew ? 'new' : '', cfgR.canManage) });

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
    const hits = mine;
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
  let previewReady = false, previewT = null;
  // صفوف الورقة بقدر الأصناف المدخلة (لا 12 صفاً ثابتاً)؛ للطباعة والتصدير تُحذف الصفوف الفارغة أيضاً
  const filled = (it) => it && (it.a || it.u || it.q || it.p || it.n);
  const asTemplate = (forOutput = false) => {
    const items = st.items.filter((it) => !forOutput || filled(it)).map((it) => ({ ...it, s: 1 }));
    if (!items.length) items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 });
    const sig = [...st.sig];
    sig[S.attach] = st.links.map((l) => l.name || l.url).join('، ');
    return { ...st, items, sig };
  };
  const pushPreview = () => {
    clearTimeout(previewT);
    previewT = setTimeout(() => { if (previewReady) frameEl.contentWindow.postMessage({ type: 'po-data', data: asTemplate(), lang: st.lang, config: cfg }, location.origin); }, 350);
  };
  // الطباعة/التصدير: تُرسل الورقة بلا الصفوف الفارغة، ويُطلب الإخراج بعد رسمها، ثم تعود المعاينة كما في المحرّر
  function output(type) {
    if (!previewReady) return;
    clearTimeout(previewT);
    const once = (e) => {
      if (e.origin !== location.origin || e.source !== frameEl.contentWindow || e.data?.type !== 'po-rendered') return;
      window.removeEventListener('message', once);
      setTimeout(() => {
        frameEl.contentWindow.postMessage({ type }, location.origin);
        setTimeout(pushPreview, 1500);
      }, st.lang === 'en' ? 900 : 300);
    };
    window.addEventListener('message', once);
    frameEl.contentWindow.postMessage({ type: 'po-data', data: asTemplate(true), lang: st.lang, config: cfg }, location.origin);
  }
  const onMsg = (e) => {
    if (e.origin !== location.origin || e.source !== frameEl.contentWindow) return;
    if (e.data?.type === 'po-ready') { previewReady = true; pushPreview(); }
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
  const projectOf = () => cfg.projects.find((p) => p.name.trim() === st.meta.project.trim());

  const body = h('div', { class: 'po-form' });
  const totalEl = h('b', { class: 'num' });
  function updTotal() { totalEl.textContent = `${money(st.items.reduce((s, it) => s + num(it.q) * num(it.p), 0))} ${CUR_SYM[st.meta.currency] || ''}`; }

  function itemsTable() {
    const tb = h('tbody');
    const row = (it, i) => {
      const cell = (k, opts = {}) => {
        const el = h('input', { value: it[k] || '', inputmode: opts.num ? 'decimal' : null, dir: opts.num ? 'ltr' : null, readonly: !canEdit, 'aria-label': opts.label, placeholder: opts.ph || '' });
        el.addEventListener('input', () => { it[k] = el.value; if (opts.num) { lineT.textContent = money(num(it.q) * num(it.p)); updTotal(); } changed(); });
        return h('td', { class: opts.num ? 'n' : null }, el);
      };
      const lineT = h('td', { class: 'num t' }, money(num(it.q) * num(it.p)));
      return h('tr', null, h('td', { class: 'num i' }, i + 1),
        cell('a', { label: 'الصنف / الخدمة', ph: 'الصنف أو الخدمة' }), cell('u', { label: 'الوحدة', ph: 'قطعة' }),
        cell('q', { num: true, label: 'الكمية' }), cell('p', { num: true, label: 'سعر الوحدة' }), lineT, cell('n', { label: 'ملاحظات' }),
        h('td', null, canEdit ? h('button', { type: 'button', class: 'po-x', 'aria-label': `حذف الصنف ${i + 1}`, onclick: () => { st.items.splice(i, 1); if (!st.items.length) st.items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 }); draw(); changed(); } }, '×') : null));
    };
    st.items.forEach((it, i) => tb.append(row(it, i)));
    updTotal();
    return h('div', { class: 'po-wrap' }, h('table', { class: 'po-items' },
      h('thead', null, h('tr', null, ['#', 'الصنف / الخدمة', 'الوحدة', 'الكمية', 'سعر الوحدة', 'الإجمالي', 'ملاحظات', ''].map((t) => h('th', null, t)))), tb,
      h('tfoot', null, h('tr', null, h('td', { colspan: 5 }, canEdit ? h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { st.items.push({ a: '', u: '', q: '', p: '', n: '', s: 1 }); draw(); changed(); body.querySelector('.po-items tbody tr:last-child input')?.focus(); } }, icon('plus'), 'إضافة صنف') : null),
        h('td', { colspan: 3, class: 'po-total' }, 'المجموع: ', totalEl)))));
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
            const p = projectOf();
            if (p) {
              if (!st.meta.donor || isAuto('meta:donor')) { st.meta.donor = p.donor; if (!st.auto.includes('meta:donor')) st.auto.push('meta:donor'); }
              if (p.accountant?.name && (!st.sig[S.accountant] || isAuto(`sig:${S.accountant}`))) { st.sig[S.accountant] = p.accountant.name; if (!st.auto.includes(`sig:${S.accountant}`)) st.auto.push(`sig:${S.accountant}`); }
              draw();
            }
          } }),
          input('اسم الممول', 'meta:donor', () => st.meta.donor, (v) => { st.meta.donor = v; }, { list: 'poDonors' }),
          input('بند الصرف', 'meta:budget', () => st.meta.budget, (v) => { st.meta.budget = v; }, { list: 'poBudgets', wide: true }),
          input('المركز', 'meta:center', () => st.meta.center, (v) => { st.meta.center = v; }, { list: 'poCenters' })),
        datalist('poProjects', myProjects.map((p) => p.name)),
        datalist('poDonors', [...new Set(myProjects.map((p) => p.donor).filter(Boolean))]),
        datalist('poBudgets', prj ? prj.budgets : [...new Set(myProjects.flatMap((p) => p.budgets))]),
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

  const actions = h('div', { class: 'po-bar' },
    stateEl,
    canEdit ? h('button', { type: 'button', class: 'pt-btn', onclick: () => { dirty = true; save(); } }, 'حفظ كمسودة') : null,
    h('button', { type: 'button', class: 'pt-btn gold', onclick: () => output('po-print') }, 'طباعة / PDF'),
    h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => output('po-word') }, 'تصدير Word'),
    !isNew && order?.mine && order.status === 'draft' ? h('button', { type: 'button', class: 'pt-btn ghost danger', onclick: async () => {
      if (!(await confirmBox('حذف هذه المسودة نهائياً؟', 'حذف', true))) return;
      try { await del(`/api/po/${oid}`); toast('حُذفت المسودة'); location.hash = '#/po'; } catch (e) { toast(e.message, 'err'); }
    } }, 'حذف المسودة') : null);

  draw();
  clear(main).append(actions, h('div', { class: 'po-layout' }, body, h('aside', { class: 'po-side-preview' }, h('div', { class: 'po-prev-head' }, 'معاينة النموذج المعتمد'), frameBox)));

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
// المراكز والمسؤول المباشر من الهيكلية تلقائياً؛ هنا فقط: مشاريع الموازنة وبنودها، ومحاسب كل مشروع، ومن يعتمد عن
// الشؤون الإدارية والمالية والمديرة التنفيذية — كلهم يُختارون من موظفي الهيكلية لا تُكتب أسماؤهم.
export async function renderPoSettings(root, me, { onSignOut }) {
  let main = frame(root, me, { title: 'إعدادات طلب الشراء', onSignOut, links: links('settings', true) });
  let r;
  try { r = await get('/api/po/config'); } catch (e) { clear(main).append(h('div', { class: 'notice notice-err' }, e.message)); return; }
  if (!r.canManage) { location.replace('#/po'); return; }
  main = frame(root, me, { title: 'إعدادات طلب الشراء', onSignOut, links: links('settings', true) });
  const cfg = structuredClone(r.config);
  const people = r.people || [];
  const field = (label, el) => h('div', { class: 'po-f' }, h('label', null, label), el);
  const personSelect = (value, onChange) => {
    const s = h('select', null, h('option', { value: '' }, '— اختر من الموظفين —'), people.map((p) => h('option', { value: p.id, selected: Number(value) === p.id }, p.title ? `${p.name} — ${p.title}` : p.name)));
    s.addEventListener('change', () => onChange(s.value ? Number(s.value) : null));
    return s;
  };
  const box = h('div', { class: 'po-form' });
  function draw() {
    clear(box).append(
      h('section', { class: 'pt-panel cat-hr' }, h('h2', null, 'الاعتمادات من الهيكلية'),
        h('p', { class: 'muted small' }, 'المسؤول المباشر لكل موظف يُؤخذ من الهيكلية الإدارية تلقائياً. حدّد هنا من يعتمد عن الشؤون الإدارية والمالية ومن هي المديرة التنفيذية: اسماهما ومسمياتهما تُطبع في الطلبات من بطاقتيهما.'),
        h('div', { class: 'po-grid' },
          field('مدير/ة الشؤون الإدارية والمالية', personSelect(cfg.signers.financeId, (v) => { cfg.signers.financeId = v; })),
          field('المديرة التنفيذية', personSelect(cfg.signers.edId, (v) => { cfg.signers.edId = v; })))),
      ...cfg.projects.map((p, i) => {
        const b = h('textarea', { rows: 6, oninput: (e) => { p.budgets = e.target.value.split('\n'); } });
        b.value = p.budgets.join('\n');
        return h('section', { class: 'pt-panel cat-proj' },
          h('h2', null, p.name || 'مشروع جديد', h('button', { type: 'button', class: 'po-x', 'aria-label': 'حذف المشروع', onclick: async () => { if (await confirmBox(`حذف «${p.name}»؟`, 'حذف', true)) { cfg.projects.splice(i, 1); draw(); } } }, '×')),
          h('div', { class: 'po-grid' },
            h('div', { class: 'wide' }, field('اسم المشروع', h('input', { value: p.name, oninput: (e) => { p.name = e.target.value; } }))),
            field('الممول (كما في توزيع المشاريع للموظفين)', h('input', { value: p.donor, oninput: (e) => { p.donor = e.target.value; } })),
            field('محاسب المشروع', personSelect(p.accountantId, (v) => { p.accountantId = v; })),
            h('div', { class: 'wide' }, field('بنود الصرف (بند في كل سطر)', b))));
      }),
      h('button', { type: 'button', class: 'pt-btn ghost', onclick: () => { cfg.projects.push({ name: '', donor: '', budgets: [], accountantId: null, accountant: {} }); draw(); } }, icon('plus'), 'إضافة مشروع'));
  }
  draw();
  clear(main).append(
    h('div', { class: 'po-bar' }, h('span', { class: 'muted' }, 'يرى كل موظف مشاريعه فقط (حسب توزيع المشاريع) وبنودها.'),
      h('a', { class: 'pt-btn ghost', href: '/po/budget-template.xlsx', download: 'قالب موازنة مشروع - بوابة النوى.xlsx' }, 'تنزيل قالب الموازنة (Excel)'),
      h('button', { type: 'button', class: 'pt-btn gold', onclick: async () => {
        try { const x = await put('/api/po/config', { config: cfg }); Object.assign(cfg, x.config); toast('حُفظت الإعدادات'); draw(); } catch (e) { toast(e.message, 'err'); }
      } }, 'حفظ الإعدادات')),
    box);
}
