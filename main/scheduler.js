'use strict';

const { evaluate } = require('./reminders');

/**
 * 定时检查引擎：按设置的间隔轮询，命中提醒条件时交给 notifier。
 * check() 同时被设置页"立即检查"和托盘菜单复用。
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

  check() {
    const state = this.store.state;
    const result = evaluate(state.records, state.settings, new Date());
    this.lastCheckAt = new Date();
    this.lastResult = result;
    if (result.toNotify.length) {
      // 先落盘"已提醒"状态，避免重复弹窗；再触发通知
      this.store.markNotified(result.toNotify);
      try {
        this.onDue(result.toNotify, result);
      } catch (err) {
        console.error('[scheduler] 通知失败:', err);
      }
    }
    return result;
  }
}

module.exports = { Scheduler };
