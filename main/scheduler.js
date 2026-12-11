'use strict';

const { evaluate, notifiedToday } = require('./reminders');

/**
 * 提醒调度引擎：
 * - 定时器按设置频率检查，未处理的项目会重复提醒；
 * - 关闭「按检查频率重复提醒」后，自动检查每天最多提醒一次；
 * - 手动检查（设置页 / 托盘「立即检查」）始终强制提醒；
 * - 只有通知成功后才写入“已提醒”状态，通知失败不会静默丢失。
 */
class Scheduler {
  constructor({ store, onDue }) {
    this.store = store;
    this.onDue = onDue;
    this.timer = null;
    this.lastCheckAt = null;
    this.lastResult = null;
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
  }

  /** 手动“立即检查”：忽略当天去重，强制提醒所有未处理项目 */
  checkNow() {
    return this.check({ force: true });
  }

  check({ force = false } = {}) {
    const state = this.store.state;
    const now = new Date();
    const result = evaluate(state.records, state.settings, now);
    this.lastCheckAt = now;
    this.lastResult = result;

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
