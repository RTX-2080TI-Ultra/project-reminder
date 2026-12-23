'use strict';

/**
 * 把提醒项组装成弹窗/系统通知用的展示数据。
 * 纯函数，不依赖 Electron，方便单测。
 *
 * 说明：`evaluate()` 产出的提醒项只有 { record, daysLeft, advanceDays, urgency }，
 * 不带分类对象；真实提醒必须按 record.categoryId 去 categories 里查，
 * 否则弹窗会全部显示成「未分类」。演示数据（preview）自带 category，优先使用。
 */
function toPopupPayload(items = [], categories = []) {
  const list = Array.isArray(categories) ? categories : [];
  return (items || []).map(({ record, category, daysLeft, urgency }) => {
    const resolved = category || list.find((c) => c && c.id === record.categoryId);
    return {
      id: record.id,
      priority: record.priority || 0,
      categoryId: resolved?.id || 'uncategorized',
      title: record.title,
      categoryName: resolved ? resolved.name : '未分类',
      categoryIcon: resolved ? resolved.icon : '📌',
      color: resolved ? resolved.color : '#8C93A3',
      dueDate: record.dueDate,
      daysLeft,
      urgency,
      note: record.note || '',
    };
  });
}

function groupPopupItems(items, categories) {
  const counts = new Map();
  let urgent = 0;
  for (const item of items) {
    counts.set(item.categoryId, (counts.get(item.categoryId) || 0) + 1);
    if (item.daysLeft <= 0) urgent++;
  }
  const groups = categories
    .filter((c) => counts.has(c.id))
    .sort((a, b) => (a.id === 'uncategorized') - (b.id === 'uncategorized'))
    .map(({ id, name, icon, color }) => ({ id, name, icon, color, count: counts.get(id) }));
  // 置顶行是同一批提醒的快捷入口，分类和标题都按原始项目计数。
  const pinned = items.filter(item => item.priority);
  return { groups, pinned, total: items.length, urgent };
}

module.exports = { toPopupPayload, groupPopupItems };
