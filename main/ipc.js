'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { evaluate, todayYMD } = require('./reminders');

const ROOT = path.join(__dirname, '..');

/**
 * 更新日志的位置：绿色版/开发环境在 app 根目录（asar 内也能读），
 * NSIS 安装版由 extraFiles 放到 exe 同级目录，两边都试一遍。
 */
function changelogCandidates() {
  return [
    path.join(ROOT, '更新日志.txt'),
    path.join(path.dirname(process.execPath), '更新日志.txt'),
  ];
}

function readChangelog() {
  for (const file of changelogCandidates()) {
    try {
      if (!fs.existsSync(file)) continue;
      return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    } catch (_) {
      /* 换下一个位置再试 */
    }
  }
  throw new Error('未找到更新日志文件（更新日志.txt）');
}

function toCsv(state) {
  const catName = new Map(state.categories.map((c) => [c.id, c.name]));
  const header = ['名称', '分类', '开始日期', '到期日期', '提前提醒天数', '状态', '备注', '自定义信息'];
  const escape = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [header.map(escape).join(',')];
  for (const r of state.records) {
    lines.push([
      r.title,
      catName.get(r.categoryId) || '未分类',
      r.startDate || '',
      r.dueDate,
      r.advanceDays,
      r.status === 'done' ? '已完成' : '进行中',
      r.note || '',
      (r.extras || []).map((e) => `${e.key}：${e.value}`).join('；'),
    ].map(escape).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * 注册所有 IPC。统一返回 { ok, data } / { ok, error }，
 * 渲染进程侧由 api.js 解包，避免 Electron 包装过的错误信息。
 */
function registerIpc(ctx) {
  const { store, getMainWindow, notifier, onSettingsChanged, scheduler } = ctx;

  const sendAll = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
  };

  const computed = () => {
    const state = store.state;
    const result = evaluate(state.records, state.settings, new Date());
    return {
      today: result.today,
      counts: result.counts,
      items: result.items.map((i) => ({ id: i.record.id, daysLeft: i.daysLeft, urgency: i.urgency })),
      dueIds: result.toNotify.map((i) => i.record.id),
    };
  };

  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        const data = await fn(event, ...args);
        return { ok: true, data };
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        console.error(`[ipc] ${channel} 失败:`, message);
        return { ok: false, error: message };
      }
    });
  };

  handle('app:get-state', () => ({ ...store.getState(), computed: computed(), version: app.getVersion() }));

  handle('record:save', (_e, payload) => {
    const saved = store.saveRecord(payload || {});
    onSettingsChanged && onSettingsChanged(store.state.settings);
    return saved;
  });
  handle('record:delete', (_e, id) => store.deleteRecord(id));
  handle('record:status', (_e, id, status) => store.setStatus(id, status));
  handle('record:renew', (_e, id, months) => store.renewRecord(id, months));
  handle('record:ack', (_e, ids) => store.acknowledge(Array.isArray(ids) ? ids : []));
  handle('record:snooze', (_e, ids, minutes) => store.snooze(Array.isArray(ids) ? ids : [], minutes));

  handle('category:save', (_e, payload) => store.saveCategory(payload || {}));
  handle('category:delete', (_e, id) => store.deleteCategory(id));

  handle('settings:update', (_e, patch) => {
    const settings = store.updateSettings(patch || {});
    onSettingsChanged && onSettingsChanged(settings);
    return settings;
  });

  handle('data:export', async (_e, format) => {
    const win = getMainWindow();
    const stamp = todayYMD();
    const isCsv = format === 'csv';
    const result = await dialog.showSaveDialog(win, {
      title: '导出数据',
      defaultPath: isCsv ? `项目提醒-${stamp}.csv` : `项目提醒-备份-${stamp}.json`,
      filters: isCsv ? [{ name: 'CSV 表格', extensions: ['csv'] }] : [{ name: 'JSON 备份', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const content = isCsv ? toCsv(store.getState()) : JSON.stringify(store.exportPayload(), null, 2);
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { canceled: false, path: result.filePath };
  });

  handle('data:import', async (_e, mode) => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win, {
      title: '导入数据',
      filters: [{ name: 'JSON 备份', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const raw = fs.readFileSync(result.filePaths[0], 'utf8');
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (_) {
      throw new Error('文件不是有效的 JSON');
    }
    const summary = store.importPayload(payload, mode === 'replace' ? 'replace' : 'merge');
    return { canceled: false, ...summary };
  });

  handle('data:open-dir', async () => {
    const err = await shell.openPath(store.dir);
    if (err) throw new Error(`无法打开数据目录：${err}`);
    return store.dir;
  });

  handle('attachment:pick', async () => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win, {
      title: '选择附件',
      properties: ['openFile', 'multiSelections'],
    });
    if (result.canceled) return [];
    return result.filePaths.slice(0, 10).map((p) => {
      let size = 0;
      try {
        size = fs.statSync(p).size;
      } catch (_) { /* ignore */ }
      return { name: path.basename(p), sourcePath: p, size };
    });
  });

  handle('attachment:open', async (_e, relPath) => {
    const abs = store.resolveAttachment(relPath);
    if (!fs.existsSync(abs)) throw new Error('附件已移动或删除');
    const err = await shell.openPath(abs);
    if (err) throw new Error(`无法打开附件：${err}`);
    return true;
  });

  handle('reminder:test', () => {
    notifier.preview();
    return true;
  });

  handle('app:refresh-now', () => {
    const result = scheduler.checkNow();
    return { count: (result.notified || []).length };
  });

  handle('app:open-manual', async () => {
    const dir = app.isPackaged ? path.dirname(process.execPath) : path.join(ROOT, 'docs');
    const file = path.join(dir, '格远·事件提醒-使用说明.html');
    if (!fs.existsSync(file)) throw new Error('未找到使用说明文件（格远·事件提醒-使用说明.html）');
    const error = await shell.openPath(file);
    if (error) throw new Error('无法打开使用说明，请检查默认浏览器设置');
  });
  handle('app:get-changelog', () => readChangelog());

  ipcMain.on('popup:action', (_e, payload) => {
    const { type, ids } = payload || {};
    // 稍后提醒只在调度层推迟下一次自动检查，不改任何项目状态
    if (type === 'snooze' && scheduler) scheduler.snooze(60);
    if (type === 'open-category') {
      const id = store.state.categories.some((c) => c.id === payload.categoryId) ? payload.categoryId : null;
      ctx.showMain();
      sendAll('app:focus-category', id);
    }
    if (type === 'open') {
      const id = ids && ids[0];
      ctx.showMain();
      if (id) setTimeout(() => sendAll('app:focus-record', id), 250);
    }
  });

  store.onChange(() => sendAll('state:changed', null));
}

module.exports = { registerIpc, toCsv };
