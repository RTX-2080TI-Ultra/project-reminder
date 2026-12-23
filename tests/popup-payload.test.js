'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { toPopupPayload, groupPopupItems } = require('../main/popup-payload');

const categories = [
  { id: 'contract', name: '合同文件', icon: '📄', color: '#5B7CFA' },
  { id: 'vehicle', name: '车辆保养', icon: '🚗', color: '#22B07D' },
  { id: 'cat-x', name: '保险', icon: '🛡️', color: '#F59E0B' },
  { id: 'uncategorized', name: '未分类', icon: '📌', color: '#8A94A6' },
];

function item(overrides = {}) {
  return {
    record: { id: 'r1', title: '采购合同', categoryId: 'contract', dueDate: '2026-12-20', note: '备注' },
    daysLeft: 3,
    urgency: 'soon',
    ...overrides,
  };
}

test('弹窗数据：提醒项不带 category 时按 record.categoryId 查分类', () => {
  const [p] = toPopupPayload([item()], categories);
  assert.equal(p.categoryName, '合同文件');
  assert.equal(p.categoryIcon, '📄');
  assert.equal(p.color, '#5B7CFA');
});

test('弹窗数据：能查到自定义分类', () => {
  const [p] = toPopupPayload(
    [item({ record: { id: 'r2', title: '车险续保', categoryId: 'cat-x', dueDate: '2026-12-21' } })],
    categories
  );
  assert.equal(p.categoryName, '保险');
  assert.equal(p.categoryIcon, '🛡️');
  assert.equal(p.color, '#F59E0B');
});

test('弹窗数据：项自带 category 时优先使用（演示数据路径）', () => {
  const explicit = { name: '演示分类', icon: '🎯', color: '#EC4899' };
  const [p] = toPopupPayload([item({ category: explicit })], categories);
  assert.equal(p.categoryName, '演示分类');
  assert.equal(p.categoryIcon, '🎯');
  assert.equal(p.color, '#EC4899');
});

test('弹窗数据：分类不存在或分类表为空时回落为未分类', () => {
  const unknown = item({ record: { id: 'r3', title: '孤儿项目', categoryId: 'gone', dueDate: '2026-12-22' } });
  const [a] = toPopupPayload([unknown], categories);
  assert.equal(a.categoryName, '未分类');
  assert.equal(a.categoryIcon, '📌');
  assert.equal(a.color, '#8C93A3');

  const [b] = toPopupPayload([item()], []);
  assert.equal(b.categoryName, '未分类');
  assert.equal(b.categoryIcon, '📌');
  assert.equal(b.color, '#8C93A3');
});

test('弹窗数据：透传 id/title/dueDate/daysLeft/urgency/note', () => {
  const [p] = toPopupPayload(
    [item({ record: { id: 'r9', title: '年度审计', categoryId: 'vehicle', dueDate: '2026-12-25', note: '带合同' }, daysLeft: -2, urgency: 'overdue' })],
    categories
  );
  assert.deepEqual(p, {
    id: 'r9',
    priority: 0,
    title: '年度审计',
    categoryId: 'vehicle',
    categoryName: '车辆保养',
    categoryIcon: '🚗',
    color: '#22B07D',
    dueDate: '2026-12-25',
    daysLeft: -2,
    urgency: 'overdue',
    note: '带合同',
  });
});

test('置顶项目仍参与分类汇总，标题和逾期数量不重复计算', () => {
  const items = toPopupPayload([
    item({ record: { id: 'a', categoryId: 'contract', priority: 1 } }),
    item({ record: { id: 'b', categoryId: 'vehicle', priority: 3 }, daysLeft: -1 }),
    item(),
  ], categories);
  const summary = groupPopupItems(items, categories);
  assert.deepEqual(summary.pinned.map(p => p.id), ['a', 'b']);
  assert.deepEqual(summary.groups.map(g => g.count), [2, 1]);
  assert.equal(summary.total, 3);
  assert.equal(summary.urgent, 1);
});

test('按提醒项目汇总，保留分类顺序、排除空分类、未分类置底', () => {
  const list = [categories[3], ...categories.slice(0, 3)];
  const items = ['missing', 'cat-x', 'contract', 'contract'].map((categoryId, i) =>
    item({ record: { id: String(i), categoryId }, daysLeft: i - 1 }));
  const result = groupPopupItems(toPopupPayload(items, list), list);
  assert.equal(result.total, 4);
  assert.equal(result.urgent, 2);
  assert.deepEqual(result.groups, [
    { ...categories[0], count: 2 },
    { ...categories[2], count: 1 },
    { ...categories[3], count: 1 },
  ]);
});
