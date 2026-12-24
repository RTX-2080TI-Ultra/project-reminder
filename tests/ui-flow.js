/* 界面自动化流程测试：由 Electron 通过 --ui-test 执行，结果写到同目录 .result.json */
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const steps = [];
  const log = (name, extra = {}) => steps.push({ name, ...extra });
  const $ = (selector, root = document) => root.querySelector(selector);
  const click = (el) => el && el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  const setInput = (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const getState = () => window.api.getState();
  const findRecord = async (title) => (await getState()).records.find((r) => r.title === title);

  try {
    // 1. 新建项目
    click($('#new-record'));
    await sleep(400);
    log('open-form', { formVisible: Boolean($('#f-title')) });
    const defaultNormal = $('input[name="priority"]:checked').value === '0';
    click($('input[name="priority"][value="2"]'));
    setInput($('#f-title'), 'UI 测试项目');
    setInput($('#f-due'), '2099-01-15');
    click($('#f-cats [data-cat="vehicle"]'));
    await sleep(100);
    setInput($('#f-advance'), '5');
    await sleep(60);
    setInput($('#f-note'), '自动化测试创建');
    click($('#f-add-extra'));
    await sleep(150);
    const extraKey = $('[data-extra-key]');
    const extraVal = $('[data-extra-val]');
    if (extraKey) setInput(extraKey, '车牌号');
    if (extraVal) setInput(extraVal, '沪A·TEST');
    click($('#f-save'));
    await sleep(800);
    const created = await findRecord('UI 测试项目');
    log('created', {
      found: Boolean(created),
      categoryId: created && created.categoryId,
      advanceDays: created && created.advanceDays,
      extras: created ? created.extras.length : -1,
    });

    // 2. 列表里标记完成
    const row = created ? document.querySelector(`.record[data-id="${created.id}"]`) : null;
    log('row-rendered', { found: Boolean(row) });
    click(row);
    const details = $('.details');
    const detailOk = details && ['UI 测试项目', '沪A·TEST', '自动化测试创建', '提前 5 天'].every(text => details.textContent.includes(text));
    click($('.dialog [data-edit]'));
    const editOk = $('#f-title')?.value === created.title && $('input[name="priority"]:checked').value === '2';
    click($('.dialog [data-close]'));
    click($('[data-viewmode="cards"]'));
    click($('.rcard .detail-link'));
    const cardOk = $('.details h2')?.textContent === created.title;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    click($('[data-viewmode="list"]'));
    log('record-details', { detailOk, editOk, cardOk });
    const listRow = $('.record');
    if (listRow.querySelector('.check, [data-action="toggle"]')) throw new Error('项目行仍有完成按钮');
    listRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    click($('.menu button[data-m="toggle"]'));
    await sleep(700);
    const doneRecord = await findRecord('UI 测试项目');
    log('toggled-done', { status: doneRecord && doneRecord.status });
    click($('.record .row-menu-btn'));
    click($('.menu button[data-m="toggle"]'));
    await sleep(700);
    if ((await findRecord('UI 测试项目')).status !== 'active') throw new Error('菜单恢复进行中失败');

    // 3. 搜索过滤
    setInput($('#search'), 'UI 测试');
    await sleep(450);
    const visibleRows = document.querySelectorAll('.record').length;
    log('search-filter', { visibleRows });
    setInput($('#search'), '');
    await sleep(350);

    // 4. 菜单删除
    const row2 = created ? document.querySelector(`.record[data-id="${created.id}"]`) : null;
    if (row2) {
      click(row2.querySelector('.row-menu-btn'));
      await sleep(250);
      const delBtn = document.querySelector('.menu button[data-m="delete"]');
      log('menu-open', { found: Boolean(delBtn) });
      if (delBtn) click(delBtn);
      await sleep(320);
      const okBtn = document.querySelector('[data-ok]');
      log('confirm-open', { found: Boolean(okBtn) });
      if (okBtn) click(okBtn);
      await sleep(700);
    }
    const afterDelete = await findRecord('UI 测试项目');
    log('deleted', { gone: !afterDelete });

    // 5. 连续弹出的提示会各自消失（回归：以前只有最后一条会消失）
    click($('#new-record'));
    await sleep(400);
    setInput($('#f-title'), '');
    click($('#f-save'));
    await sleep(150);
    click($('#f-save'));
    await sleep(250);
    const countToasts = () =>
      Array.from(document.querySelectorAll('#toast-root .toast')).filter((node) =>
        node.textContent.includes('请填写项目名称')
      ).length;
    const toastsShown = countToasts();
    log('toast-stacked', { toastsShown });
    await sleep(3200);
    const toastsLeft = countToasts();
    log('toast-cleared', { toastsLeft });
    const closeBtn = $('.dialog [data-close]');
    if (closeBtn) click(closeBtn);
    await sleep(200);

    // 6. 分类右键菜单：改名（二次确认、重名拦截）、删除（项目归入未分类）、未分类固定最下
    const openCatMenu = (id) => {
      const item = document.querySelector(`#category-list .cat-item[data-id="${id}"]`);
      if (!item) return false;
      item.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160, view: window })
      );
      return true;
    };
    const lastCatId = () => {
      const items = Array.from(document.querySelectorAll('#category-list .cat-item'));
      return items.length ? items[items.length - 1].dataset.id : null;
    };

    click($('#add-category'));
    await sleep(400);
    setInput($('#c-name'), '测试分类A');
    click($('#c-save'));
    await sleep(700);
    let stateNow = await getState();
    const catA = stateNow.categories.find((c) => c.name === '测试分类A');
    const uncategorizedLastAfterCreate = lastCatId() === 'uncategorized';
    log('category-created', { found: Boolean(catA), uncategorizedLast: uncategorizedLastAfterCreate });

    // 在该分类下建一条项目，用于验证改名跟随与删除迁移
    click($('#new-record'));
    await sleep(400);
    setInput($('#f-title'), '分类测试项目');
    setInput($('#f-due'), '2099-02-01');
    click($(`#f-cats [data-cat="${catA.id}"]`));
    await sleep(120);
    click($('#f-save'));
    await sleep(800);
    const catRecord = await findRecord('分类测试项目');
    log('category-record-created', { found: Boolean(catRecord), categoryId: catRecord && catRecord.categoryId });

    const menuOpened = openCatMenu(catA.id);
    await sleep(250);
    const catMenu = $('.menu');
    const hasEditItem = Boolean(catMenu && catMenu.querySelector('[data-cm="edit"]'));
    const hasDeleteItem = Boolean(catMenu && catMenu.querySelector('[data-cm="delete"]'));
    log('category-menu', { menuOpened, hasEditItem, hasDeleteItem });

    click(catMenu.querySelector('[data-cm="edit"]'));
    await sleep(450);
    const nameInput = $('#c-name');
    const prefilled = Boolean(nameInput) && nameInput.value === '测试分类A';
    setInput(nameInput, '测试分类B');
    click($('#c-save'));
    await sleep(350);
    const renameConfirm = document.querySelector('[data-ok]');
    const renameConfirmShown = Boolean(renameConfirm);
    if (renameConfirm) click(renameConfirm);
    await sleep(800);
    stateNow = await getState();
    const catRenamed = stateNow.categories.find((c) => c.name === '测试分类B');
    const recordAfterRename = stateNow.records.find((r) => r.title === '分类测试项目');
    log('category-renamed', {
      prefilled,
      renameConfirmShown,
      found: Boolean(catRenamed),
      sameId: Boolean(catRenamed) && Boolean(catA) && catRenamed.id === catA.id,
      recordStillInCategory: Boolean(recordAfterRename) && recordAfterRename.categoryId === (catA && catA.id),
    });

    // 重名拦截：改成内置分类名应被拒绝
    openCatMenu(catA.id);
    await sleep(250);
    click($('.menu [data-cm="edit"]'));
    await sleep(450);
    setInput($('#c-name'), '合同文件');
    click($('#c-save'));
    await sleep(300);
    const duplicateToast = Array.from(document.querySelectorAll('#toast-root .toast')).some((node) =>
      node.textContent.includes('已存在同名分类')
    );
    const stillNamedB = (await getState()).categories.some((c) => c.name === '测试分类B');
    log('category-rename-duplicate', { duplicateToast, stillNamedB });
    const cancelDialog = $('.dialog [data-close]');
    if (cancelDialog) click(cancelDialog);
    await sleep(200);

    // 删除分类：二次确认 → 项目归入未分类
    openCatMenu(catA.id);
    await sleep(250);
    click($('.menu [data-cm="delete"]'));
    await sleep(350);
    const deleteConfirm = document.querySelector('[data-ok]');
    const deleteConfirmShown = Boolean(deleteConfirm);
    if (deleteConfirm) click(deleteConfirm);
    await sleep(800);
    stateNow = await getState();
    const categoryGone = !stateNow.categories.some((c) => c.id === (catA && catA.id));
    const movedRecord = stateNow.records.find((r) => r.title === '分类测试项目');
    const movedToUncategorized = Boolean(movedRecord) && movedRecord.categoryId === 'uncategorized';
    const uncategorizedLastAfterDelete = lastCatId() === 'uncategorized';
    log('category-deleted', { deleteConfirmShown, categoryGone, movedToUncategorized, uncategorizedLast: uncategorizedLastAfterDelete });

    // 内置分类：可改名但不可删除
    openCatMenu('contract');
    await sleep(250);
    const builtinEdit = $('.menu [data-cm="edit"]');
    const builtinDelete = $('.menu [data-cm="delete"]');
    const builtinMenu = {
      editEnabled: Boolean(builtinEdit) && !builtinEdit.disabled,
      deleteDisabled: Boolean(builtinDelete) && builtinDelete.disabled,
    };
    log('category-builtin-menu', builtinMenu);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await sleep(150);

    // 清理：删掉测试项目
    if (movedRecord) {
      const row = document.querySelector(`.record[data-id="${movedRecord.id}"] .row-menu-btn`);
      if (row) {
        click(row);
        await sleep(250);
        const delItem = document.querySelector('.menu button[data-m="delete"]');
        if (delItem) click(delItem);
        await sleep(320);
        const okItem = document.querySelector('[data-ok]');
        if (okItem) click(okItem);
        await sleep(600);
      }
    }
    const leftovers = await findRecord('分类测试项目');
    log('category-cleanup', { gone: !leftovers });

    // 7. 设置：提醒声音开关 + 更新日志查看
    click($('#open-settings'));
    await sleep(500);
    const mode = $('#s-popup-mode');
    const popupSwitch = $('[data-switch="popupEnabled"]');
    const intervalRect = $('#s-interval').getBoundingClientRect();
    const modeRect = mode.getBoundingClientRect();
    const aligned = modeRect.width > 0 && modeRect.left === intervalRect.left && modeRect.right === intervalRect.right;
    log('popup-alignment', { aligned, interval: intervalRect.toJSON(), mode: modeRect.toJSON() });
    const defaultGrouped = mode.value === 'category' && !mode.disabled;
    const launchOff = !$('[data-switch="autoLaunch"]').classList.contains('on');
    click(popupSwitch);
    const disabled = mode.disabled;
    click(popupSwitch);
    mode.value = 'all';
    mode.dispatchEvent(new Event('change'));
    await sleep(400);
    const all = !(await getState()).settings.popupByCategory;
    mode.value = 'category';
    mode.dispatchEvent(new Event('change'));
    await sleep(400);
    const popupModeOk = aligned && defaultGrouped && launchOff && disabled && !mode.disabled && all && (await getState()).settings.popupByCategory;
    log('popup-mode', { popupModeOk });
    const soundSwitch = document.querySelector('[data-switch="soundEnabled"]');
    const soundDefaultOn = Boolean(soundSwitch && soundSwitch.classList.contains('on'));
    if (soundSwitch) click(soundSwitch);
    await sleep(500);
    const soundOff = (await getState()).settings.soundEnabled === false;
    if (soundSwitch) click(soundSwitch);
    await sleep(500);
    const soundBackOn = (await getState()).settings.soundEnabled === true;
    log('settings-sound', { soundDefaultOn, soundOff, soundBackOn });

    click($('#s-changelog'));
    await sleep(800);
    const changelogEl = document.querySelector('.changelog');
    const changelogText = changelogEl ? changelogEl.textContent : '';
    const changelogHasVersion = changelogText.includes('V1.1.6');
    const changelogOk = changelogHasVersion && changelogText.includes('提醒声音');
    log('settings-changelog', { shown: Boolean(changelogEl), hasVersion: changelogHasVersion, changelogOk });

    const overlays = document.querySelectorAll('.overlay');
    if (overlays.length > 1) {
      const last = overlays[overlays.length - 1].querySelector('[data-close]');
      if (last) click(last);
      await sleep(250);
    }
    const closeSettingsBtn = document.querySelector('.dialog [data-close]');
    if (closeSettingsBtn) click(closeSettingsBtn);
    await sleep(250);

    // 8. 布局回归：scrollIntoView 不能把根文档滚偏、顶栏不能被标题栏遮住
    const layoutIds = [];
    for (let i = 0; i < 12; i += 1) {
      const saved = await window.api.saveRecord({
        title: `布局测试项目-${i + 1}`,
        categoryId: 'contract',
        dueDate: '2099-03-01',
        advanceDays: 7,
      });
      if (saved && saved.id) layoutIds.push(saved.id);
    }
    await sleep(700);
    const mainScroller = document.querySelector('#main-scroll');
    const layoutRecords = document.querySelectorAll('.record');
    const lastLayoutRecord = layoutRecords[layoutRecords.length - 1];
    let layoutOk = false;
    let layoutInfo = null;
    if (mainScroller && lastLayoutRecord) {
      lastLayoutRecord.scrollIntoView({ block: 'center', behavior: 'instant' });
      await sleep(400);
      const tbRect = document.querySelector('.toolbar').getBoundingClientRect();
      const titlebarRect = document.querySelector('.titlebar').getBoundingClientRect();
      layoutInfo = {
        mainScrolled: mainScroller.scrollTop > 0,
        docScroll: document.scrollingElement.scrollTop,
        toolbarTop: Math.round(tbRect.top),
        toolbarBottom: Math.round(tbRect.bottom),
        titlebarBottom: Math.round(titlebarRect.bottom),
      };
      layoutOk =
        layoutInfo.mainScrolled &&
        layoutInfo.docScroll === 0 &&
        tbRect.top >= titlebarRect.bottom - 0.5 &&
        tbRect.bottom <= window.innerHeight;
      mainScroller.scrollTop = 0;
    }
    log('layout-after-scroll', { layoutOk, ...(layoutInfo || {}) });
    for (const id of layoutIds) await window.api.deleteRecord(id);
    await sleep(600);

    const ok =
      Boolean(created) &&
      defaultNormal && created.priority === 2 &&
      detailOk && editOk && cardOk &&
      created.categoryId !== 'uncategorized' &&
      created.advanceDays === 5 &&
      created.extras.length === 1 &&
      doneRecord &&
      doneRecord.status === 'done' &&
      visibleRows === 1 &&
      !afterDelete &&
      toastsShown >= 2 &&
      toastsLeft === 0 &&
      Boolean(catA) &&
      uncategorizedLastAfterCreate &&
      Boolean(catRecord) &&
      hasEditItem &&
      hasDeleteItem &&
      prefilled &&
      renameConfirmShown &&
      Boolean(catRenamed) &&
      catRenamed.id === catA.id &&
      Boolean(recordAfterRename) &&
      recordAfterRename.categoryId === catA.id &&
      duplicateToast &&
      stillNamedB &&
      deleteConfirmShown &&
      categoryGone &&
      movedToUncategorized &&
      uncategorizedLastAfterDelete &&
      builtinMenu.editEnabled &&
      builtinMenu.deleteDisabled &&
      !leftovers &&
      popupModeOk &&
      soundDefaultOn &&
      soundOff &&
      soundBackOn &&
      changelogOk &&
      layoutOk;
    return { ok, steps };
  } catch (err) {
    return { ok: false, steps, error: String((err && err.stack) || err) };
  }
})();
