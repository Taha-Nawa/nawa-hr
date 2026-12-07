/* تصدير طلب الشراء إلى Word ‏(.docx حقيقي) مطابقاً للمعاينة.
   بدل ملف HTML باسم .doc (يفقد Word معه التخطيط والجداول وخانات التوقيع والشعار)، يُبنى مستند Word أصلي بمكتبة docx
   من الورقة المعروضة نفسها: النصوص والقيم والخط والحجم والعريض والمحاذاة والاتجاه وتباعد الأسطر وعرض الأعمدة
   والمسافات تُقرأ من المعاينة وتُحوَّل إلى وحدات Word، فأي تنسيق يظهر في المعاينة يظهر في الملف.
   الصفحة A4 بإطار 2.5 نقطة على بعد 1 سم من الحافة، والشعار في رأس الصفحة فيتكرر مع الإطار في كل صفحة،
   وصف عناوين الجدول يتكرر كذلك. المكتبة (MIT) مستضافة على الخادم نفسه وتُحمَّل عند أول تصدير فقط. */
(function poDocx() {
  'use strict';
  var PX = 15; // 1px = 1/96 بوصة = 15 twip
  var PAGE_W = 11906, PAGE_H = 16838; // A4
  // حافة النص كما في الطباعة: هامش الصفحة 10 مم + الإطار 2.5 نقطة + الحشوة 6 مم
  var MARGIN = 957;
  var CONTENT_W = PAGE_W - 2 * MARGIN;
  var D, sheet, AR, FONTS;

  function load() {
    if (window.docx) return Promise.resolve(window.docx);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = '/po/vendor/docx.min.js';
      s.onload = function () { if (window.docx) res(window.docx); else rej(new Error('تعذّر تجهيز مكتبة Word')); };
      s.onerror = function () { rej(new Error('تعذّر تحميل مكتبة Word، تحقّق من الاتصال وحاول مجدداً')); };
      document.head.appendChild(s);
    });
  }

  // ------------------------------------------------------------------ قراءة المعاينة
  var cs = function (el) { return getComputedStyle(el); };
  var hp = function (el) { return Math.max(2, Math.round(parseFloat(cs(el).fontSize) * 1.5)); }; // px → نصف نقطة
  var isBold = function (el) { return parseInt(cs(el).fontWeight, 10) >= 600; };
  var rect = function (el) { return el.getBoundingClientRect(); };
  var tw = function (px) { return Math.round(px * PX); };
  var FIELD = /^(TEXTAREA|INPUT|SELECT)$/;
  function val(el) {
    if (!el) return '';
    var v = FIELD.test(el.tagName) ? el.value : el.textContent;
    return String(v == null ? '' : v).replace(/\r/g, '').replace(/^\s+|\s+$/g, '');
  }
  function hidden(n) {
    if (n.classList && (n.classList.contains('del-col') || n.classList.contains('no-print') || n.classList.contains('pm'))) return true;
    return cs(n).display === 'none';
  }
  function hex(c) {
    var m = String(c).match(/[\d.]+/g);
    if (!m || m.length < 3 || (m.length > 3 && Number(m[3]) === 0)) return null;
    return m.slice(0, 3).map(function (n) { return ('0' + Math.round(Number(n)).toString(16)).slice(-2); }).join('').toUpperCase();
  }

  // اتجاه الخط: العربية من اليمين، واللاتينية من اليسار، والأرقام والرموز تتبع ما حولها
  var RTL_CH = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
  var LTR_CH = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
  function chunks(t) {
    var out = [], cur = '', curR = null;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i], r = RTL_CH.test(ch) ? true : LTR_CH.test(ch) ? false : null;
      if (r === null || curR === null || r === curR) { cur += ch; if (curR === null && r !== null) curR = r; continue; }
      out.push({ t: cur, r: curR }); cur = ch; curR = r;
    }
    if (cur) out.push({ t: cur, r: curR });
    return out;
  }

  // مقاطع نص العنصر كما تظهر: النص بتنسيقه وقيم الحقول، مع طيّ المسافات كما يفعل المتصفح
  function segsOf(node) {
    var out = [], field = false;
    (function walk(n) {
      if (n.nodeType === 3) {
        var p = n.parentElement, ws = cs(p).whiteSpace;
        var t = /^pre|break-spaces/.test(ws) ? n.textContent : n.textContent.replace(/[ \t\r\n\f]+/g, ' ');
        if (t) out.push({ t: t, el: p });
        return;
      }
      if (n.nodeType !== 1 || hidden(n) || n.tagName === 'IMG' || n.tagName === 'BUTTON') return;
      if (FIELD.test(n.tagName)) {
        field = true;
        var v = val(n);
        if (v) {
          var prev = out[out.length - 1];
          if (prev && !prev.br && !/\s$/.test(prev.t)) out.push({ t: ' ', el: n });
          out.push({ t: v, el: n, pre: true });
        }
        return;
      }
      if (n.tagName === 'BR') { out.push({ br: true }); return; }
      n.childNodes.forEach(walk);
    })(node);
    var space = true;
    out.forEach(function (s) {
      if (s.br) { space = true; return; }
      if (!s.pre && space) s.t = s.t.replace(/^ +/, '');
      if (s.t) space = /\s$/.test(s.t);
    });
    for (var i = out.length - 1; i >= 0; i--) {
      if (out[i].br) continue;
      if (!out[i].pre) out[i].t = out[i].t.replace(/ +$/, '');
      if (out[i].t) break;
    }
    return { segs: out.filter(function (s) { return s.br || s.t; }), field: field };
  }

  function runsOf(segs, rtl) {
    var runs = [];
    segs.forEach(function (s) {
      if (s.br) { runs.push(new D.TextRun({ text: '', break: 1 })); return; }
      var b = isBold(s.el), size = hp(s.el);
      s.t.split('\n').forEach(function (line, li) {
        if (li > 0) runs.push(new D.TextRun({ text: '', break: 1, size: size, sizeComplexScript: size }));
        chunks(line).forEach(function (c) {
          runs.push(new D.TextRun({
            text: c.t, bold: b, boldComplexScript: b, size: size, sizeComplexScript: size,
            font: FONTS, rightToLeft: c.r === null ? rtl : c.r,
          }));
        });
      });
    });
    return runs;
  }
  // خط منقّط حتى نهاية الخانة، مثل الخط المنقّط تحت القيم في النموذج
  function leader(el) { var size = hp(el); return new D.TextRun({ children: [new D.Tab()], size: size, sizeComplexScript: size }); }

  function alignOf(el, rtl) {
    var a = cs(el).textAlign;
    if (/center/.test(a)) return D.AlignmentType.CENTER;
    if (a === 'justify') return D.AlignmentType.BOTH;
    if (a === 'end') return D.AlignmentType.END;
    if (/left/.test(a)) return rtl ? D.AlignmentType.END : D.AlignmentType.START;
    if (/right/.test(a)) return rtl ? D.AlignmentType.START : D.AlignmentType.END;
    return D.AlignmentType.START;
  }
  var rtlOf = function (el) { return cs(el).direction === 'rtl'; };

  // تباعد الأسطر: نسبة ارتفاع السطر في المعاينة إلى السطر «العادي» للخط نفسه، كما يحسب Word «متعدد»
  var normCache = {};
  function normalLine(el) {
    var s = cs(el), key = s.fontFamily + '|' + s.fontSize;
    if (normCache[key]) return normCache[key];
    var d = document.createElement('div');
    d.style.position = 'absolute'; d.style.visibility = 'hidden'; d.style.whiteSpace = 'nowrap';
    d.style.fontFamily = s.fontFamily; d.style.fontSize = s.fontSize; d.style.lineHeight = 'normal';
    d.textContent = 'بـAg';
    sheet.appendChild(d);
    var h = rect(d).height;
    d.remove();
    return (normCache[key] = h || parseFloat(s.fontSize) * 1.2);
  }
  function lineOf(el) {
    var px = parseFloat(cs(el).lineHeight);
    if (!px) return 240;
    return Math.max(180, Math.min(720, Math.round((240 * px) / normalLine(el))));
  }

  function para(runs, o) {
    o = o || {};
    return new D.Paragraph({
      bidirectional: !!o.rtl,
      alignment: o.align || D.AlignmentType.START,
      spacing: { before: o.before || 0, after: o.after || 0, line: o.line || 240, lineRule: D.LineRuleType.AUTO },
      tabStops: o.tab ? [{ type: D.TabStopType.END, position: Math.max(200, Math.round(o.tab)), leader: D.LeaderType.DOT }] : undefined,
      keepNext: !!o.keepNext,
      children: runs,
    });
  }
  // فقرة من عنصر: نصه بتنسيقه، ومع الحقول خط منقّط حتى نهاية المساحة المتاحة
  function paraOf(el, o) {
    o = o || {};
    var s = segsOf(el), rtl = rtlOf(el);
    var runs = runsOf(s.segs, rtl);
    var withLeader = s.field && o.width;
    if (withLeader) runs.push(leader(el));
    return para(runs, {
      rtl: rtl, align: alignOf(el, rtl), line: lineOf(el), keepNext: o.keepNext,
      before: o.before, after: o.after, tab: withLeader ? o.width : 0,
    });
  }
  // مسافة رأسية بالضبط بين كتلتين، كما في المعاينة
  function gap(px, keepNext) {
    var t = tw(px);
    if (t < 20) return null;
    return new D.Paragraph({ keepNext: !!keepNext, spacing: { before: 0, after: 0, line: t, lineRule: D.LineRuleType.EXACT }, children: [new D.TextRun({ text: '', size: 2 })] });
  }
  function between(a, b) { return a && b ? rect(b).top - rect(a).bottom : 0; }

  var NONE, noBorders; // تُهيّأ بعد تحميل المكتبة
  function lineB(el) {
    var s = cs(el);
    var b = function (w, c) { return parseFloat(w) > 0 ? { style: D.BorderStyle.SINGLE, size: Math.max(4, Math.round(parseFloat(w) * 6)), color: hex(c) || '000000' } : NONE; };
    return { top: b(s.borderTopWidth, s.borderTopColor), bottom: b(s.borderBottomWidth, s.borderBottomColor), left: b(s.borderLeftWidth, s.borderLeftColor), right: b(s.borderRightWidth, s.borderRightColor) };
  }
  function pad(el) {
    var s = cs(el);
    return { top: tw(parseFloat(s.paddingTop)), bottom: tw(parseFloat(s.paddingBottom)), left: tw(parseFloat(s.paddingLeft)), right: tw(parseFloat(s.paddingRight)) };
  }
  var vAlign = function (el) { var v = cs(el).verticalAlign; return v === 'top' ? D.VerticalAlign.TOP : v === 'bottom' ? D.VerticalAlign.BOTTOM : D.VerticalAlign.CENTER; };
  var kids = function (el, sel) { return Array.prototype.filter.call(el.children, function (k) { return k.matches(sel); }); };

  // ------------------------------------------------------------------ أجزاء الورقة
  function logoRun() {
    var img = sheet.querySelector('#logo') || sheet.querySelector('img.logo');
    if (!img || !/^data:image\/(png|jpe?g)/.test(img.src)) return null;
    var bin = atob(img.src.split(',')[1]), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var r = rect(img);
    return { el: img, run: new D.ImageRun({ type: /^data:image\/jpe?g/.test(img.src) ? 'jpg' : 'png', data: bytes, transformation: { width: Math.round(r.width), height: Math.round(r.height) } }) };
  }

  function meta() {
    var box = sheet.querySelector('.meta');
    var rows = box ? kids(box, '.mrow') : [];
    if (!rows.length) return [];
    var total = rect(box).width;
    var out = [];
    rows.forEach(function (mr, ri) {
      var flds = kids(mr, '.fld');
      if (!flds.length) return;
      var widths = flds.map(function (f) { return Math.round((rect(f).width / total) * CONTENT_W); });
      var rest = CONTENT_W - widths.reduce(function (s, x) { return s + x; }, 0);
      widths = widths.map(function (x, i) { return x + (i === widths.length - 1 ? rest - Math.floor(rest / widths.length) * (widths.length - 1) : Math.floor(rest / widths.length)); });
      var after = ri < rows.length - 1 ? Math.max(0, tw(rect(rows[ri + 1]).top - rect(mr).bottom)) : 0;
      out.push(new D.TableRow({
        children: flds.map(function (f, i) {
          return new D.TableCell({
            width: { size: widths[i], type: D.WidthType.DXA },
            borders: { top: NONE, bottom: NONE, left: NONE, right: NONE },
            margins: { top: 0, bottom: 0, left: 60, right: 60 },
            children: [paraOf(f, { width: widths[i] - 150, after: after })],
          });
        }),
      }));
    });
    return [new D.Table({ width: { size: CONTENT_W, type: D.WidthType.DXA }, layout: D.TableLayoutType.FIXED, borders: noBorders, visuallyRightToLeft: AR, rows: out })];
  }

  function addr() {
    var box = sheet.querySelector('.addr');
    if (!box) return [];
    var lines = kids(box, '.ln');
    return lines.map(function (ln, i) {
      var next = lines[i + 1];
      return paraOf(ln, { width: CONTENT_W - 40, after: next ? Math.max(0, tw(rect(next).top - rect(ln).bottom)) : 0 });
    });
  }

  function cellPara(td, field) {
    var el = field || td;
    var s = segsOf(td), rtl = rtlOf(el);
    return para(runsOf(s.segs, rtl), { rtl: rtl, align: alignOf(el, rtl), line: lineOf(el) });
  }

  function items() {
    var tbl = sheet.querySelector('table.items');
    if (!tbl) return null;
    var head = tbl.querySelector(':scope > thead > tr');
    var ths = head ? kids(head, 'th, td').filter(function (th) { return !hidden(th); }) : [];
    var sum = ths.reduce(function (s, th) { return s + rect(th).width; }, 0) || 1;
    var widths = ths.map(function (th) { return Math.round((rect(th).width / sum) * CONTENT_W); });
    widths[widths.length - 1] += CONTENT_W - widths.reduce(function (s, x) { return s + x; }, 0);
    var shade = ths[0] ? hex(cs(ths[0]).backgroundColor) : null;
    var cell = function (el, w, extra) {
      var o = { width: { size: w, type: D.WidthType.DXA }, borders: lineB(el), margins: pad(el), verticalAlign: vAlign(el) };
      for (var k in extra) o[k] = extra[k];
      return new D.TableCell(o);
    };
    var rows = [new D.TableRow({
      tableHeader: true, cantSplit: true,
      children: ths.map(function (th, i) {
        return cell(th, widths[i], { shading: shade ? { type: D.ShadingType.CLEAR, color: 'auto', fill: shade } : undefined, children: [cellPara(th)] });
      }),
    })];
    var never = document.body.getAttribute('data-nt-split') === '0';
    var spans = {};
    tbl.querySelectorAll(':scope > tbody > tr').forEach(function (tr) {
      var tds = kids(tr, 'td, th').filter(function (td) { return !hidden(td); });
      var cells = [], col = 0;
      var cont = function () {
        while (col < widths.length && spans[col] && spans[col].left > 0) {
          spans[col].left--;
          cells.push(cell(spans[col].td, widths[col], { verticalMerge: D.VerticalMergeType.CONTINUE, children: [para([])] }));
          col++;
        }
      };
      tds.forEach(function (td) {
        cont();
        if (col >= widths.length) return;
        var span = td.colSpan || 1;
        var w = widths.slice(col, col + span).reduce(function (s, x) { return s + x; }, 0);
        var f = td.querySelector('textarea, input, select, span[data-f]');
        var o = { children: [cellPara(td, f)] };
        if (span > 1) o.columnSpan = span;
        if (td.rowSpan > 1) { o.verticalMerge = D.VerticalMergeType.RESTART; spans[col] = { left: td.rowSpan - 1, td: td }; }
        cells.push(cell(td, w, o));
        col += span;
      });
      cont();
      // الصف القصير لا يُقسم بين صفحتين، والطويل جداً يُقسم (الوضع «الذكي» في أداة تنسيق النص)
      var keep = never || tr.classList.contains('nt-keep') || rect(tr).height < 340;
      rows.push(new D.TableRow({ cantSplit: keep, children: cells }));
    });
    var ft = tbl.querySelector(':scope > tfoot > tr');
    if (ft) {
      var col = 0;
      rows.push(new D.TableRow({
        cantSplit: true,
        children: kids(ft, 'td, th').filter(function (td) { return !hidden(td); }).map(function (td) {
          var span = td.colSpan || 1;
          var w = widths.slice(col, col + span).reduce(function (s, x) { return s + x; }, 0);
          col += span;
          return cell(td, w, { columnSpan: span > 1 ? span : undefined, children: [cellPara(td)] });
        }),
      }));
    }
    return new D.Table({ width: { size: CONTENT_W, type: D.WidthType.DXA }, columnWidths: widths, layout: D.TableLayoutType.FIXED, visuallyRightToLeft: AR, rows: rows });
  }

  // خانة توقيع: كل كتلة فيها (عنوان، «تسمية: قيمة»، خيارات) فقرة كما تظهر، والعناصر المتجاورة في السطر نفسه فقرة واحدة
  var BLOCK = /^(block|flex|grid|list-item|table|flow-root)$/;
  function blocksOf(container) {
    var out = [], cur = null;
    var flush = function () { if (cur) { out.push(cur); cur = null; } };
    container.childNodes.forEach(function (n) {
      if (n.nodeType === 1 && hidden(n)) return;
      var block = n.nodeType === 1 && !FIELD.test(n.tagName) && BLOCK.test(cs(n).display);
      if (!block) {
        if (n.nodeType === 3 && !n.textContent.trim() && !cur) return;
        if (!cur) cur = { nodes: [], el: container };
        cur.nodes.push(n);
        return;
      }
      flush();
      // صف مرن (flex/grid أفقي) يُقرأ سطراً واحداً كما يظهر، فعناصره تصبح «كتلاً» في المتصفح شكلياً فقط
      var ns = cs(n), row = /flex|grid/.test(ns.display) && !/column/.test(ns.flexDirection);
      var nested = !row && Array.prototype.some.call(n.children, function (k) { return !FIELD.test(k.tagName) && !hidden(k) && BLOCK.test(cs(k).display); });
      if (nested) out = out.concat(blocksOf(n));
      else out.push({ nodes: [n], el: n });
    });
    flush();
    return out;
  }
  function sigCell(td, widthTw, keepNext) {
    var p = pad(td);
    var inner = widthTw - p.left - p.right - 60;
    var blocks = blocksOf(td);
    var paras = blocks.map(function (b, i) {
      var segs = [], field = false;
      b.nodes.forEach(function (n) {
        if (n.nodeType === 3) { var t = n.textContent.replace(/[ \t\r\n\f]+/g, ' '); if (t) segs.push({ t: t, el: n.parentElement }); return; }
        var s = segsOf(n); segs = segs.concat(s.segs); field = field || s.field;
      });
      segs = segs.filter(function (s) { return s.br || s.t; });
      if (segs.length && !segs[0].br && !segs[0].pre) segs[0].t = segs[0].t.replace(/^ +/, '');
      if (segs.length && !segs[segs.length - 1].br && !segs[segs.length - 1].pre) segs[segs.length - 1].t = segs[segs.length - 1].t.replace(/ +$/, '');
      var rtl = rtlOf(b.el);
      var runs = runsOf(segs.filter(function (s) { return s.br || s.t; }), rtl);
      if (field) runs.push(leader(b.el));
      var next = blocks[i + 1];
      var first = b.nodes[0].nodeType === 1 ? b.nodes[0] : b.el;
      var nextEl = next && (next.nodes[0].nodeType === 1 ? next.nodes[0] : null);
      var after = nextEl ? Math.max(0, tw(rect(nextEl).top - rect(first).bottom)) : 0;
      return para(runs, { rtl: rtl, align: alignOf(b.el, rtl), line: lineOf(b.el), tab: field ? inner : 0, after: Math.min(after, 200), keepNext: keepNext });
    });
    return paras.length ? paras : [para([])];
  }

  function sig() {
    var tbl = sheet.querySelector('table.sig');
    if (!tbl) return null;
    var cols = tbl.querySelectorAll(':scope > colgroup > col').length || 6;
    var colW = Math.floor(CONTENT_W / cols);
    var trs = tbl.querySelectorAll(':scope > tbody > tr');
    var rows = [];
    trs.forEach(function (tr, ri) {
      var last = ri === trs.length - 1;
      rows.push(new D.TableRow({
        cantSplit: true,
        children: kids(tr, 'td, th').filter(function (td) { return !hidden(td); }).map(function (td) {
          var span = td.colSpan || 1;
          return new D.TableCell({ width: { size: colW * span, type: D.WidthType.DXA }, columnSpan: span > 1 ? span : undefined, borders: lineB(td), margins: pad(td), verticalAlign: D.VerticalAlign.TOP, children: sigCell(td, colW * span, !last) });
        }),
      }));
    });
    var widths = [];
    for (var i = 0; i < cols; i++) widths.push(colW);
    return new D.Table({ width: { size: colW * cols, type: D.WidthType.DXA }, columnWidths: widths, layout: D.TableLayoutType.FIXED, visuallyRightToLeft: AR, rows: rows });
  }

  function build() {
    sheet = document.getElementById('sheet');
    NONE = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    noBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
    AR = rtlOf(sheet);
    var base = cs(sheet).fontFamily.split(',')[0].replace(/["']/g, '').trim() || (AR ? 'Sakkal Majalla' : 'Georgia');
    FONTS = { ascii: base, hAnsi: base, cs: AR ? base : 'Sakkal Majalla', eastAsia: base };
    var title = sheet.querySelector('.doc-title');
    var metaEl = sheet.querySelector('.meta');
    var addrEl = sheet.querySelector('.addr');
    var reqEl = sheet.querySelector('.request');
    var itemsEl = sheet.querySelector('table.items');
    var sigEl = sheet.querySelector('table.sig');
    var logo = logoRun();
    var body = [];
    var push = function (x) { if (x) body = body.concat(x); };
    if (title) push(para(runsOf(segsOf(title).segs, AR), { rtl: AR, align: D.AlignmentType.CENTER, line: lineOf(title) }));
    push(gap(between(title, metaEl)));
    push(meta());
    push(gap(between(metaEl, addrEl)));
    push(addr());
    if (reqEl) push(paraOf(reqEl, { before: Math.max(0, tw(between(addrEl, reqEl))), after: Math.max(0, tw(between(reqEl, itemsEl))), keepNext: true }));
    push(items());
    push(gap(Math.max(8, between(itemsEl, sigEl))));
    push(sig());
    // فقرة ختامية بارتفاع 1 نقطة: Word يشترط فقرة بعد الجدول الأخير، وبهذا لا تصنع صفحة فارغة
    body.push(new D.Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: D.LineRuleType.EXACT }, children: [new D.TextRun({ text: '', size: 2 })] }));

    // الشعار في رأس الصفحة على مسافة حافة النص نفسها، ويبدأ المتن حيث يبدأ العنوان في المعاينة
    var top = MARGIN, header;
    if (logo) {
      header = new D.Header({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [logo.run] })] });
      top = MARGIN + tw((title ? rect(title).top : rect(logo.el).bottom + 12) - rect(logo.el).top);
    }
    var b = { style: D.BorderStyle.SINGLE, size: 20, color: '000000', space: 28 };
    return new D.Document({
      creator: 'بوابة النوى الرقمية',
      title: title ? title.textContent.trim() : 'Purchase Order',
      styles: { default: { document: { run: { font: FONTS, size: hp(sheet), sizeComplexScript: hp(sheet) }, paragraph: { spacing: { before: 0, after: 0 } } } } },
      sections: [{
        properties: {
          page: {
            size: { width: PAGE_W, height: PAGE_H },
            margin: { top: top, bottom: MARGIN, left: MARGIN, right: MARGIN, header: MARGIN, footer: 0, gutter: 0 },
            borders: { pageBorders: { display: D.PageBorderDisplay.ALL_PAGES, offsetFrom: D.PageBorderOffsetFrom.PAGE, zOrder: D.PageBorderZOrder.FRONT }, pageBorderTop: b, pageBorderBottom: b, pageBorderLeft: b, pageBorderRight: b },
          },
        },
        headers: header ? { default: header } : undefined,
        children: body,
      }],
    });
  }

  function fileName() {
    var p = sheet.querySelector('.meta .mval');
    var base = AR ? 'طلب شراء' : 'Purchase Order';
    var proj = p ? val(p).replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim() : '';
    return (proj ? base + ' - ' + proj : base) + '.docx';
  }

  var busy = false;
  function exportDocx(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (busy) return Promise.resolve();
    busy = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    return load().then(function (lib) {
      D = lib;
      var doc = build();
      return D.Packer.toBlob(doc).then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = fileName();
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      });
    }).catch(function (err) {
      var msg = String((err && err.message) || err);
      if (window.parent !== window) window.parent.postMessage({ type: 'po-error', message: msg }, location.origin);
      else alert(msg); // eslint-disable-line no-alert
    }).then(function () { busy = false; });
  }

  window.__nawaExportDocx = exportDocx;
  function hook() { var btn = document.getElementById('wordBtn'); if (btn) btn.onclick = exportDocx; }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook); else hook();
})();
