/* جسر طلب الشراء بالخادم (بوابة النوى الرقمية — المرحلة أ).
   النموذج المعتمد يبقى كما هو؛ هذا الملف يضيف: فتح/إنشاء المسودة على الخادم، التعبئة التلقائية من نظام الشؤون الإدارية
   (كل حقل تلقائي يبقى قابلاً للتعديل ويُعلَّم «تلقائي» حتى يعدّله المستخدم)، الحفظ التلقائي، والتحديث من الطرف الآخر كل 5 ثوانٍ. */
(function poBridge() {
  'use strict';
  var params = new URLSearchParams(location.search);
  var id = params.get('id');
  var version = 0, dirty = false, saving = false, applying = true, timer = null, canEdit = true, cfg = null, canManage = false;

  function api(method, path, body) {
    return fetch(path, { method: method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        if (r.status === 401) { location.href = '/'; throw new Error('سجّل الدخول أولاً'); }
        return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
      });
  }
  function toast(msg) {
    var t = document.getElementById('poToast');
    if (!t) { t = document.createElement('div'); t.id = 'poToast'; t.className = 'no-print'; document.body.appendChild(t); }
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(t.__h); t.__h = setTimeout(function () { t.style.display = 'none'; }, 4000);
  }

  // ---- شريط الطلب: الرجوع، العنوان، تاريخ التنفيذ المخطط، حالة الحفظ
  var bar = document.createElement('div'); bar.className = 'po-bar no-print';
  bar.innerHTML = '<a class="po-back" href="/po/">→ طلباتي</a>'
    + '<label>عنوان الطلب <input id="poTitle" type="text" maxlength="160" placeholder="مثال: قرطاسية الأنشطة — يناير"></label>'
    + '<label>تاريخ التنفيذ المخطط <input id="poPlanned" type="date"></label>'
    + '<span id="poState" class="po-state">جارٍ التحميل…</span>'
    + '<button type="button" id="poSave" class="po-save">حفظ كمسودة</button>'
    + '<a class="po-home" href="/#/portal">البوابة</a>';
  var tb = document.querySelector('.toolbar');
  // رأس واحد ثابت أعلى الصفحة: شريط الطلب (أحمر) ثم أدوات النموذج (أبيض)
  var head = document.createElement('header'); head.className = 'po-head no-print';
  tb.parentNode.insertBefore(head, tb); head.appendChild(bar); head.appendChild(tb);
  var titleIn = document.getElementById('poTitle'), plannedIn = document.getElementById('poPlanned'), stateEl = document.getElementById('poState');
  function state(t, cls) { stateEl.textContent = t; stateEl.className = 'po-state' + (cls ? ' ' + cls : ''); }
  document.getElementById('poSave').addEventListener('click', function () { dirty = true; save(); });
  // زر الحفظ إلى ملف من النسخة القديمة لم يعد لازماً: الحفظ صار على الخادم
  var oldSave = document.getElementById('nawaSaveBtn'); if (oldSave) oldSave.remove();

  // ---- الحقول
  function metaField(k) { var r = null; document.querySelectorAll('.meta .mlbl').forEach(function (l) { if (l.dataset.i === k) r = l.closest('.fld').querySelector('.mval'); }); return r; }
  function sig(i) { return document.querySelectorAll('table.sig textarea.sigin')[i]; }
  function addr() { return document.querySelector('.addr textarea'); }
  var SIG = { reqTitle: 0, reqName: 1, mgrTitle: 3, mgrName: 4, accountant: 6, finTitle: 8, finName: 9 };
  function keyed() { // الحقول التي قد تُملأ تلقائياً، بمفاتيح ثابتة لحفظ علامة «تلقائي»
    var m = { addr: addr() };
    ['project', 'donor', 'budget', 'center'].forEach(function (k) { m['meta:' + k] = metaField(k); });
    Object.keys(SIG).forEach(function (k) { m['sig:' + SIG[k]] = sig(SIG[k]); });
    return m;
  }
  function setAuto(el, v) {
    if (!el || v == null || v === '') return;
    el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.classList.add('po-auto'); el.title = 'تعبئة تلقائية — يمكنك تعديلها';
  }

  // ---- تعديل المستخدم: يزيل علامة «تلقائي» ويجدول الحفظ
  function touched(e) {
    if (applying || !canEdit) return;
    var t = e.target;
    if (e.type === 'input' && t && t.classList && t.classList.contains('po-auto')) { t.classList.remove('po-auto'); t.removeAttribute('title'); }
    if (e.type === 'click' && !(t.closest && t.closest('.toolbar button, .rowdel, .add-row, .nmc button, #langSeg'))) return;
    if (t && t.closest && t.closest('.po-bar')) { if (e.type === 'click') return; }
    dirty = true; state('تعديلات غير محفوظة', 'wait');
    clearTimeout(timer); timer = setTimeout(save, 1500);
  }
  ['input', 'change'].forEach(function (ev) { document.addEventListener(ev, touched, true); });
  document.addEventListener('click', function (e) { setTimeout(function () { touched(e); }, 0); }, true);

  // اختيار مشروع: محاسبه يُملأ تلقائياً ما لم يكتب المستخدم اسماً بنفسه
  document.addEventListener('input', function (e) {
    var pf = metaField('project');
    if (!cfg || e.target !== pf) return;
    setTimeout(function () {
      var p = cfg.projects.filter(function (x) { return x.name.trim() === pf.value.trim(); })[0];
      var a = sig(SIG.accountant);
      if (p && p.accountant && p.accountant.name && a && (!a.value.trim() || a.classList.contains('po-auto'))) {
        var was = applying; applying = true; setAuto(a, p.accountant.name); var dd = document.getElementById('nawaDd'); if (dd) dd.style.display = 'none'; applying = was;
      }
    }, 200);
  }, true);

  function payload() {
    var d = window.__nawaCollect();
    d.lang = LANG; // eslint-disable-line no-undef
    var k = keyed(); d.auto = Object.keys(k).filter(function (x) { return k[x] && k[x].classList.contains('po-auto'); });
    return { data: d, title: titleIn.value.trim(), plannedDate: plannedIn.value || null, version: version };
  }

  function applyData(o) {
    applying = true;
    var d = o.data || {};
    titleIn.value = o.title || ''; plannedIn.value = o.plannedDate || '';
    if (d.lang && d.lang !== LANG) { LANG = d.lang; applyLang(); } // eslint-disable-line no-undef
    window.__nawaApply(d);
    var k = keyed(); Object.keys(k).forEach(function (x) { if (k[x]) k[x].classList.remove('po-auto'); });
    (d.auto || []).forEach(function (x) { if (k[x]) { k[x].classList.add('po-auto'); k[x].title = 'تعبئة تلقائية — يمكنك تعديلها'; } });
    tidy();
    setTimeout(function () { applying = false; }, 300);
  }

  function save() {
    if (!id || !canEdit || saving || !dirty) return;
    saving = true; dirty = false; state('جارٍ الحفظ…', 'wait');
    api('PUT', '/api/po/' + id, payload()).then(function (r) {
      if (r.status === 200) { version = r.body.version; state('محفوظ ✓ ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), 'ok'); }
      else if (r.status === 409) { toast(r.body.error); return refresh(true); }
      else { dirty = true; state(r.body.error || 'تعذّر الحفظ', 'err'); }
    }).catch(function () { dirty = true; state('تعذّر الحفظ — تحقق من الاتصال', 'err'); })
      .then(function () { saving = false; if (dirty) { clearTimeout(timer); timer = setTimeout(save, 3000); } });
  }

  // التحديث من الطرف الآخر (المسؤول المباشر أو صاحب الطلب) كل 5 ثوانٍ ما لم تكن هناك تعديلات محلية لم تُحفظ
  function refresh(force) {
    if (!id || (!force && (dirty || saving))) return Promise.resolve();
    return api('GET', '/api/po/' + id).then(function (r) {
      if (r.status !== 200) return;
      var o = r.body.order;
      if (force || o.version > version) {
        version = o.version; applyData(o);
        if (!force) toast('حُدّث الطلب بتعديلات ' + (o.updatedBy || 'طرف آخر'));
        state('محدَّث ✓', 'ok');
      }
    }).catch(function () {});
  }
  setInterval(function () { if (!document.hidden) refresh(false); }, 5000);
  window.addEventListener('beforeunload', function (e) { if (dirty) { save(); e.preventDefault(); e.returnValue = ''; } });

  // ---- القوائم وأسماء المعتمِدين من الخادم
  function applyConfig(c) {
    cfg = c;
    window.__nawaSetLists({ centers: c.centers, projects: c.projects });
    var s = c.signers || {};
    NAME_FIN.ar = s.financeName || ''; NAME_FIN.en = s.financeNameEn || ''; // eslint-disable-line no-undef
    TITLE_FIN.ar = s.financeTitle || TITLE_FIN.ar; TITLE_FIN.en = s.financeTitleEn || TITLE_FIN.en; // eslint-disable-line no-undef
  }
  window.__nawaSaveLists = function (data) {
    if (!canManage) { toast('تعديل القوائم لمسؤول النظام فقط'); return; }
    var s = Object.assign({}, cfg.signers);
    ['financeName', 'financeNameEn', 'financeTitle', 'financeTitleEn'].forEach(function (k) { var el = document.getElementById('poS_' + k); if (el) s[k] = el.value.trim(); });
    api('PUT', '/api/po/config', { config: { centers: data.centers, projects: data.projects, signers: s } }).then(function (r) {
      if (r.status === 200) { applyConfig(r.body.config); toast('حُفظت القوائم لكل الموظفين'); } else toast(r.body.error || 'تعذّر حفظ القوائم');
    });
  };
  function signersBox() { // أسماء خانة اعتماد «الشؤون الإدارية والمالية» داخل نافذة القوائم
    var body = document.querySelector('#nawaListsModal .nl-body');
    if (!body || document.getElementById('poSigners')) return;
    var box = document.createElement('div'); box.id = 'poSigners';
    box.innerHTML = '<div class="nl-hint" style="margin-top:14px">خانة اعتماد الشؤون الإدارية والمالية (تُطبع في كل الطلبات):</div>'
      + '<table class="nl-t"><tr><td><input id="poS_financeTitle" type="text" placeholder="المسمى بالعربية"></td><td><input id="poS_financeTitleEn" type="text" dir="ltr" placeholder="Title in English"></td></tr>'
      + '<tr><td><input id="poS_financeName" type="text" placeholder="الاسم بالعربية"></td><td><input id="poS_financeNameEn" type="text" dir="ltr" placeholder="Name in English"></td></tr></table>';
    body.appendChild(box);
  }
  var listsBtn = document.getElementById('nawaListsBtn');
  if (listsBtn) listsBtn.addEventListener('click', function () {
    signersBox(); var s = (cfg && cfg.signers) || {};
    ['financeName', 'financeNameEn', 'financeTitle', 'financeTitleEn'].forEach(function (k) { var el = document.getElementById('poS_' + k); if (el) el.value = s[k] || ''; });
  });

  function autofill(p) {
    applying = true;
    setAuto(metaField('center'), p.center);
    setAuto(addr(), p.name);
    setAuto(sig(SIG.reqTitle), p.title);
    setAuto(sig(SIG.reqName), p.name);
    if (p.manager) { setAuto(sig(SIG.mgrTitle), p.manager.title); setAuto(sig(SIG.mgrName), p.manager.name); }
    var s = cfg.signers || {};
    setAuto(sig(SIG.finTitle), s.financeTitle); setAuto(sig(SIG.finName), s.financeName);
    // المشروع: إن طابق ممولو الموظف مشروعاً واحداً فقط في القوائم
    var f = (p.funders || []).map(function (x) { return x.toLowerCase(); });
    var hits = cfg.projects.filter(function (x) { var d = x.donor.toLowerCase(); return d && f.some(function (y) { return d.indexOf(y) > -1 || y.indexOf(d) > -1; }); });
    if (hits.length === 1) {
      setAuto(metaField('project'), hits[0].name); setAuto(metaField('donor'), hits[0].donor);
      if (hits[0].accountant && hits[0].accountant.name) setAuto(sig(SIG.accountant), hits[0].accountant.name);
    }
    tidy();
    setTimeout(function () { applying = false; }, 300);
  }

  // بعد أي تعبئة برمجية: إغلاق قائمة الاقتراحات التي فتحها حدث input، وإزالة رمز العملة من حقلها كما يفعل النموذج عند أي نقرة
  function tidy() {
    var dd = document.getElementById('nawaDd'); if (dd) dd.style.display = 'none';
    document.dispatchEvent(new Event('change'));
  }

  function readonly() {
    document.querySelectorAll('#sheet textarea, #sheet input, #currency').forEach(function (el) { el.readOnly = true; if (el.tagName === 'SELECT') el.disabled = true; });
    document.body.classList.add('po-readonly'); titleIn.readOnly = true; plannedIn.readOnly = true;
  }

  // ---- البدء
  Promise.all([api('GET', '/api/po/config'), (!id || id === 'new') ? api('GET', '/api/po/prefill') : api('GET', '/api/po/' + id)]).then(function (rs) {
    canManage = !!rs[0].body.canManage;
    if (!canManage && listsBtn) listsBtn.style.display = 'none';
    applyConfig(rs[0].body.config);
    if (!id || id === 'new') {
      applyLang(); // eslint-disable-line no-undef
      setTimeout(function () {
        autofill(rs[1].body.prefill || {});
        setTimeout(function () {
          api('POST', '/api/po', payload()).then(function (r) {
            if (r.status !== 200) { state(r.body.error || 'تعذّر إنشاء المسودة', 'err'); return; }
            id = String(r.body.id); version = 1; history.replaceState(null, '', '?id=' + id);
            state('مسودة جديدة محفوظة ✓', 'ok'); applying = false;
          });
        }, 400);
      }, 250);
      return;
    }
    if (rs[1].status !== 200) { state(rs[1].body.error || 'الطلب غير موجود', 'err'); readonly(); return; }
    var o = rs[1].body.order;
    version = o.version; canEdit = o.canEdit;
    setTimeout(function () {
      applyData(o);
      document.title = (o.title || 'طلب شراء') + ' — بوابة النوى الرقمية';
      state(canEdit ? 'محفوظ ✓' : 'للاطلاع فقط', canEdit ? 'ok' : '');
      if (!canEdit) readonly();
    }, 250);
  }).catch(function (e) { state(e.message || 'تعذّر التحميل', 'err'); });
})();
