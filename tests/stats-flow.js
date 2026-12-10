/* 主页 5 个统计卡：默认状态、计数、点击筛选的端到端测试（由 Electron --ui-test 执行） */
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const checks = [];
  const failures = [];
  const check = (name, cond, extra = {}) => {
    const ok = Boolean(cond);
    checks.push({ name, ok, ...extra });
    if (!ok) failures.push(name);
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const click = (el) => el && el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  const sectionTitle = () => ($('#section-title') || {}).textContent;
  const rows = () => $$('#content .record').length;
  const card = (view) => $(`#stats .stat[data-stat="${view}"]`);
  const navActive = () => ($('#nav .nav-item.active') || {}).dataset?.view || null;

  function addDays(ymd, days) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }

  try {
    const state = await window.api.getState();
    const today = state.computed.today;

    // 1. 首次加载默认在「全部项目」
    check('默认分区标题为全部项目', sectionTitle() === '全部项目', { actual: sectionTitle() });
    check('默认全部项目卡片选中', card('all') && card('all').classList.contains('active'));
    check('默认左侧全部项目高亮', navActive() === 'all', { actual: navActive() });

    // 2. 造 4 条测试数据：远期 1、7 天内 1、逾期 1、已完成 1
    const created = [];
    const seeds = [
      { title: '统计测试-远期', categoryId: 'contract', startDate: addDays(today, -10), dueDate: addDays(today, 30), advanceDays: 7, status: 'active' },
      { title: '统计测试-7天内', categoryId: 'contract', startDate: addDays(today, -5), dueDate: addDays(today, 3), advanceDays: 7, status: 'active' },
      { title: '统计测试-逾期', categoryId: 'vehicle', startDate: addDays(today, -30), dueDate: addDays(today, -3), advanceDays: 7, status: 'active' },
      { title: '统计测试-已完成', categoryId: 'contract', startDate: addDays(today, -40), dueDate: addDays(today, -10), advanceDays: 7, status: 'done' },
    ];
    for (const seed of seeds) {
      const saved = await window.api.saveRecord(seed);
      created.push(saved.id);
    }
    await sleep(900);

    // 3. 五个数字
    check('全部项目计数=4', $('#stat-all').textContent === '4', { actual: $('#stat-all').textContent });
    check('进行中项目计数=3', $('#stat-total').textContent === '3', { actual: $('#stat-total').textContent });
    check('7 天内到期计数=1', $('#stat-week').textContent === '1', { actual: $('#stat-week').textContent });
    check('已逾期计数=1', $('#stat-overdue').textContent === '1', { actual: $('#stat-overdue').textContent });
    check('已完成计数=1', $('#stat-done').textContent === '1', { actual: $('#stat-done').textContent });

    // 4. 逐个点击
    const cases = [
      { view: 'all', title: '全部项目', rows: 4, nav: 'all' },
      { view: 'active', title: '进行中项目', rows: 3, nav: null },
      { view: 'upcoming', title: '即将到期', rows: 1, nav: 'upcoming' },
      { view: 'overdue', title: '已逾期', rows: 1, nav: 'overdue' },
      { view: 'done', title: '已完成', rows: 1, nav: 'done' },
    ];
    for (const c of cases) {
      click(card(c.view));
      await sleep(150);
      check(`点击 ${c.view} 后标题`, sectionTitle() === c.title, { expected: c.title, actual: sectionTitle() });
      check(`点击 ${c.view} 后条数`, rows() === c.rows, { expected: c.rows, actual: rows() });
      check(`点击 ${c.view} 后卡片高亮`, card(c.view) && card(c.view).classList.contains('active'));
      check(`点击 ${c.view} 后 aria-pressed`, card(c.view) && card(c.view).getAttribute('aria-pressed') === 'true');
      check(`点击 ${c.view} 后左侧高亮`, navActive() === c.nav, { expected: c.nav, actual: navActive() });
    }

    // 5. 清理
    for (const id of created) {
      await window.api.deleteRecord(id);
    }
    await sleep(600);
    const remain = (await window.api.getState()).records.filter((r) => r.title.startsWith('统计测试-')).length;
    check('测试数据已清理', remain === 0, { remain });

    return { ok: failures.length === 0, failures, checks };
  } catch (err) {
    return { ok: false, checks, failures, error: String((err && err.stack) || err) };
  }
})();
