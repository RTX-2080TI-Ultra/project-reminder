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
    if (row) click(row.querySelector('.check'));
    await sleep(700);
    const doneRecord = await findRecord('UI 测试项目');
    log('toggled-done', { status: doneRecord && doneRecord.status });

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

    const ok =
      Boolean(created) &&
      created.categoryId !== 'uncategorized' &&
      created.advanceDays === 5 &&
      created.extras.length === 1 &&
      doneRecord &&
      doneRecord.status === 'done' &&
      visibleRows === 1 &&
      !afterDelete &&
      toastsShown >= 2 &&
      toastsLeft === 0;
    return { ok, steps };
  } catch (err) {
    return { ok: false, steps, error: String((err && err.stack) || err) };
  }
})();
