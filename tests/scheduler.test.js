'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Scheduler } = require('../main/scheduler');
const { addDays, todayYMD, shouldNotify } = require('../main/reminders');

function makeRecord(overrides = {}) {
  const today = todayYMD();
  return {
    id: overrides.id || 'r1',
    title: '测试项目',
    status: 'active',
    dueDate: addDays(today, 1),
    advanceDays: 7,
    reminder: { lastNotifiedOn: null, notifiedDueDate: null, acknowledgedFor: null, snoozeUntil: null },
    ...overrides,
  };
}

function makeStore(records, settings = {}) {
  const state = {
    records,
    settings: { defaultAdvanceDays: 7, repeatDaily: true, ...settings },
  };
  return {
    state,
    marked: [],
    markNotified(items) {
      const today = todayYMD();
      for (const item of items) {
        const record = state.records.find((r) => r.id === item.record.id);
        if (record) {
          record.reminder.lastNotifiedOn = today;
          record.reminder.notifiedDueDate = record.dueDate;
        }
        this.marked.push(item.record.id);
      }
    },
  };
}

function noop() {}

test('调度：未确认项目每轮检查都会再次提醒', () => {
  const record = makeRecord();
  const store = makeStore([record]);
  const notified = [];
  const scheduler = new Scheduler({ store, onDue: (items) => notified.push(items.map((i) => i.record.id)) });

  scheduler.check();
  scheduler.check();
  scheduler.checkNow();

  assert.equal(notified.length, 3);
  assert.deepEqual(notified, [['r1'], ['r1'], ['r1']]);
  assert.equal(store.marked.length, 3);
});

test('调度：关闭重复提醒时自动检查每天只提醒一次，手动检查仍强制', () => {
  const record = makeRecord();
  const store = makeStore([record], { repeatDaily: false });
  let dueCount = 0;
  const scheduler = new Scheduler({ store, onDue: () => { dueCount += 1; } });

  scheduler.check();
  scheduler.check();
  assert.equal(dueCount, 1);

  scheduler.checkNow();
  assert.equal(dueCount, 2);
});

test('调度：通知失败不写入已提醒状态，下一轮会重试', () => {
  const record = makeRecord();
  const store = makeStore([record]);
  let attempts = 0;
  const scheduler = new Scheduler({
    store,
    onDue: () => {
      attempts += 1;
      throw new Error('通知失败');
    },
  });

  const result = scheduler.check();
  assert.equal(attempts, 1);
  assert.equal(store.marked.length, 0);
  assert.deepEqual(result.notified, []);
  // 失败后资格仍在，下一轮仍会尝试
  assert.equal(shouldNotify(record, store.state.settings, new Date()), true);
});

test('调度：没有应提醒项目时不触发通知', () => {
  const farRecord = makeRecord({ id: 'far', dueDate: addDays(todayYMD(), 60), advanceDays: 7 });
  const doneRecord = makeRecord({ id: 'done', status: 'done' });
  const store = makeStore([farRecord, doneRecord]);
  let dueCount = 0;
  const scheduler = new Scheduler({ store, onDue: () => { dueCount += 1; } });

  const result = scheduler.check();
  assert.equal(dueCount, 0);
  assert.deepEqual(result.notified, []);
});

test('调度：已确认 / 稍后提醒的项目不会通知', () => {
  const acked = makeRecord({ id: 'acked', reminder: { acknowledgedFor: addDays(todayYMD(), 1) } });
  const snoozed = makeRecord({
    id: 'snoozed',
    reminder: { snoozeUntil: new Date(Date.now() + 3600000).toISOString() },
  });
  const store = makeStore([acked, snoozed]);
  let dueCount = 0;
  const scheduler = new Scheduler({ store, onDue: () => { dueCount += 1; } });

  const result = scheduler.checkNow();
  assert.equal(dueCount, 0);
  assert.deepEqual(result.notified, []);
});

test('调度：手动检查会带上当前提醒窗口内的所有项目', () => {
  const soon = makeRecord({ id: 'soon', dueDate: addDays(todayYMD(), 3) });
  const overdue = makeRecord({ id: 'overdue', dueDate: addDays(todayYMD(), -2) });
  const store = makeStore([soon, overdue]);
  let received = [];
  const scheduler = new Scheduler({ store, onDue: (items) => { received = items.map((i) => i.record.id); } });

  scheduler.checkNow();
  assert.deepEqual(received.sort(), ['overdue', 'soon']);
});

test('调度：稍后提醒只推迟自动检查，不写项目状态', () => {
  const record = makeRecord();
  const store = makeStore([record]);
  let dueCount = 0;
  const scheduler = new Scheduler({ store, onDue: () => { dueCount += 1; } });

  scheduler.snooze(60);
  assert.equal(scheduler.isSnoozed(), true);

  scheduler.check();
  scheduler.check();
  assert.equal(dueCount, 0);
  assert.equal(record.reminder.snoozeUntil, null);
  assert.equal(store.marked.length, 0);

  // 手动检查仍然提醒，且不取消这个计时
  scheduler.checkNow();
  assert.equal(dueCount, 1);
  assert.equal(scheduler.isSnoozed(), true);

  scheduler.stop();
});

test('调度：稍后提醒到期后会再自动检查一次', async () => {
  const record = makeRecord();
  const store = makeStore([record]);
  let dueCount = 0;
  const scheduler = new Scheduler({ store, onDue: () => { dueCount += 1; } });

  scheduler.snooze(0.002);
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(dueCount, 1);
  assert.equal(scheduler.isSnoozed(), false);
  scheduler.stop();
});
