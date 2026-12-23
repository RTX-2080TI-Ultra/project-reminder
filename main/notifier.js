'use strict';

const { BrowserWindow, Notification, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { notifiedToday } = require('./reminders');
const { toPopupPayload, groupPopupItems } = require('./popup-payload');

function lineOf({ record, daysLeft }) {
  if (daysLeft < 0) return `${record.title}：已逾期 ${Math.abs(daysLeft)} 天`;
  if (daysLeft === 0) return `${record.title}：今天到期`;
  return `${record.title}：还有 ${daysLeft} 天到期`;
}

class Notifier {
  constructor({ store, getMainWindow, showRecord, rootDir }) {
    this.store = store;
    this.getMainWindow = getMainWindow;
    this.showRecord = showRecord;
    this.rootDir = rootDir;
    this.popupWin = null;
    this.popupPayload = null;
    this.popupRaiseTimers = [];
    // 弹窗渲染进程就绪后主动索取数据，避免 ready-to-show 早于监听注册导致列表为空
    ipcMain.on('popup:ready', () => {
      if (this.popupWin && !this.popupWin.isDestroyed() && this.popupPayload) {
        this.popupWin.webContents.send('popup:data', this.popupPayload);
      }
    });
  }

  iconPath() {
    const p = path.join(this.rootDir, 'build', 'icon.png');
    return fs.existsSync(p) ? p : undefined;
  }

  toPayload(items) {
    const state = this.store && this.store.state;
    const categories = (state && state.categories) || [];
    return toPopupPayload(items, categories);
  }

  /**
   * 触发一次提醒。
   * - 弹窗卡片：所有进入提醒窗口的项目都展示（含提前提醒），每次检查都可再次弹出；
   * - 系统通知：同一批项目每天最多一次（手动强制检查时不受限），避免每小时刷屏。
   */
  notifyDue(items, { force = false } = {}) {
    if (!items || !items.length) return;
    const payload = this.toPayload(items);

    const toastItems = force ? items : items.filter((item) => !notifiedToday(item.record));
    if (toastItems.length) {
      const toastPayload = force ? payload : this.toPayload(toastItems);
      const title = toastPayload.length === 1 ? '到期提醒' : `${toastPayload.length} 个项目需要关注`;
      const body = toastPayload.slice(0, 4).map((p) => {
        if (p.daysLeft < 0) return `· ${p.categoryName}「${p.title}」已逾期 ${-p.daysLeft} 天`;
        if (p.daysLeft === 0) return `· ${p.categoryName}「${p.title}」今天到期`;
        return `· ${p.categoryName}「${p.title}」${p.daysLeft} 天后到期`;
      }).join('\n');
      const target = toastItems[0];
      this.showSystemNotification(title, body, () => this.openFirst(target));
    }

    if (this.store.state.settings.popupEnabled) {
      this.showPopup(payload);
    }
  }

  showSystemNotification(title, body, onClick) {
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({
        title,
        body,
        icon: this.iconPath(),
        silent: false,
        timeoutType: 'default',
      });
      n.on('click', () => {
        try {
          onClick && onClick();
        } catch (err) {
          console.error('[notifier] 点击通知处理失败:', err);
        }
      });
      n.show();
    } catch (err) {
      console.error('[notifier] 系统通知失败:', err);
    }
  }

  openFirst(item) {
    this.getMainWindow && this.getMainWindow();
    if (item && item.record) this.showRecord && this.showRecord(item.record.id);
  }

  /** 托盘/设置页"测试提醒" */
  preview() {
    const demoItems = [
      {
        record: {
          id: null,
          title: '示例：车辆保养（沪A·8F672）',
          dueDate: '2026-12-05',
          note: '看到这条说明提醒功能正常',
        },
        category: { id: 'vehicle', name: '车辆保养', icon: '🚗', color: '#22B07D' },
        daysLeft: -2,
        urgency: 'overdue',
      },
      {
        record: {
          id: null,
          title: '示例合同（测试提醒）',
          dueDate: '2026-12-10',
          note: '',
        },
        category: { id: 'contract', name: '合同文件', icon: '📄', color: '#5B7CFA' },
        daysLeft: 3,
        urgency: 'soon',
      },
    ];
    this.showSystemNotification('这是一条测试提醒', '车辆保养「示例」已逾期 2 天，合同还有 3 天到期', null);
    this.showPopup(this.toPayload(demoItems));
  }

  popupSize(count) {
    const height = Math.min(620, 184 + Math.max(1, count) * 88);
    return { width: 420, height };
  }

  positionPopup(win, width, height) {
    const display = screen.getPrimaryDisplay();
    const area = display.workArea;
    const x = Math.round(area.x + area.width - width - 18);
    const y = Math.round(area.y + area.height - height - 18);
    win.setPosition(Math.max(area.x, x), Math.max(area.y, y));
  }

  /**
   * 重新声明置顶。
   * 实测（Windows 10 22H2 + Electron 33）：窗口隐藏时设置的 alwaysOnTop 会被丢弃，
   * 且显示后也要用 'screen-saver' 层级才会真正写入 WS_EX_TOPMOST——
   * 同一窗口显示后用 'floating'（或省略 level）时 HWND 仍是 ex=0x0，用 'screen-saver' 才是 ex=0x8。
   * 因此每次 showInactive() 之后都要重新声明一次。
   */
  bringToFront() {
    const win = this.popupWin;
    if (!win || win.isDestroyed()) return;
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
    } catch (err) {
      console.error('[notifier] 设置弹窗置顶失败:', err);
    }
  }

  clearRaiseTimers() {
    for (const timer of this.popupRaiseTimers) clearTimeout(timer);
    this.popupRaiseTimers = [];
  }

  /** 弹窗出现时播放提示音（设置里关掉后完全不发信号，弹窗侧也不做音频处理） */
  playSound() {
    const win = this.popupWin;
    if (!win || win.isDestroyed()) return;
    const settings = (this.store && this.store.state && this.store.state.settings) || {};
    if (!settings.soundEnabled) return;
    try {
      win.webContents.send('popup:sound');
    } catch (err) {
      console.error('[notifier] 播放提示音失败:', err);
    }
  }

  /** 显示并置顶：先显示窗口，再声明 topmost，首帧后再补一次（DWM 可能重排 z 序） */
  showWithTopmost(win) {
    win.showInactive();
    this.bringToFront();
    this.clearRaiseTimers();
    this.popupRaiseTimers.push(setTimeout(() => this.bringToFront(), 250));
    this.popupRaiseTimers.push(setTimeout(() => this.bringToFront(), 1000));
  }

  showPopup(items) {
    const { settings, categories } = this.store.state;
    const payload = settings.popupByCategory ? groupPopupItems(items, categories) : items;
    this.popupPayload = payload;
    // 分类行高 58px，行间距 8px，其余空间留给标题、底栏和内边距。
    const { width, height } = payload.groups
      ? { width: 420, height: Math.min(620, 154 + payload.groups.length * 66 + payload.pinned.length * 68) }
      : this.popupSize(items.length);
    if (this.popupWin && !this.popupWin.isDestroyed()) {
      this.popupWin.setSize(width, height);
      this.positionPopup(this.popupWin, width, height);
      this.popupWin.webContents.send('popup:data', payload);
      this.showWithTopmost(this.popupWin);
      this.playSound();
      return;
    }
    this.popupWin = new BrowserWindow({
      width,
      height,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      alwaysOnTop: true,
      title: '项目提醒',
      webPreferences: {
        preload: path.join(this.rootDir, 'preload', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    this.popupWin.setAlwaysOnTop(true, 'screen-saver');
    this.popupErrors = [];
    this.popupWin.webContents.on('console-message', (_event, level, message, line, source) => {
      if (level >= 3) this.popupErrors.push(`${source}:${line} ${message}`);
    });
    this.popupWin.webContents.on('preload-error', (_event, preloadPath, error) => {
      this.popupErrors.push(`preload ${preloadPath}: ${error && error.message ? error.message : error}`);
    });
    this.popupWin.loadFile(path.join(this.rootDir, 'renderer', 'popup.html'));
    this.popupWin.once('ready-to-show', () => {
      if (!this.popupWin || this.popupWin.isDestroyed()) return;
      this.positionPopup(this.popupWin, width, height);
      this.popupWin.webContents.send('popup:data', payload);
      this.showWithTopmost(this.popupWin);
      this.playSound();
    });
    this.popupWin.on('show', () => this.bringToFront());
    this.popupWin.on('closed', () => {
      this.clearRaiseTimers();
      this.popupWin = null;
    });
  }

  closePopup() {
    this.clearRaiseTimers();
    if (this.popupWin && !this.popupWin.isDestroyed()) this.popupWin.close();
    this.popupWin = null;
  }

  refreshPopup() {
    if (!this.popupWin || this.popupWin.isDestroyed()) return;
    if (this.popupPayload) this.popupWin.webContents.send('popup:data', this.popupPayload);
  }
}

module.exports = { Notifier, lineOf };
