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
      window.__nawaApply(m.data || {});
      if (m.lang === 'en') setTimeout(function () { toLang('en'); setTimeout(lock, 400); }, 60);
      document.dispatchEvent(new Event('change'));
      lock();
      parentWin.postMessage({ type: 'po-rendered' }, location.origin);
    }, 80);
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || e.source !== parentWin) return;
    var m = e.data || {};
    if (m.type === 'po-data') apply(m);
    else if (m.type === 'po-print') window.print();
    else if (m.type === 'po-word') document.getElementById('wordBtn').click();
  });
  setTimeout(function () { parentWin.postMessage({ type: 'po-ready' }, location.origin); }, 300);
})();
