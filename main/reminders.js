'use strict';

/**
 * 纯函数提醒引擎：不依赖 Electron，可直接用 node --test 覆盖。
 * 所有日期均为本地语义的 'YYYY-MM-DD' 字符串，计算时统一转成 UTC 零点，
 * 避免时区/夏令时导致的天数误差。
 */

const DAY_MS = 86400000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isYMD(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function ymdToUTC(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function ymdFromUTC(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function todayYMD(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function addDays(ymd, days) {
  return ymdFromUTC(ymdToUTC(ymd) + days * DAY_MS);
}

/** 从 a 到 b 相差的天数（b 在后为正） */
function daysBetween(a, b) {
  return Math.round((ymdToUTC(b) - ymdToUTC(a)) / DAY_MS);
}

/** 加月份，日期超出目标月天数时收敛到月末（1/31 + 1 月 = 2/28 或 2/29） */
function addMonths(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad2(nm + 1)}-${pad2(Math.min(d, lastDay))}`;
}

function clampAdvance(value, fallback = 7) {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.max(0, Math.min(365, fallback));
  return Math.max(0, Math.min(365, Math.round(n)));
}

/** 依据提前天数给出紧急度：overdue / today / soon / normal */
function urgencyOf(daysLeft, advanceDays) {
  if (daysLeft < 0) return 'overdue';
  if (daysLeft === 0) return 'today';
  if (daysLeft <= clampAdvance(advanceDays)) return 'soon';
  return 'normal';
}

function advanceOf(record, settings) {
  const fallback = settings && Number.isFinite(Number(settings.defaultAdvanceDays))
    ? Number(settings.defaultAdvanceDays)
    : 7;
  return clampAdvance(record.advanceDays, fallback);
}

/**
 * 是否应当在本次检查中提醒（只判断“是否到期/是否该管”，不做当天去重）。
 * 规则：仅 active、有合法到期日、未对当前到期日确认过、未处于稍后提醒期、已进入提醒窗口（含逾期）。
 * “每天只提醒一次”的去重交给调度层（repeatDaily 开关）。
 */
function shouldNotify(record, settings, now = new Date()) {
  if (!record || record.status !== 'active') return false;
  if (!isYMD(record.dueDate)) return false;
  const rem = record.reminder || {};
  if (rem.acknowledgedFor === record.dueDate) return false;
  if (rem.snoozeUntil) {
    const until = Date.parse(rem.snoozeUntil);
    if (Number.isFinite(until) && until > now.getTime()) return false;
  }
  const daysLeft = daysBetween(todayYMD(now), record.dueDate);
  if (daysLeft > advanceOf(record, settings)) return false;
  return true;
}

/** 当天是否已经提醒过（供调度层做“每天最多一次”判断） */
function notifiedToday(record, now = new Date()) {
  const rem = record && record.reminder;
  return Boolean(rem && rem.lastNotifiedOn === todayYMD(now));
}

/**
 * 汇总当前所有记录的状态。
 * @returns {{today:string, items:Array, counts:Object, toNotify:Array}}
 */
function evaluate(records, settings = {}, now = new Date()) {
  const today = todayYMD(now);
  const items = [];
  const toNotify = [];
  const counts = { overdue: 0, today: 0, week: 0, month: 0, later: 0, done: 0 };

  for (const record of records || []) {
    if (!record) continue;
    if (record.status === 'done') {
      counts.done += 1;
      continue;
    }
    if (!isYMD(record.dueDate)) continue;
    const daysLeft = daysBetween(today, record.dueDate);
    const advanceDays = advanceOf(record, settings);
    const item = { record, daysLeft, advanceDays, urgency: urgencyOf(daysLeft, advanceDays) };
    items.push(item);
    if (daysLeft < 0) counts.overdue += 1;
    else if (daysLeft === 0) counts.today += 1;
    else if (daysLeft <= 7) counts.week += 1;
    else if (daysLeft <= 30) counts.month += 1;
    else counts.later += 1;
    if (shouldNotify(record, settings, now)) toNotify.push(item);
  }

  items.sort((a, b) => {
    if (a.record.dueDate !== b.record.dueDate) return a.record.dueDate < b.record.dueDate ? -1 : 1;
    return String(a.record.title).localeCompare(String(b.record.title), 'zh-CN');
  });
  // 仅对已进入提醒期的项目排序，正常等级 0 排在三级之后。
  toNotify.sort((a, b) => (a.record.priority || 4) - (b.record.priority || 4) || a.daysLeft - b.daysLeft);

  return { today, items, counts, toNotify };
}

/** 生成通知正文 */
function describeItem(item) {
  const t = item.record && item.record.title ? item.record.title : '未命名项目';
  if (item.daysLeft < 0) return `${t}（已逾期 ${Math.abs(item.daysLeft)} 天）`;
  if (item.daysLeft === 0) return `${t}（今天到期）`;
  if (item.daysLeft === 1) return `${t}（明天到期）`;
  return `${t}（还有 ${item.daysLeft} 天）`;
}

module.exports = {
  DAY_MS,
  addDays,
  addMonths,
  advanceOf,
  clampAdvance,
  daysBetween,
  describeItem,
  evaluate,
  isYMD,
  notifiedToday,
  shouldNotify,
  todayYMD,
  urgencyOf,
  ymdToUTC,
};
