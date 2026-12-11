'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store } = require('../main/store');
const { addDays, daysBetween, todayYMD } = require('../main/reminders');
const { buildPlan, displayWidth, insertAll } = require('../scripts/add-test-data');

function withTempStore(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-'));
  try {
    return fn(new Store(dir).init(), dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('测试数据：共 10 条，2 已完成 / 2 逾期 / 6 临近到期', () => {
  withTempStore((store) => {
    const plan = buildPlan(store);
    const today = todayYMD();
    assert.equal(plan.length, 10);

    const done = plan.filter((r) => r.status === 'done');
    const left = plan.filter((r) => r.status !== 'done').map((r) => daysBetween(today, r.dueDate));
    const overdue = left.filter((d) => d < 0);
    const soon = left.filter((d) => d >= 0);

    assert.equal(done.length, 2);
    assert.equal(overdue.length, 2);
    assert.equal(soon.length, 6);
    // 全部落在各自的提前提醒窗口内（否则不会出现在提醒弹窗里）
    for (const record of plan.filter((r) => r.status !== 'done')) {
      assert.ok(daysBetween(today, record.dueDate) <= record.advanceDays, `${record.title} 不在提醒窗口内`);
    }
  });
});

test('测试数据：字段合法且日期格式正确', () => {
  withTempStore((store) => {
    for (const record of buildPlan(store)) {
      assert.match(record.dueDate, /^\d{4}-\d{2}-\d{2}$/);
      if (record.startDate) {
        assert.match(record.startDate, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(record.startDate <= record.dueDate, `${record.title} 开始日期晚于到期日`);
      }
      assert.ok(record.advanceDays >= 0 && record.advanceDays <= 365);
      // 全新安装的内存状态里还没有“未分类”分类，它会由 normalizeState 在下次加载时补上
      assert.ok(
        record.categoryId === 'uncategorized' || store.state.categories.some((c) => c.id === record.categoryId),
        `${record.title} 的分类不存在`
      );
    }
  });
});

test('测试数据：写入后走 Store 校验，重复插入按标记去重', () => {
  withTempStore((store) => {
    const plan = buildPlan(store);
    const first = insertAll(store, plan, {});
    assert.equal(first.inserted.length, 10);
    assert.equal(first.skipped.length, 0);
    assert.equal(store.state.records.length, 10);
    assert.equal(store.state.records.filter((r) => r.status === 'done').length, 2);

    // 同名项目再插一次会被跳过，不会翻倍
    const second = insertAll(store, buildPlan(store), {});
    assert.equal(second.inserted.length, 0);
    assert.equal(second.skipped.length, 10);
    assert.equal(store.state.records.length, 10);
  });
});

test('测试数据：dry-run 不写盘、不改数据', () => {
  withTempStore((store) => {
    const result = insertAll(store, buildPlan(store), { dryRun: true });
    assert.equal(result.inserted.length, 10);
    assert.equal(store.state.records.length, 0);
  });
});

test('测试数据：中文按两列宽度对齐', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('中文'), 4);
  assert.equal(displayWidth('A中'), 3);
});

test('测试数据：到期日随运行日期滚动', () => {
  withTempStore((store) => {
    const plan = buildPlan(store);
    assert.equal(plan[2].dueDate, todayYMD());
    assert.equal(plan[0].dueDate, addDays(todayYMD(), -3));
    assert.equal(plan[9].dueDate, addDays(todayYMD(), -20));
  });
});
