'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../main/reminders');

const NOW = new Date(2026, 11, 7, 10, 30, 0); // 2026-12-07 10:30 本地时间

function rec(overrides = {}) {
  return {
    id: 'r1',
    title: '测试项目',
    status: 'active',
    dueDate: '2026-12-14',
    advanceDays: 7,
    reminder: {},
    ...overrides,
  };
}

const settings = { defaultAdvanceDays: 7, repeatDaily: true };

test('紧急等级不提前触发，进入提醒期后先按等级再按到期日排序', () => {
  const records = [
    ['普通', 0, 1], ['未到提醒期', 1, 8], ['三级', 3, 0], ['二级', 2, -1],
    ['一级临期', 1, 7], ['一级逾期', 1, -2], ['旧记录', undefined, -4],
  ].map(([title, priority, days]) => rec({ title, priority, dueDate: R.addDays('2026-12-07', days) }));
  const result = R.evaluate(records, settings, NOW);
  assert.deepEqual(result.toNotify.map(i => i.record.title),
    ['一级逾期', '一级临期', '二级', '三级', '旧记录', '普通']);
});

test('isYMD 校验真实日历日期', () => {
  assert.equal(R.isYMD('2026-12-07'), true);
  assert.equal(R.isYMD('2028-02-29'), true);
  assert.equal(R.isYMD('2026-02-29'), false);
  assert.equal(R.isYMD('2026-13-01'), false);
  assert.equal(R.isYMD('2026-1-1'), false);
  assert.equal(R.isYMD(''), false);
  assert.equal(R.isYMD(null), false);
});

test('addDays 跨月跨年正确', () => {
  assert.equal(R.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(R.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(R.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(R.addDays('2026-10-01', 0), '2026-10-01');
});

test('daysBetween 方向与边界正确', () => {
  assert.equal(R.daysBetween('2026-12-07', '2026-12-07'), 0);
  assert.equal(R.daysBetween('2026-12-07', '2026-12-14'), 7);
  assert.equal(R.daysBetween('2026-12-07', '2026-12-06'), -1);
  assert.equal(R.daysBetween('2026-12-31', '2027-01-01'), 1);
});

test('addMonths 月末自动收敛', () => {
  assert.equal(R.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(R.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(R.addMonths('2026-03-31', 12), '2027-03-31');
  assert.equal(R.addMonths('2026-11-30', 3), '2027-02-28');
  assert.equal(R.addMonths('2026-12-15', 6), '2027-06-15');
});

test('urgencyOf 分级', () => {
  assert.equal(R.urgencyOf(-2, 7), 'overdue');
  assert.equal(R.urgencyOf(0, 7), 'today');
  assert.equal(R.urgencyOf(7, 7), 'soon');
  assert.equal(R.urgencyOf(8, 7), 'normal');
});

test('shouldNotify：窗口边界（提前 7 天）', () => {
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-14' }), settings, NOW), true); // 恰好 7 天
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-15' }), settings, NOW), false); // 8 天
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-05' }), settings, NOW), true); // 已逾期
});

test('shouldNotify：已完成 / 已确认 / 稍后提醒', () => {
  assert.equal(R.shouldNotify(rec({ status: 'done' }), settings, NOW), false);
  assert.equal(
    R.shouldNotify(rec({ reminder: { acknowledgedFor: '2026-12-14' } }), settings, NOW),
    false,
  );
  // 到期日被修改后，旧的确认失效（新到期日仍在提醒窗口内）
  assert.equal(
    R.shouldNotify(rec({ dueDate: '2026-12-10', reminder: { acknowledgedFor: '2026-12-14' } }), settings, NOW),
    true,
  );
  const snoozed = rec({ reminder: { snoozeUntil: new Date(2026, 11, 7, 12, 0, 0).toISOString() } });
  assert.equal(R.shouldNotify(snoozed, settings, NOW), false);
  const expiredSnooze = rec({ reminder: { snoozeUntil: new Date(2026, 11, 7, 9, 0, 0).toISOString() } });
  assert.equal(R.shouldNotify(expiredSnooze, settings, NOW), true);
});

test('shouldNotify：当天已提醒过不影响提醒资格（去重由调度层负责）', () => {
  const notifiedToday = rec({ reminder: { lastNotifiedOn: '2026-12-07' } });
  assert.equal(R.shouldNotify(notifiedToday, settings, NOW), true);
  assert.equal(R.notifiedToday(notifiedToday, NOW), true);

  const onceOnly = { ...settings, repeatDaily: false };
  const notifiedBefore = rec({ reminder: { lastNotifiedOn: '2026-12-01', notifiedDueDate: '2026-12-14' } });
  assert.equal(R.shouldNotify(notifiedBefore, onceOnly, NOW), true);
  assert.equal(R.notifiedToday(notifiedBefore, NOW), false);
});

test('shouldNotify：已确认 / 稍候仍会阻止提醒', () => {
  assert.equal(R.shouldNotify(rec({ reminder: { acknowledgedFor: '2026-12-14' } }), settings, NOW), false);
  const snoozed = rec({ reminder: { snoozeUntil: new Date(2026, 11, 7, 12, 0, 0).toISOString() } });
  assert.equal(R.shouldNotify(snoozed, settings, NOW), false);
  const expired = rec({ reminder: { snoozeUntil: new Date(2026, 11, 7, 9, 0, 0).toISOString() } });
  assert.equal(R.shouldNotify(expired, settings, NOW), true);
});

test('shouldNotify：提前天数取自记录，缺省回退到设置', () => {
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-20', advanceDays: 20 }), settings, NOW), true);
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-20', advanceDays: undefined }), { ...settings, defaultAdvanceDays: 20 }, NOW), true);
  assert.equal(R.shouldNotify(rec({ dueDate: '2026-12-20', advanceDays: undefined }), settings, NOW), false);
});

test('evaluate 统计与分组', () => {
  const records = [
    rec({ id: 'a', dueDate: '2026-12-06' }),
    rec({ id: 'b', dueDate: '2026-12-07' }),
    rec({ id: 'c', dueDate: '2026-12-10' }),
    rec({ id: 'd', dueDate: '2026-12-27' }),
    rec({ id: 'e', dueDate: '2027-03-01' }),
    rec({ id: 'f', status: 'done', dueDate: '2026-12-01' }),
    rec({ id: 'g', dueDate: 'not-a-date' }),
  ];
  const result = R.evaluate(records, settings, NOW);
  assert.equal(result.today, '2026-12-07');
  assert.deepEqual(result.counts, { overdue: 1, today: 1, week: 1, month: 1, later: 1, done: 1 });
  assert.equal(result.items.length, 5);
  // 排序：按到期日升序
  assert.deepEqual(result.items.map((i) => i.record.id), ['a', 'b', 'c', 'd', 'e']);
  assert.ok(result.toNotify.length >= 2);
  assert.equal(result.toNotify[0].record.id, 'a');
});

test('describeItem 文案', () => {
  assert.equal(R.describeItem({ record: { title: 'A' }, daysLeft: -2 }), 'A（已逾期 2 天）');
  assert.equal(R.describeItem({ record: { title: 'B' }, daysLeft: 0 }), 'B（今天到期）');
  assert.equal(R.describeItem({ record: { title: 'C' }, daysLeft: 1 }), 'C（明天到期）');
  assert.equal(R.describeItem({ record: { title: 'D' }, daysLeft: 9 }), 'D（还有 9 天）');
});
