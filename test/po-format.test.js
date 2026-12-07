import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normFmt, effFmt, textDir, groupsOf, fixSpans, removeItem, shareNote, unshare, balanceNotes } from '../public/js/po-format.js';

const it = (a, n = '', s = 1) => ({ a, u: '', q: '', p: '', n, s });

test('normFmt: افتراضي سليم وحدود القيم', () => {
  const f = normFmt(null);
  assert.equal(f.lh, 1.15); assert.equal(f.nw, 32); assert.deepEqual(f.a, { al: 'start', dir: 'auto' });
  const g = normFmt({ lh: 9, fs: 10, nw: 'x', split: 0, n: { al: 'justify', dir: 'evil' } });
  assert.equal(g.lh, 1.8); assert.equal(g.fs, 70); assert.equal(g.nw, 32); assert.equal(g.split, 0);
  assert.deepEqual(g.n, { al: 'justify', dir: 'auto' });
});

test('effFmt: تنسيق الخانة يعلو تنسيق العمود', () => {
  const f = normFmt({ a: { al: 'justify' } });
  assert.deepEqual(effFmt(f, it('x'), 'a'), { al: 'justify', dir: 'auto' });
  assert.deepEqual(effFmt(f, { f: { a: { dir: 'ltr' } } }, 'a'), { al: 'justify', dir: 'ltr' });
});

test('textDir: أول حرف قوي', () => {
  assert.equal(textDir('Voices of Survival'), 'ltr');
  assert.equal(textDir('ورق A4'), 'rtl');
  assert.equal(textDir('12 HP'), 'ltr');
  assert.equal(textDir('123', 'rtl'), 'rtl');
});

test('groupsOf/fixSpans: لا تداخل ولا تجاوز', () => {
  const items = [it('a', 'x', 5), it('b', 'y'), it('c')];
  fixSpans(items);
  assert.equal(items[0].s, 3); assert.equal(items[1].n, '');
  assert.deepEqual(groupsOf(items).map((g) => g.a), [0, 0, 0]);
});

test('removeItem: حذف أول المجموعة ينقل الملاحظة', () => {
  const items = [it('a', 'note', 3), it('b'), it('c'), it('d')];
  removeItem(items, 0);
  assert.equal(items[0].a, 'b'); assert.equal(items[0].s, 2); assert.equal(items[0].n, 'note');
  removeItem(items, 1);
  assert.equal(items[0].s, 1);
});

test('shareNote: متجاورة بلا نقل، وغير متجاورة تُنقل بترتيبها', () => {
  let items = [it('a', 'n1'), it('b', 'n2'), it('c')];
  let r = shareNote(items, 0, [1]);
  assert.equal(r.moved, false); assert.equal(items[0].s, 2); assert.equal(items[0].n, 'n1\nn2');
  items = [it('a', 'n1'), it('b'), it('c', 'n3'), it('d')];
  r = shareNote(items, 0, [2]);
  assert.equal(r.moved, true);
  assert.deepEqual(items.map((x) => x.a), ['a', 'c', 'b', 'd']);
  assert.equal(items[0].s, 2); assert.equal(items[0].n, 'n1\nn3'); assert.equal(items[1].n, '');
  unshare(items, 0); assert.equal(items[0].s, 1);
});

test('balanceNotes: ملاحظة طويلة توسّع عمودها', () => {
  assert.equal(balanceNotes([it('short')]), 32);
  assert.ok(balanceNotes([it('x'.repeat(20), 'y'.repeat(400))]) > 40);
});
