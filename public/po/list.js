// قائمة طلبات الشراء: طلباتي وطلبات فريقي (للمسؤول المباشر)، مرتبة بتاريخ التنفيذ المخطط.
(function () {
  'use strict';
  var STATUS = { draft: 'مسودة', submitted: 'مقدَّم', approved: 'معتمد', rejected: 'مرفوض' };
  var CUR = { ILS: '₪', USD: '$', JOD: 'د.أ', EUR: '€' };
  var view = document.getElementById('view'), q = document.getElementById('q'), all = [];
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'class') e.className = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c))); });
    return e;
  }
  // الخادم يحفظ الوقت بتوقيت UTC: يُعرض بتوقيت الجهاز
  function when(t) { if (!t) return '—'; var d = new Date(t.replace(' ', 'T') + 'Z'); return isNaN(d) ? t : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function money(n) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
  function table(rows, mine) {
    if (!rows.length) return el('p', { class: 'po-empty' }, [mine ? 'لا توجد طلبات بعد. ابدأ بـ«طلب شراء جديد».' : 'لا توجد طلبات لفريقك.']);
    return el('div', { class: 'po-wrap' }, [el('table', { class: 'po-table' }, [
      el('thead', {}, [el('tr', {}, ['العنوان', 'المشروع', 'التنفيذ المخطط', 'الإجمالي', 'الحالة', mine ? '' : 'مقدّم الطلب', 'آخر تعديل', ''].map(function (t) { return el('th', {}, [t]); }))]),
      el('tbody', {}, rows.map(function (o) {
        return el('tr', {}, [
          el('td', {}, [el('a', { href: '/po/form.html?id=' + o.id }, [o.title || ('طلب #' + o.id)])]),
          el('td', {}, [o.project || '—']),
          el('td', { class: 'num' }, [o.plannedDate || '—']),
          el('td', { class: 'num' }, [money(o.total) + ' ' + (CUR[o.currency] || '')]),
          el('td', {}, [el('span', { class: 'po-st ' + o.status }, [STATUS[o.status] || o.status])]),
          el('td', {}, [mine ? '' : o.requester]),
          el('td', { class: 'num' }, [when(o.updatedAt)]),
          el('td', {}, [o.mine && o.status === 'draft' ? el('button', { class: 'po-del', type: 'button', onclick: function () { del(o); } }, ['حذف']) : null]),
        ]);
      })),
    ])]);
  }
  function del(o) {
    var b = view.querySelector('.po-confirm'); if (b) b.remove();
    var box = el('div', { class: 'notice po-confirm' }, ['حذف المسودة «' + (o.title || '#' + o.id) + '» نهائياً؟ ',
      el('button', { class: 'pt-btn', type: 'button', onclick: function () {
        fetch('/api/po/' + o.id, { method: 'DELETE', credentials: 'same-origin' }).then(load);
      } }, ['حذف']), ' ',
      el('button', { class: 'po-del', type: 'button', onclick: function () { box.remove(); } }, ['إلغاء'])]);
    view.prepend(box);
  }
  function draw() {
    var s = q.value.trim().toLowerCase();
    var hit = all.filter(function (o) { return !s || ((o.title || '') + ' ' + (o.project || '')).toLowerCase().indexOf(s) > -1; });
    var mine = hit.filter(function (o) { return o.mine; }), team = hit.filter(function (o) { return !o.mine; });
    view.replaceChildren(
      el('section', { class: 'pt-panel cat-fin' }, [el('h2', {}, [el('img', { src: '/img/star.svg', alt: '', class: 'pt-star' }), 'طلباتي ', el('small', {}, [mine.length])]), table(mine, true)]),
      team.length ? el('section', { class: 'pt-panel cat-hr' }, [el('h2', {}, [el('img', { src: '/img/star.svg', alt: '', class: 'pt-star' }), 'طلبات فريقي ', el('small', {}, [team.length])]), table(team, false)]) : '');
  }
  function load() {
    fetch('/api/po', { credentials: 'same-origin' }).then(function (r) {
      if (r.status === 401) { location.href = '/'; return null; }
      return r.json();
    }).then(function (j) { if (!j) return; all = j.orders || []; draw(); })
      .catch(function () { view.textContent = 'تعذّر تحميل الطلبات. تحقق من الاتصال.'; });
  }
  q.addEventListener('input', draw);
  try { if (localStorage.getItem('nawa-portal-theme') === 'dark') document.querySelector('.pt').classList.add('dark'); } catch (e) { /* غير متاح */ }
  load();
})();
