import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phaseOf, noneLabel, waitLabel, arrivalBins, nowMinutes, hm } from '../public/js/today-lib.js';

const work = { start: '08:30', end: '15:00', toleranceMinutes: 10 };

test('مرحلة اليوم تتبع الوقت وساعات الدوام', () => {
  assert.equal(phaseOf('2026-12-05', '2026-12-06', work, 600), 'past');
  assert.equal(phaseOf('2026-12-07', '2026-12-06', work, 600), 'future');
  assert.equal(phaseOf('2026-12-06', '2026-12-06', work, 8 * 60), 'before');
  assert.equal(phaseOf('2026-12-06', '2026-12-06', work, 10 * 60 + 40), 'during');
  assert.equal(phaseOf('2026-12-06', '2026-12-06', work, 22 * 60), 'after');
  assert.equal(phaseOf('2026-12-06', '2026-12-06', null, 600), 'today');
});

test('التسميات: «لم يسجّل بعد» أثناء الدوام و«لم يحضر» بعده', () => {
  assert.equal(noneLabel('during'), 'لم يسجّل بعد');
  assert.equal(noneLabel('after'), 'لم يحضر');
  assert.equal(noneLabel('past'), 'بلا تسجيل');
  assert.equal(waitLabel('during'), 'لم يصل بعد');
  assert.equal(waitLabel('after'), 'لم يحضر');
});

test('توزيع الوصول: فترات 10 دقائق حول بداية الدوام، وخط السماح، والمتوسط', () => {
  const r = arrivalBins(['08:25', '08:33', '08:34', '08:51', '07:10', '11:00', null], work);
  assert.equal(r.bins.length, 12);
  assert.equal(r.bins[0].from, '08:00');
  assert.equal(r.bins[0].n, 1, 'ما قبل النطاق في الفترة الأولى');
  assert.equal(r.bins[2].n, 1); // 08:25
  assert.equal(r.bins[3].n, 2); // 08:33 و08:34
  assert.equal(r.bins[5].n, 1); // 08:51
  assert.equal(r.bins[11].n, 1, 'ما بعد النطاق في الأخيرة');
  assert.equal(r.bins[3].late, false);
  assert.equal(r.bins[4].late, true, 'من 08:40 تأخر');
  assert.equal(Math.round(r.linePct), 33);
  assert.match(r.avg, /^\d{2}:\d{2}$/);
  assert.equal(arrivalBins([], work).avg, null);
});

test('الدقيقة الحالية بتوقيت المؤسسة', () => {
  assert.equal(nowMinutes('Asia/Hebron', new Date('2026-12-06T08:40:00Z')), 10 * 60 + 40);
  assert.equal(hm(510), '08:30');
});
