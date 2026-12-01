import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDay, MOVE } from '../src/engine/attendance.js';

// دوام 08:00–14:30 = 6.5 ساعة، سماحية تأخير 10 دقائق
const S = { start: '08:00', end: '14:30', toleranceMinutes: 10, weekdays: ['عمل', 'عمل', 'عمل', 'عمل', 'عمل', 'عطلة أسبوعية', 'عطلة أسبوعية'], leaveTypes: { 'إجازة سنوية': true } };
const day = (inT, depT, settings = S) => computeDay({ date: '2026-11-12', dayType: 'عمل', movements: [{ type: MOVE.IN, time: inT }, { type: MOVE.DEPART, time: depT }] }, settings);

test('بلا إعداد سماحية الخروج: انصراف قبل النهاية بدقيقتين يُحتسب نقصاً (كما في إكسل)', () => {
  assert.ok(Math.abs(day('08:00', '14:28').approvedHours - (6.5 - 2 / 60)) < 0.01);
});

test('سماحية الخروج 10: دقيقتان مبكراً تُعفيان كاملاً، و12 دقيقة تُحتسب كلها', () => {
  const s = { ...S, earlyToleranceMinutes: 10 };
  assert.equal(day('08:00', '14:28', s).approvedHours, 6.5);
  assert.equal(day('08:00', '14:20', s).approvedHours, 6.5);
  assert.ok(Math.abs(day('08:00', '14:18', s).approvedHours - (6.5 - 12 / 60)) < 0.01);
});

test('السماحيتان منفصلتان: تأخر 5 وخروج مبكر 5 يُعفيان معاً، وتأخر 12 يُحتسب كله', () => {
  const s = { ...S, earlyToleranceMinutes: 10 };
  assert.equal(day('08:05', '14:25', s).approvedHours, 6.5);
  assert.ok(Math.abs(day('08:12', '14:30', s).approvedHours - (6.5 - 12 / 60)) < 0.01);
});
