'use strict';

const { evaluate, notifiedToday } = require('./reminders');

/**
 * 提醒调度引擎：
 * - 定时器按设置频率检查，未处理的项目会重复提醒；
 * - 关闭「按检查频率重复提醒」后，自动检查每天最多提醒一次；
 * - 手动检查（设置页 / 托盘「立即检查」）始终强制提醒；
 * - 「稍后提醒」只是把下一次自动检查推迟到 N 分钟后，不写任何项目状态；
 * - 只有通知成功后才写入“已提醒”状态，通知失败不会静默丢失。
 */
class Scheduler {
  constructor({ store, onDue }) {
    this.store = store;
    this.onDue = onDue;
    this.timer = null;
    this.lastCheckAt = null;
    this.lastResult = null;
    this.snoozeUntil = null;
    this.snoozeTimer = null;
  }

  start() {
    this.check();
    this.refresh();
  }

  refresh() {
    if (this.timer) clearInterval(this.timer);
    const minutes = Math.max(5, Number(this.store.state.settings.checkIntervalMinutes) || 60);
    this.timer = setInterval(() => this.check(), minutes * 60 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.clearSnooze();
  }

  /** 当前是否处于「稍后提醒」窗口内（只影响自动检查，不影响手动检查） */
  isSnoozed() {
    return Boolean(this.snoozeUntil && Date.now() < this.snoozeUntil);
  }

  clearSnooze() {
    if (this.snoozeTimer) clearTimeout(this.snoozeTimer);
    this.snoozeTimer = null;
    this.snoozeUntil = null;
  }

  /**
   * 稍后提醒：now + minutes 之后再做一次普通检查。
   * 不修改任何记录，也不写 snoozeUntil 到数据里；重复调用会把计时重置。
   */
  snooze(minutes = 60) {
    const span = Math.max(0, Number(minutes) || 60) * 60 * 1000;
    this.clearSnooze();
    this.snoozeUntil = Date.now() + span;
    this.snoozeTimer = setTimeout(() => {
      this.snoozeTimer = null;
      this.snoozeUntil = null;
      this.check();
    }, span);
    if (this.snoozeTimer.unref) this.snoozeTimer.unref();
    return this.snoozeUntil;
  }

  /** 手动“立即检查”：忽略当天去重与稍后提醒窗口，强制提醒所有未处理项目 */
  checkNow() {
    return this.check({ force: true });
  }

  check({ force = false } = {}) {
    const state = this.store.state;
    const now = new Date();
    const result = evaluate(state.records, state.settings, now);
    this.lastCheckAt = now;
    this.lastResult = result;

    // 稍后提醒窗口内不打扰；手动检查（force）不受影响
    if (!force && this.isSnoozed()) return { ...result, notified: [] };

    let items = result.toNotify;
    if (!force && state.settings.repeatDaily === false) {
      items = items.filter((item) => !notifiedToday(item.record, now));
    }
    if (!items.length) return { ...result, notified: [] };

    try {
      this.onDue(items, result);
    } catch (err) {
      console.error('[scheduler] 通知失败，保留待提醒状态:', err);
      return { ...result, notified: [] };
    }

    try {
      this.store.markNotified(items);
    } catch (err) {
      console.error('[scheduler] 记录提醒状态失败:', err);
    }
    return { ...result, notified: items };
  }
}

module.exports = { Scheduler };
