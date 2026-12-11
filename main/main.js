'use strict';

const { app, BrowserWindow, Menu, nativeTheme, powerMonitor, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { Store } = require('./store');
const { Scheduler } = require('./scheduler');
const { Notifier } = require('./notifier');
const { registerIpc } = require('./ipc');
const { createTray } = require('./tray');

const APP_ID = 'com.projectreminder.app';
app.setAppUserModelId(APP_ID);
// 内部名称继续保持“项目提醒器”，以免改变 userData 数据目录（%APPDATA%\项目提醒器）而丢失历史数据
app.setName('项目提醒器');
app.commandLine.appendSwitch('force-color-profile', 'srgb');

/** 读取 `--name` / `--name=value` 形式的启动参数 */
function argValue(name) {
  const prefix = `--${name}=`;
  for (let i = 1; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === `--${name}`) return true;
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return undefined;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 指定数据目录时，Chromium 缓存/用户数据也放到同一目录，便于便携运行与自动化测试
const DIR_OVERRIDE = (() => {
  const fromEnv = process.env.PR_DATA_DIR;
  const fromArg = argValue('data-dir');
  const dir = fromEnv || (typeof fromArg === 'string' ? fromArg : null);
  return dir ? path.resolve(dir) : null;
})();
if (DIR_OVERRIDE) {
  fs.mkdirSync(DIR_OVERRIDE, { recursive: true });
  app.setPath('userData', DIR_OVERRIDE);
}

let mainWindow = null;
let store = null;
let scheduler = null;
let notifier = null;
let trayApi = null;
let isQuitting = false;
let pendingFocusId = null;
let saveBoundsTimer = null;

// ---------------------------------------------------------------- 数据目录

function resolveDataDir() {
  const target = DIR_OVERRIDE || app.getPath('userData');
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function windowStatePath() {
  return path.join(store.dir, 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (raw && Number.isFinite(raw.width) && Number.isFinite(raw.height)) return raw;
  } catch (_) { /* 首次启动或文件损坏 */ }
  return { width: 1180, height: 780 };
}

function visibleBounds(state) {
  const width = Math.max(980, Math.min(2400, Number(state.width) || 1180));
  const height = Math.max(640, Math.min(1600, Number(state.height) || 780));
  const out = { width, height };
  if (Number.isFinite(state.x) && Number.isFinite(state.y)) {
    const displays = require('electron').screen ? require('electron').screen.getAllDisplays() : [];
    const visible = displays.some((d) => {
      const a = d.workArea;
      return state.x >= a.x - 40 && state.y >= a.y - 40 && state.x < a.x + a.width - 160 && state.y < a.y + a.height - 120;
    });
    if (visible) {
      out.x = Math.round(state.x);
      out.y = Math.round(state.y);
    }
  }
  return out;
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getNormalBounds ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  try {
    fs.writeFileSync(windowStatePath(), JSON.stringify(bounds, null, 2), 'utf8');
  } catch (err) {
    console.error('[window] 保存窗口位置失败:', err);
  }
}

function scheduleSaveBounds() {
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    saveWindowState();
  }, 400);
}

// ---------------------------------------------------------------- 主题

function resolvedTheme() {
  const pref = store ? store.state.settings.theme : 'system';
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function titleBarOverlay() {
  const dark = resolvedTheme() === 'dark';
  return dark
    ? { color: '#0E1116', symbolColor: '#E6EAF2' }
    : { color: '#F6F7FB', symbolColor: '#1F2430' };
}

function applyChrome() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.setTitleBarOverlay(titleBarOverlay());
  } catch (_) { /* 旧系统不支持时忽略 */ }
  mainWindow.setBackgroundColor(resolvedTheme() === 'dark' ? '#101318' : '#F3F5F9');
}

// ---------------------------------------------------------------- 窗口

function createWindow() {
  const saved = loadWindowState();
  const bounds = visibleBounds(saved);
  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: '格远·事件提醒',
    backgroundColor: resolvedTheme() === 'dark' ? '#101318' : '#F3F5F9',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    webPreferences: {
      preload: path.join(ROOT, 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  });

  mainWindow.loadFile(path.join(ROOT, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (!argValue('hidden')) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.on('resize', scheduleSaveBounds);
  mainWindow.on('move', scheduleSaveBounds);

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    scheduleSaveBounds();
    mainWindow.hide();
  });

  mainWindow.on('show', () => {
    if (pendingFocusId) {
      const id = pendingFocusId;
      pendingFocusId = null;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:focus-record', id);
      }, 120);
    }
  });

  attachAutomation(mainWindow);
  return mainWindow;
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function focusRecord(recordId) {
  pendingFocusId = recordId;
  showMain();
  if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('app:focus-record', recordId);
    pendingFocusId = null;
  }
}

// ---------------------------------------------------------------- 自动化（截图/冒烟）

function attachAutomation(win) {
  const shot = argValue('screenshot');
  const smoke = argValue('smoke');
  const uiTest = argValue('ui-test');
  const popupDiag = argValue('popup-diag');
  if (!shot && !smoke && !uiTest && !popupDiag) return;

  const errors = [];
  win.webContents.on('console-message', (_event, level, message, line, source) => {
    if (level >= 3) errors.push(`${source}:${line} ${message}`);
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    errors.push(`preload ${preloadPath}: ${error && error.message ? error.message : error}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    errors.push(`render-process-gone ${JSON.stringify(details)}`);
  });
  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    errors.push(`did-fail-load ${code} ${desc} ${url}`);
  });

  win.webContents.once('did-finish-load', async () => {
    win.showInactive();
    await wait(1800);
    if (typeof shot === 'string') {
      const view = argValue('view');
      const target = path.resolve(ROOT, shot);
      if (view === 'popup') {
        if (notifier && typeof notifier.preview === 'function') notifier.preview();
        await wait(1400);
        const popup = notifier && notifier.popupWin;
        if (popup && !popup.isDestroyed()) {
          const diag = await popup.webContents
            .executeJavaScript(
              `({ items: document.querySelectorAll('.pitem').length, hasApi: Boolean(window.api), loaded: Boolean(window.__popupLoaded), got: window.__popupGot, readySent: Boolean(window.__popupReadySent), title: (document.getElementById('popup-title')||{}).textContent })`,
              true
            )
            .catch((err) => ({ error: String(err) }));
          diag.popupErrors = (notifier && notifier.popupErrors) || [];
          fs.writeFileSync(`${target}.diag.json`, JSON.stringify(diag, null, 2), 'utf8');
        }
        const image =
          popup && !popup.isDestroyed()
            ? await popup.webContents.capturePage()
            : await win.webContents.capturePage();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, image.toPNG());
        console.log(`[screenshot] saved ${target}`);
        app.exit(0);
        return;
      }
      if (typeof view === 'string') {
        win.webContents.send('dev:open', view);
        await wait(900);
      }
      const image = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, image.toPNG());
      console.log(`[screenshot] saved ${target}`);
      app.exit(0);
      return;
    }
    if (popupDiag) {
      // 弹窗置顶自检：连续 3 轮「显示 → 读 isAlwaysOnTop → 关闭」，用于回归验证各机器是否真的置顶
      const target = path.resolve(ROOT, typeof popupDiag === 'string' ? popupDiag : '.tmp/popup-diag.json');
      const rounds = [];
      await wait(800);
      for (let i = 0; i < 3; i += 1) {
        notifier.preview();
        await wait(400);
        const popup = notifier.popupWin;
        const alive = Boolean(popup && !popup.isDestroyed());
        rounds.push({
          round: i + 1,
          created: alive,
          visible: alive && popup.isVisible(),
          topmost: alive && popup.isAlwaysOnTop(),
        });
        notifier.closePopup();
        await wait(200);
      }
      const data = {
        allTopmost: rounds.every((r) => r.topmost),
        rounds,
        platform: process.platform,
        electronVersion: process.versions.electron,
        os: `${os.release()} ${os.arch()}`,
        dataDir: store ? store.dir : null,
      };
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(data, null, 2), 'utf8');
      console.log(`[popup-diag] ${JSON.stringify(data)}`);
      app.exit(data.allTopmost ? 0 : 1);
      return;
    }
    if (typeof smoke === 'string') {
      const target = path.resolve(ROOT, smoke);
      const data = {
        ok: errors.length === 0,
        errors,
        records: store ? store.state.records.length : -1,
        categories: store ? store.state.categories.length : -1,
        title: win.getTitle(),
      };
      fs.writeFileSync(target, JSON.stringify(data, null, 2), 'utf8');
      console.log(`[smoke] ${JSON.stringify(data)}`);
      app.exit(errors.length ? 1 : 0);
      return;
    }
    if (typeof uiTest === 'string') {
      const scriptPath = path.resolve(ROOT, uiTest);
      const resultPath = `${scriptPath}.result.json`;
      const outcome = { ok: false, errors };
      try {
        const script = fs.readFileSync(scriptPath, 'utf8');
        outcome.result = await win.webContents.executeJavaScript(script, true);
        outcome.ok = errors.length === 0 && Boolean(outcome.result && outcome.result.ok !== false);
      } catch (err) {
        outcome.error = String((err && err.stack) || err);
      }
      fs.writeFileSync(resultPath, JSON.stringify(outcome, null, 2), 'utf8');
      app.exit(outcome.ok ? 0 : 1);
    }
  });
}

// ---------------------------------------------------------------- 设置联动

function applyAutoLaunch(enabled) {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: enabled ? ['--hidden'] : [],
    });
  } catch (err) {
    console.error('[autolaunch] 设置失败:', err);
  }
}

function autoLaunchEnabled() {
  if (!app.isPackaged) return store ? Boolean(store.state.settings.autoLaunch) : false;
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch (_) {
    return store ? Boolean(store.state.settings.autoLaunch) : false;
  }
}

function handleSettingsChanged(settings) {
  if (scheduler) scheduler.refresh();
  applyChrome();
  applyAutoLaunch(settings.autoLaunch);
  if (trayApi) trayApi.refresh();
  if (notifier) notifier.refreshPopup();
}

// ---------------------------------------------------------------- 启动

async function bootstrap() {
  const dataDir = resolveDataDir();
  store = new Store(dataDir);
  store.init();

  const themeArg = argValue('theme');
  if (themeArg === 'dark' || themeArg === 'light') store.state.settings.theme = themeArg;

  notifier = new Notifier({
    store,
    getMainWindow: showMain,
    showRecord: focusRecord,
    rootDir: ROOT,
  });

  scheduler = new Scheduler({
    store,
    onDue: (items) => notifier.notifyDue(items),
  });

  Menu.setApplicationMenu(null);
  createWindow();

  registerIpc({
    store,
    getMainWindow: () => mainWindow,
    notifier,
    scheduler,
    showMain,
    onSettingsChanged: handleSettingsChanged,
  });

  trayApi = createTray({
    rootDir: ROOT,
    showMain,
    checkNow: () => scheduler.checkNow(),
    getAutoLaunch: autoLaunchEnabled,
    setAutoLaunch: (enabled) => {
      store.updateSettings({ autoLaunch: enabled });
      applyAutoLaunch(enabled);
      if (trayApi) trayApi.refresh();
    },
    openDataDir: () => shell.openPath(store.dir),
    quit: () => {
      isQuitting = true;
      app.quit();
    },
  });

  applyChrome();
  applyAutoLaunch(store.state.settings.autoLaunch);
  nativeTheme.on('updated', applyChrome);

  powerMonitor.on('resume', () => {
    setTimeout(() => scheduler.check(), 5000);
  });

  // 等界面加载完再检查一次，避免弹窗抢在窗口之前
  setTimeout(() => {
    try {
      scheduler.start();
    } catch (err) {
      console.error('[scheduler] 启动失败:', err);
    }
  }, 2500);
}

function start() {
  const singleInstance = !argValue('screenshot') && !argValue('smoke') && !argValue('popup-diag');
  if (singleInstance && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => showMain());
  app.on('window-all-closed', () => {
    // 常驻托盘，不退出
  });
  app.on('before-quit', () => {
    isQuitting = true;
    if (scheduler) scheduler.stop();
    saveWindowState();
  });

  app.whenReady()
    .then(bootstrap)
    .catch((err) => {
      console.error('[main] 启动失败:', err);
      app.exit(1);
    });
}

process.on('uncaughtException', (err) => {
  console.error('[main] 未捕获异常:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[main] 未处理的 Promise 拒绝:', err);
});

start();
