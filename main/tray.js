'use strict';

const { Menu, Tray, nativeImage, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function loadImage(rootDir, name) {
  const p = path.join(rootDir, 'build', name);
  if (!fs.existsSync(p)) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? nativeImage.createEmpty() : img;
}

/**
 * 托盘：关窗不退出，后台继续检查提醒。
 */
function createTray({ rootDir, showMain, checkNow, getAutoLaunch, setAutoLaunch, openDataDir, quit }) {
  const icon = loadImage(rootDir, 'tray.png');
  const tray = new Tray(icon.isEmpty() ? loadImage(rootDir, 'icon.png') : icon);
  tray.setToolTip('格远·事件提醒器');
  tray.on('click', () => showMain());
  tray.on('double-click', () => showMain());

  const buildMenu = () => {
    const autoLaunch = getAutoLaunch ? Boolean(getAutoLaunch()) : false;
    const menu = Menu.buildFromTemplate([
      { label: '打开格远·事件提醒器', click: () => showMain() },
      { label: '立即检查提醒', click: () => checkNow && checkNow() },
      { type: 'separator' },
      {
        label: '开机自动启动',
        type: 'checkbox',
        checked: autoLaunch,
        click: (item) => {
          setAutoLaunch && setAutoLaunch(Boolean(item.checked));
          buildMenu();
        },
      },
      { label: '打开数据目录', click: () => openDataDir && openDataDir() },
      { type: 'separator' },
      { label: `版本 ${app.getVersion()}`, enabled: false },
      { label: '退出', click: () => quit && quit() },
    ]);
    tray.setContextMenu(menu);
    return menu;
  };

  buildMenu();
  return { tray, refresh: buildMenu };
}

module.exports = { createTray };
