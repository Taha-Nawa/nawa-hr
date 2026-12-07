// صلاحيات «نسيج»: من يدخل نظام المتابعة والتقييم، وبأي دور، وعلى أي مشروع ومركز وفترة.
// البوابة مصدر الهوية لنسيج: الحساب الموقوف أو الموظف المنتهية خدمته يخرج من نسيج تلقائياً في المزامنة التالية (ساعة على الأكثر).
import { h, clear, dialog, field, select, toast, dash, confirmBox } from '../dom.js';
import { get, put, clearMemo } from '../api.js';

const ROLE_HELP = {
  facilitator: 'يرى مشاريعه المكلَّف بها فقط ويُدخل الجلسات والحضور والاستبيانات. يحتاج تكليفاً واحداً على الأقل.',
  coordinator: 'يدير جلسات مراكزه وحضورها وإنجازها، ويرى المستفيدين.',
  entry: 'يُدخل البيانات لكل المراكز دون التحليل والإعدادات.',
  projects: 'يرى مشاريعه وخطتها وإنجازها وتقاريرها. يحتاج تكليفاً واحداً على الأقل.',
  meal: 'اطلاع وإدخال كامل على كل المشاريع والمراكز، ولوحة القيادة والتحقق.',
  admin: 'كل شيء في نسيج، بما فيه النسخ الاحتياطي والاستعادة.',
};

export default async function render() {
  const data = await get('/api/naseej/access');
  const label = Object.fromEntries(data.roles.map((r) => [r.id, r.label]));
  const pName = new Map(data.projects.map((p) => [p.id, p.nameAr || p.name]));
  const cName = new Map(data.centers.map((c) => [c.id, c.name]));
  const state = { only: true, q: '' };
  const body = h('div', { class: 'table-wrap' });

  const asText = (a) => `${dash(pName.get(a.project))}${a.center ? ` — ${dash(cName.get(a.center))}` : ' — كل المراكز'}${a.from || a.to ? ` (${a.from || '…'} ← ${a.to || '…'})` : ''}`;

  function draw() {
    const q = state.q.trim().toLowerCase();
    const rows = data.users.filter((u) => (!state.only || u.naseej) && (!q || `${u.name || ''} ${u.email} ${u.title || ''}`.toLowerCase().includes(q)));
    const admins = data.users.filter((u) => u.naseej?.role === 'admin').length;
    clear(body).append(
      admins < 2 ? h('div', { class: 'notice notice-warn' }, admins ? 'لنسيج مدير واحد فقط. أضف مديراً ثانياً حتى لا يتوقف إن تعذّر دخول هذا الحساب.' : 'لا مدير لنسيج بعد. امنح دور «مدير نسيج» لحسابك أولاً.') : null,
      rows.length
        ? h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, ['الموظف', 'المركز', 'الدور في نسيج', 'التكليفات', ''].map((t) => h('th', null, t)))),
          h('tbody', null, rows.map((u) => h('tr', { class: u.naseej ? '' : 'row-off' },
            h('td', null, h('b', null, u.name || u.email.split('@')[0]), h('div', { class: 'muted small' }, u.title || ''), h('div', { class: 'muted small ltr-cell', dir: 'ltr' }, u.email)),
            h('td', { class: 'muted' }, dash(u.center)),
            h('td', null, u.naseej ? h('span', { class: 'chip chip-present' }, label[u.naseej.role]) : h('span', { class: 'muted' }, 'بلا وصول')),
            h('td', null, u.naseej?.assignments?.length ? u.naseej.assignments.map((a) => h('div', { class: 'small' }, asText(a))) : h('span', { class: 'muted' }, u.naseej ? (['facilitator', 'projects'].includes(u.naseej.role) ? '—' : 'كل المشاريع حسب الدور') : '')),
            h('td', { class: 'row-actions' }, h('button', { type: 'button', class: 'btn btn-sm', onclick: () => edit(u) }, u.naseej ? 'تعديل' : 'منح وصول'))))))
        : h('p', { class: 'muted' }, state.only ? 'لا أحد له وصول إلى نسيج بعد. ألغِ «من لهم وصول فقط» لترى كل الحسابات.' : 'لا نتائج.'),
    );
  }

  function edit(u) {
    const cur = u.naseej || { role: '', assignments: [] };
    const role = select([['', 'بلا وصول إلى نسيج'], ...data.roles.map((r) => [r.id, r.label])], cur.role, { 'aria-label': 'الدور في نسيج' });
    const help = h('p', { class: 'field-hint' });
    const list = h('div', { class: 'stack' });
    const err = h('div', { class: 'notice notice-err', hidden: true, role: 'alert' });
    const rows = [];
    const projOpts = [['', 'اختر المشروع'], ...data.projects.map((p) => [p.id, `${p.nameAr || p.name}${p.donor ? ` — ${p.donor}` : ''}${p.status === 'closed' ? ' (مغلق)' : ''}`])];
    const centerOpts = [['', 'كل المراكز'], ...data.centers.filter((c) => c.active).map((c) => [c.id, `${c.name}${c.kind === 'point' ? ' (نقطة تعليمية)' : ''}`])];
    function addRow(a = {}) {
      const r = {
        project: select(projOpts, a.project ?? '', { 'aria-label': 'المشروع' }),
        center: select(centerOpts, a.center ?? '', { 'aria-label': 'المركز' }),
        from: h('input', { type: 'date', value: a.from || '', 'aria-label': 'من' }),
        to: h('input', { type: 'date', value: a.to || '', 'aria-label': 'إلى' }),
      };
      r.el = h('div', { class: 'rh-item' },
        h('div', { class: 'rh-item-f' }, field('المشروع', r.project), field('المركز', r.center), field('من (اختياري)', r.from), field('إلى (اختياري)', r.to)),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); } }, 'حذف التكليف'));
      rows.push(r);
      list.append(r.el);
    }
    (cur.assignments || []).forEach(addRow);
    const assignBox = h('div', null,
      h('h3', null, 'التكليفات'),
      h('p', { class: 'muted small' }, 'المشروع من «سجل المشاريع» في البوابة، والمركز من «المراكز والنقاط التعليمية». اترك التاريخين فارغين إن كان التكليف مفتوحاً.'),
      list,
      h('button', { type: 'button', class: 'btn btn-sm', onclick: () => addRow() }, '+ إضافة تكليف'));
    const sync = () => { help.textContent = ROLE_HELP[role.value] || 'لن يرى بطاقة نسيج في البوابة ولن يستطيع الدخول إليه.'; assignBox.hidden = !role.value; };
    role.addEventListener('change', sync);
    sync();
    const dlg = dialog({
      title: `نسيج — ${u.name || u.email}`,
      wide: true,
      content: h('div', null,
        field('الدور في نسيج', role), help,
        assignBox, err,
        h('div', { class: 'dlg-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'إلغاء'),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: async (e) => {
            err.hidden = true;
            if (!role.value && u.naseej && !(await confirmBox(`سحب وصول ${u.name || u.email} إلى نسيج؟ يخرج منه خلال ساعة على الأكثر.`, 'سحب الوصول', true))) return;
            const assignments = rows.map((r) => ({ project: r.project.value ? Number(r.project.value) : null, center: r.center.value ? Number(r.center.value) : null, from: r.from.value, to: r.to.value }));
            if (assignments.some((a) => !a.project)) { err.textContent = 'اختر المشروع في كل تكليف أو احذف التكليف الفارغ'; err.hidden = false; return; }
            e.target.disabled = true;
            try {
              const r = await put('/api/naseej/access', { email: u.email, role: role.value || null, assignments });
              u.naseej = r.naseej;
              clearMemo();
              toast(r.naseej ? 'حُفظ. يسري عند دخوله التالي إلى نسيج' : 'سُحب الوصول');
              dlg.close();
              draw();
            } catch (ex) {
              err.textContent = ex.message;
              err.hidden = false;
              e.target.disabled = false;
            }
          } }, 'حفظ'))),
    });
  }

  const only = h('input', { type: 'checkbox', checked: true, onchange: (e) => { state.only = e.target.checked; draw(); } });
  const search = h('input', { type: 'search', placeholder: 'ابحث بالاسم أو البريد أو المسمى', 'aria-label': 'بحث', oninput: (e) => { state.q = e.target.value; draw(); } });
  draw();
  return h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', null, 'صلاحيات نسيج'), h('a', { class: 'btn', href: '#/naseej' }, 'فتح نسيج')),
    h('p', { class: 'muted' }, 'نسيج يأخذ من البوابة هوية الموظف واسمه ومسماه ومركزه، والمراكز والمشاريع. من هنا تحدّد من يدخله وبأي دور وعلى أي مشروع. الموظف الموقوف أو المنتهية خدمته يخرج من نسيج تلقائياً.'),
    h('div', { class: 'inline-form' }, search, h('label', { class: 'check' }, only, ' من لهم وصول فقط')),
    body);
}
