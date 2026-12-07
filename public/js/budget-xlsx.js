// قالب موازنة المشروع في إكسل: تنزيله معبّأً من الموازنة الحالية، واستيراده بعد التعبئة.
// التعبئة تكتب القيم في خلايا القالب المعتمد نفسه (بتنسيقه وقوائمه وصيغه)، والاستيراد يقرأ الملف في المتصفح فلا يُرفع إلى الخادم.
import { readWorkbook, unzipAll } from './xlsx.js';
import { zip } from './zip.js';
import { META, fromTemplate } from './budget-lib.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** يضع قيمة في خلية موجودة (يحافظ على تنسيقها)، أو يضيف الخلية في صفها إن لم توجد. */
export function setCell(xml, ref, value) {
  if (value == null || value === '') return xml;
  const isNum = typeof value === 'number' && Number.isFinite(value);
  const body = isNum ? `<v>${value}</v>` : `<is><t xml:space="preserve">${esc(value)}</t></is>`;
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  const m = xml.match(re);
  if (m) {
    const s = (m[1].match(/\ss="\d+"/) || [''])[0];
    return xml.replace(re, `<c r="${ref}"${s} t="${isNum ? 'n' : 'inlineStr'}">${body}</c>`);
  }
  const row = ref.replace(/^[A-Z]+/, '');
  const cell = `<c r="${ref}" t="${isNum ? 'n' : 'inlineStr'}">${body}</c>`;
  const empty = new RegExp(`(<row r="${row}"[^>]*?)/>`);
  if (empty.test(xml)) return xml.replace(empty, `$1>${cell}</row>`);
  const full = new RegExp(`(<row r="${row}"[^>]*?>)([\\s\\S]*?)</row>`);
  const m2 = xml.match(full);
  if (!m2) return xml;
  // الخلايا في الصف مرتبة حسب العمود كما يشترط إكسل
  const col = (r) => r.replace(/\d+$/, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const want = col(ref.replace(/\d+$/, ''));
  let inner = m2[2], at = inner.length;
  for (const c of inner.matchAll(/<c r="([A-Z]+)\d+"/g)) if (col(c[1]) > want) { at = c.index; break; }
  inner = inner.slice(0, at) + cell + inner.slice(at);
  return xml.replace(full, `${m2[1]}${inner}</row>`);
}

const sheetPaths = async (files) => {
  const dec = new TextDecoder();
  const get = (n) => { const f = files.find((x) => x.name === n); return f ? dec.decode(f.data) : ''; };
  const wb = get('xl/workbook.xml'), rels = get('xl/_rels/workbook.xml.rels');
  const out = {};
  for (const m of wb.matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g)) {
    const t = rels.match(new RegExp(`Id="${m[2]}"[^>]*?Target="([^"]+)"|Target="([^"]+)"[^>]*?Id="${m[2]}"`));
    const target = t && (t[1] || t[2]);
    if (target) out[m[1].replace(/&amp;/g, '&')] = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  return out;
};

/** القالب المعتمد معبّأً ببيانات المشروع وأقسامه وبنوده الحالية → Blob */
export async function templateFor(budget, kinds) {
  const res = await fetch('/po/budget-template.xlsx', { cache: 'no-cache' });
  if (!res.ok) throw new Error('تعذّر تحميل القالب');
  const files = await unzipAll(await res.arrayBuffer());
  const paths = await sheetPaths(files);
  const dec = new TextDecoder(), enc = new TextEncoder();
  const edit = (sheet, fn) => {
    const f = files.find((x) => x.name === paths[sheet]);
    if (f) f.data = enc.encode(fn(dec.decode(f.data)));
  };
  const b = budget || { meta: {}, sections: [], lines: [] };
  edit('بيانات المشروع', (x) => {
    META.forEach((m, i) => {
      if (!m) return;
      const v = b.meta?.[m[0]];
      x = setCell(x, `B${5 + i}`, (m[0] === 'total' || m[0] === 'fx') && v != null && v !== '' ? Number(v) : (m[0] === 'start' || m[0] === 'end') && v ? v.split('-').reverse().join('/') : v);
    });
    return x;
  });
  edit('الأقسام', (x) => { (b.sections || []).slice(0, 30).forEach((s, i) => { const r = 5 + i; x = setCell(setCell(setCell(x, `A${r}`, s.code), `B${r}`, s.name), `C${r}`, s.nameEn); }); return x; });
  edit('بنود الموازنة', (x) => {
    (b.lines || []).slice(0, 300).forEach((l, i) => {
      const r = 6 + i;
      const n = (v) => (v == null || v === '' ? '' : Number(v));
      [['A', l.code], ['B', l.section], ['D', l.name], ['E', l.nameEn], ['F', l.kind], ['G', l.po ? 'نعم' : 'لا'], ['H', l.unit], ['I', n(l.qty)], ['J', n(l.months)],
        ['K', n(l.unitCost)], ['L', n(l.share)], ['P', l.center], ['Q', l.closed ? 'مغلق' : 'نشط'], ['R', l.notes]].forEach(([c, v]) => { x = setCell(x, `${c}${r}`, v); });
    });
    return x;
  });
  // أنواع الصرف الحالية (المشتركة) في قائمة القالب، ويمتد النطاق المسمّى «نوع_الصرف» ليشملها
  const list = (kinds || []).slice(0, 80);
  if (list.length) {
    edit('القوائم', (x) => { for (let i = 0; i < 80; i++) x = setCell(x, `A${i + 2}`, i < list.length ? list[i] : null); list.forEach((k, i) => { x = setCell(x, `A${i + 2}`, k); }); return x; });
  }
  // إعادة حساب الصيغ عند الفتح
  const wb = files.find((x) => x.name === 'xl/workbook.xml');
  let w = dec.decode(wb.data);
  if (list.length) w = w.replace(/(<definedName name="نوع_الصرف">'القوائم'!\$A\$2:\$A\$)\d+/, `$1${list.length + 1}`);
  if (!/<calcPr/.test(w)) w = w.replace(/<\/definedNames>|<\/sheets>(?![\s\S]*<definedNames)/, (m) => `${m}<calcPr calcId="191029" fullCalcOnLoad="1"/>`);
  wb.data = enc.encode(w);
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** قراءة ملف قالب معبّأ → { budget } أو { error } */
export async function readTemplate(file) {
  if (!/\.xlsx$/i.test(file.name)) return { error: 'الملف يجب أن يكون بصيغة .xlsx (قالب الموازنة)' };
  if (file.size > 5 * 1024 * 1024) return { error: 'الملف أكبر من 5 ميغابايت' };
  let sheets;
  try { sheets = await readWorkbook(await file.arrayBuffer()); } catch (e) { return { error: e.message || 'تعذّرت قراءة الملف' }; }
  return fromTemplate(Object.entries(sheets).map(([name, rows]) => ({ name, rows })));
}
