/* معاينة طلب الشراء وطباعته (بوابة النوى الرقمية).
   النموذج المعتمد 2026 يبقى كما هو؛ الحقول تُملأ من شاشة الطلب في النظام عبر postMessage من نفس الموقع فقط،
   والطباعة وتصدير Word يُطلبان من الشاشة نفسها. لا تعديل يدوي هنا: كل التعديل في حقول النظام. */
(function poPrint() {
  'use strict';
  var parentWin = window.parent;
  // الإطار يُصغَّر من الشاشة الأم (transform على عنصر iframe) فتبقى قياسات الورقة كما هي بلا تداخل في خانات التوقيع
  function lock() {
    document.querySelectorAll('#sheet textarea, #sheet input').forEach(function (el) { el.readOnly = true; el.tabIndex = -1; });
    var dd = document.getElementById('nawaDd'); if (dd) dd.style.display = 'none';
  }
  function toLang(l) { // اللغة عبر زر النموذج نفسه كي تعمل الترجمة والمسميات كما في الملف المعتمد
    if (LANG === l) return; // eslint-disable-line no-undef
    var b = document.querySelector('#langSeg button[data-lang="' + l + '"]'); if (b) b.click();
  }
  function apply(m) {
    var s = (m.config && m.config.signers) || {};
    NAME_FIN.ar = s.financeName || ''; NAME_FIN.en = s.financeNameEn || ''; // eslint-disable-line no-undef
    if (s.financeTitle) TITLE_FIN.ar = s.financeTitle; if (s.financeTitleEn) TITLE_FIN.en = s.financeTitleEn; // eslint-disable-line no-undef
    toLang('ar');
    setTimeout(function () {
      unmergeAll();
      window.__nawaApply(m.data || {});
      applyFmt(m.data || {});
      if (m.lang === 'en') setTimeout(function () { toLang('en'); setTimeout(lock, 400); }, 60);
      document.dispatchEvent(new Event('change'));
      lock();
      parentWin.postMessage({ type: 'po-rendered' }, location.origin);
      setTimeout(function () { applyFmt(m.data || {}); reportPages(); }, m.lang === 'en' ? 700 : 250);
    }, 80);
  }
  // دمج الملاحظات يُعاد بناؤه من بيانات الطلب في كل مرة، فيُفكّ القديم أولاً
  function unmergeAll() {
    document.querySelectorAll('#itemsBody td').forEach(function (td) {
      if ((td.rowSpan || 1) > 1 && window.__nawaSplitRow) window.__nawaSplitRow(td.closest('tr'));
    });
  }
  // تنسيق نص الجدول المحفوظ مع الطلب: متغيرات أداة «تنسيق النص» في النموذج، ثم اتجاه ومحاذاة كل خانة
  var COLF = { a: 'item', u: 'unit', n: 'notes' };
  var RTL_CH = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/, LTR_CH = /[A-Za-z\u00C0-\u024F]/;
  function textDir(t, fb) {
    var s = String(t || '');
    for (var i = 0; i < s.length; i++) { if (RTL_CH.test(s[i])) return 'rtl'; if (LTR_CH.test(s[i])) return 'ltr'; }
    return fb;
  }
  function applyFmt(d) {
    var f = d.fmt || {};
    var root = document.documentElement.style;
    if (f.lh) root.setProperty('--nt-lh', String(f.lh));
    if (f.fs) root.setProperty('--nt-fs', String(f.fs / 100));
    if (f.pad != null) root.setProperty('--nt-pad', f.pad + 'mm');
    if (f.nw) root.setProperty('--nt-nw', f.nw + 'mm');
    document.body.setAttribute('data-nt-split', String(f.split === 0 ? 0 : 1));
    if (!document.getElementById('poFmtCss')) {
      var st = document.createElement('style'); st.id = 'poFmtCss';
      st.textContent = 'table.items td .pm{text-align:inherit !important}table.items td[data-pal] textarea.ag{text-align:inherit}';
      document.head.appendChild(st);
    }
    var sheetDir = (document.getElementById('sheet') || document.body).dir || 'rtl';
    var rows = document.querySelectorAll('#itemsBody > tr');
    (d.items || []).forEach(function (it, ix) {
      var tr = rows[ix]; if (!tr) return;
      Object.keys(COLF).forEach(function (k) {
        var el = tr.querySelector('[data-f="' + COLF[k] + '"]'); if (!el) return;
        var td = el.closest('td');
        var c = Object.assign({ al: 'start', dir: 'auto' }, f[k] || {}, (it.f && it.f[k]) || {});
        var dir = c.dir === 'auto' ? textDir(el.value, sheetDir) : c.dir;
        td.dir = dir; el.dir = dir;
        td.setAttribute('data-pal', c.al);
        td.style.textAlign = c.al; el.style.textAlign = c.al;
      });
    });
    markMethod((d.meta || {}).method);
    markAllow((d.meta || {}).budgetAllow);
    try { if (typeof growAll === 'function') growAll(); } catch (e) { /* النموذج */ } // eslint-disable-line no-undef
  }
  // قرار المحاسب في خانة «بند الموازنة: يسمح (  ) لا يسمح (  )»
  function markAllow(v) {
    var el = document.querySelector('.opt[data-i="s_allow"]'); if (!el) return;
    var base = el.textContent.replace(/\(\s*✓\s*\)/g, '(  )');
    var i = 0;
    el.textContent = base.replace(/\(\s*\)/g, function (m) { i++; return (v === 'yes' && i === 1) || (v === 'no' && i === 2) ? '( ✓ )' : m; });
  }
  // آلية الشراء المحددة من حدود الشراء: علامة ✓ داخل قوسَي الخيار في خانة «آلية الشراء» بالنموذج
  var METHOD_OPT = { direct: 's_m1', tender: 's_m2', rfq: 's_m3' };
  function markMethod(method) {
    Object.keys(METHOD_OPT).forEach(function (k) {
      var el = document.querySelector('.opt[data-i="' + METHOD_OPT[k] + '"]'); if (!el) return;
      var base = el.textContent.replace(/\(\s*✓\s*\)/, '(  )');
      el.textContent = k === method ? base.replace(/\(\s*\)/, '( ✓ )') : base;
    });
  }
  function reportPages() {
    var sh = document.getElementById('sheet'); if (!sh) return;
    var mm = sh.scrollHeight / 3.7795;
    parentWin.postMessage({ type: 'po-pages', pages: Math.max(1, Math.ceil((mm - 6) / 270)) }, location.origin);
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || e.source !== parentWin) return;
    var m = e.data || {};
    var done = function () { parentWin.postMessage({ type: 'po-done' }, location.origin); };
    if (m.type === 'po-data') apply(m);
    else if (m.type === 'po-print') { window.print(); done(); }
    // تصدير Word يُبنى من الورقة المعروضة، فلا تُعاد المعاينة إلى حالة المحرّر إلا بعد انتهائه
    else if (m.type === 'po-word') Promise.resolve(window.__nawaExportDocx ? window.__nawaExportDocx() : document.getElementById('wordBtn').click()).then(done, done);
  });
  setTimeout(function () { parentWin.postMessage({ type: 'po-ready' }, location.origin); }, 300);
})();
