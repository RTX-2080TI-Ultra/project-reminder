/* 格远·事件提醒器 · 界面逻辑 */
'use strict';

import {
  $, $$, esc, todayYMD, daysLeftOf, fmtDateLong, fmtDateShort, fmtDateWithWeekday,
  relativeText, urgencyOf, URGENCY_LABEL, URGENCY_PILL, fmtBytes, pad2,
  toast, toastError, openModal, confirmDialog, promptText, parseYMD,
  EMOJI_PRESETS, COLOR_PRESETS,
} from './utils.js';

const api = window.api;

const app = {
  state: null,
  computed: null,
  appVersion: '',
  dataDir: '',
  filter: { view: 'all', categoryId: null, search: '', sort: 'due', mode: 'list' },
  menuEl: null,
};

const VIEW_TITLES = {
  all: '全部项目',
  active: '进行中项目',
  upcoming: '即将到期',
  overdue: '已逾期',
  done: '已完成',
};

/* ------------------------------------------------------------ 数据 */

async function refresh() {
  const data = await api.getState();
  app.state = { settings: data.settings, categories: data.categories, records: data.records, recovered: data.recovered };
  app.computed = data.computed;
  app.appVersion = data.version || '';
  app.dataDir = data.dataDir || '';
  applyTheme();
  renderAll();
  if (data.recovered) {
    toast('检测到数据文件损坏，已自动修复并备份原文件', 'err', 5000);
  }
}

function applyTheme() {
  const pref = (app.state && app.state.settings.theme) || 'system';
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

function catById(id) {
  return (app.state && app.state.categories.find((c) => c.id === id)) || null;
}

function catName(id) {
  const c = catById(id);
  return c ? c.name : '未分类';
}

function catColor(id) {
  const c = catById(id);
  return c ? c.color : '#8b93a8';
}

function catIcon(id) {
  const c = catById(id);
  return c ? c.icon : '📌';
}

function daysLeftOfRecord(record) {
  return daysLeftOf(record.dueDate, app.computed.today);
}

function activeRecords() {
  return app.state.records.filter((r) => r.status !== 'done');
}

/* ------------------------------------------------------------ 过滤与排序 */

function filteredRecords() {
  const { view, categoryId, search, sort } = app.filter;
  const today = app.computed.today;
  let list = app.state.records.slice();

  if (view === 'done') {
    list = list.filter((r) => r.status === 'done');
  } else if (view === 'active') {
    list = list.filter((r) => r.status !== 'done');
  } else if (view === 'upcoming') {
    list = list.filter((r) => r.status !== 'done' && (() => {
      const d = daysLeftOf(r.dueDate, today);
      return d != null && d >= 0 && d <= 7;
    })());
  } else if (view === 'overdue') {
    list = list.filter((r) => r.status !== 'done' && (() => {
      const d = daysLeftOf(r.dueDate, today);
      return d != null && d < 0;
    })());
  }

  if (categoryId) list = list.filter((r) => r.categoryId === categoryId);

  const keyword = search.trim().toLowerCase();
  if (keyword) {
    list = list.filter((r) => {
      const haystack = [r.title, r.note, catName(r.categoryId), ...(r.extras || []).map((e) => `${e.key} ${e.value}`)]
        .join(' ')
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }

  const byDue = (a, b) => {
    const da = daysLeftOf(a.dueDate, today);
    const db = daysLeftOf(b.dueDate, today);
    if (da == null) return 1;
    if (db == null) return -1;
    if (da !== db) return da - db;
    return String(a.title).localeCompare(String(b.title), 'zh-CN');
  };

  if (sort === 'due') list.sort(byDue);
  else if (sort === 'title') list.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-CN'));
  else list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // 稳定排序保留同级内用户选择的顺序，正常等级 0 最后。
  list.sort((a, b) => (a.priority || 4) - (b.priority || 4));

  // “全部”视图里已完成的排在最后
  if (view === 'all') {
    list = list.filter((r) => r.status !== 'done').concat(list.filter((r) => r.status === 'done'));
  }

  return list;
}

/* ------------------------------------------------------------ 渲染 */

function renderAll() {
  const today = app.computed.today;
  const d = parseYMD(today);
  $('#today-label').textContent = d
    ? `今日 ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]}`
    : '';

  renderCounts();
  renderCategories();
  renderStats();
  renderSectionHead();
  renderContent();
  $$('#nav .nav-item').forEach((el) => {
    el.classList.toggle('active', app.filter.view === el.dataset.view && !app.filter.categoryId);
  });
  $$('#category-list .cat-item').forEach((el) => {
    el.classList.toggle('active', app.filter.categoryId === el.dataset.id);
  });
}

function renderCounts() {
  const active = activeRecords();
  const today = app.computed.today;
  const overdue = active.filter((r) => {
    const d = daysLeftOf(r.dueDate, today);
    return d != null && d < 0;
  }).length;
  const upcoming = active.filter((r) => {
    const d = daysLeftOf(r.dueDate, today);
    return d != null && d >= 0 && d <= 7;
  }).length;
  const done = app.state.records.length - active.length;
  $('#count-all').textContent = String(app.state.records.length);
  $('#count-upcoming').textContent = String(upcoming);
  $('#count-overdue').textContent = String(overdue);
  $('#count-done').textContent = String(done);
}

function renderCategories() {
  const list = $('#category-list');
  const active = activeRecords();
  const today = app.computed.today;
  // 「未分类」是兜底分类，始终排在最下方；其它分类保持原有相对顺序
  const ordered = app.state.categories
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.id === 'uncategorized') - (b.c.id === 'uncategorized') || a.i - b.i)
    .map((x) => x.c);
  list.innerHTML = ordered
    .map((c) => {
      const records = active.filter((r) => r.categoryId === c.id);
      const alert = records.filter((r) => {
        const d = daysLeftOf(r.dueDate, today);
        return d != null && d <= (r.advanceDays || 7);
      }).length;
      return `
        <button class="cat-item" data-id="${esc(c.id)}" style="--c:${esc(c.color)}">
          <span class="cat-dot" style="--c:${esc(c.color)}">${esc(c.icon || '📁')}</span>
          <span class="cat-name">${esc(c.name)}</span>
          <span class="nav-count" ${alert ? 'style="color:var(--danger);border-color:color-mix(in srgb,var(--danger) 30%,transparent)"' : ''}>${records.length}</span>
        </button>`;
    })
    .join('');
}

function renderStats() {
  const total = app.state.records.length;
  const active = activeRecords();
  const today = app.computed.today;
  const week = active.filter((r) => {
    const d = daysLeftOf(r.dueDate, today);
    return d != null && d >= 0 && d <= 7;
  }).length;
  const overdue = active.filter((r) => {
    const d = daysLeftOf(r.dueDate, today);
    return d != null && d < 0;
  }).length;
  const done = total - active.length;
  $('#stat-all').textContent = String(total);
  $('#stat-all-foot').textContent = `含已完成 ${done} 项`;
  $('#stat-total').textContent = String(active.length);
  $('#stat-total-foot').textContent = `共 ${total} 项 · 已完成 ${done} 项`;
  $('#stat-week').textContent = String(week);
  $('#stat-overdue').textContent = String(overdue);
  $('#stat-done').textContent = String(done);
  $('#stat-done-foot').textContent = `完成率 ${total ? Math.round((done / total) * 100) : 0}%`;

  const currentView = app.filter.view;
  const hasCategory = Boolean(app.filter.categoryId);
  $$('#stats .stat').forEach((el) => {
    const on = !hasCategory && el.dataset.stat === currentView;
    el.classList.toggle('active', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function renderSectionHead() {
  const title = app.filter.categoryId
    ? `分类：${catName(app.filter.categoryId)}`
    : VIEW_TITLES[app.filter.view] || '全部项目';
  $('#section-title').textContent = title;
  const list = filteredRecords();
  const sortLabel = { due: '按到期日', created: '按创建时间', title: '按名称' }[app.filter.sort] || '';
  $('#section-sub').textContent = `共 ${list.length} 项${app.filter.search ? ` · 搜索“${app.filter.search}”` : ''} · ${sortLabel}`;
}

function dueBarPercent(record) {
  const today = app.computed.today;
  const advance = Math.max(1, Number(record.advanceDays) || 7);
  const left = daysLeftOf(record.dueDate, today);
  if (left == null) return 0;
  if (left < 0) return 100;
  if (record.startDate && record.startDate < record.dueDate) {
    const total = daysLeftOf(record.dueDate, record.startDate);
    const elapsed = daysLeftOf(today, record.startDate);
    if (total && total > 0) return Math.max(4, Math.min(100, Math.round(((elapsed || 0) / total) * 100)));
  }
  return Math.max(4, Math.min(100, Math.round((1 - left / advance) * 100)));
}

function priorityBadge(priority) {
  return priority ? `<span class="priority level-${priority}" title="紧急等级">${priority}级</span>` : '';
}

function recordRowHtml(record) {
  const today = app.computed.today;
  const left = daysLeftOf(record.dueDate, today);
  const urgency = urgencyOf(left, record.advanceDays);
  const color = catColor(record.categoryId);
  const done = record.status === 'done';
  const attachCount = (record.attachments || []).length;
  const extrasText = (record.extras || []).filter((e) => e.key || e.value).map((e) => `${e.key}：${e.value}`).join('  ');
  const pillText = done ? '已完成' : relativeText(left);
  const pillClass = done ? 'muted' : URGENCY_PILL[urgency];
  return `
    <article class="record ${done ? 'is-done' : ''}" data-id="${esc(record.id)}" style="--c:${esc(color)}">
      <div class="record-ico" style="--c:${esc(color)}">${esc(catIcon(record.categoryId))}</div>
      <div class="record-body">
        <div class="record-title">
          ${priorityBadge(record.priority)}
          <button class="detail-link" aria-haspopup="dialog">${esc(record.title)}</button>
          <span class="meta-chip">${esc(catName(record.categoryId))}</span>
        </div>
        <div class="record-meta">
          <span>📅 ${esc(fmtDateWithWeekday(record.dueDate))}</span>
          ${record.startDate ? `<span>开始 ${esc(fmtDateShort(record.startDate))}</span>` : ''}
          <span>提前 ${esc(record.advanceDays)} 天提醒</span>
          ${attachCount ? `<span>📎 ${attachCount}</span>` : ''}
        </div>
        ${record.note ? `<div class="record-note">${esc(record.note)}</div>` : ''}
        ${extrasText ? `<div class="record-note">${esc(extrasText)}</div>` : ''}
      </div>
      <div class="record-side">
        <div class="due">
          <span class="pill ${pillClass}">${esc(pillText)}</span>
          <span class="due-date">${esc(fmtDateShort(record.dueDate))}</span>
          <div class="due-bar"><i style="width:${dueBarPercent(record)}%; background:${esc(color)}"></i></div>
        </div>
        <button class="icon-btn row-menu-btn" data-action="menu" title="更多操作">⋯</button>
      </div>
    </article>`;
}

function recordCardHtml(record) {
  const today = app.computed.today;
  const left = daysLeftOf(record.dueDate, today);
  const urgency = urgencyOf(left, record.advanceDays);
  const color = catColor(record.categoryId);
  const done = record.status === 'done';
  return `
    <article class="rcard ${done ? 'is-done' : ''}" data-id="${esc(record.id)}" style="--c:${esc(color)}">
      <div class="rcard-top">
        <div class="record-ico" style="--c:${esc(color)}">${esc(catIcon(record.categoryId))}</div>
        <div style="min-width:0">
          <div class="rcard-title">${priorityBadge(record.priority)}<button class="detail-link" aria-haspopup="dialog">${esc(record.title)}</button></div>
          <div class="record-meta" style="margin-top:2px"><span class="meta-chip">${esc(catName(record.categoryId))}</span></div>
        </div>
        <div style="margin-left:auto">
          <button class="icon-btn row-menu-btn" data-action="menu" title="更多操作">⋯</button>
        </div>
      </div>
      <div class="rcard-body">${esc(record.note || '暂无备注')}</div>
      <div class="rcard-foot">
        <span class="pill ${done ? 'muted' : URGENCY_PILL[urgency]}">${esc(done ? '已完成' : relativeText(left))}</span>
        <span class="due-date">${esc(fmtDateWithWeekday(record.dueDate))}</span>
      </div>
      <div class="due-bar" style="width:100%"><i style="width:${dueBarPercent(record)}%; background:${esc(color)}"></i></div>
    </article>`;
}

function renderContent() {
  const container = $('#content');
  const list = filteredRecords();
  const total = app.state.records.length;
  const hasFilter = Boolean(app.filter.search || app.filter.categoryId || app.filter.view !== 'all');

  if (!list.length) {
    if (!total) {
      container.innerHTML = `
        <div class="empty">
          <div class="empty-ico">🗓</div>
          <div class="empty-title">还没有录入任何项目</div>
          <div class="empty-sub">可以录入一份合同（记录起始/结束日期），或记录一次车辆保养（填写下次保养日期），到期前会自动提醒你。</div>
          <div style="display:flex;gap:10px;margin-top:10px">
            <button class="btn btn-primary" data-empty="new">＋ 新建第一个项目</button>
            <button class="btn" data-empty="category">新建分类</button>
          </div>
        </div>`;
    } else {
      container.innerHTML = `
        <div class="empty">
          <div class="empty-ico">🔍</div>
          <div class="empty-title">没有符合条件的项目</div>
          <div class="empty-sub">${hasFilter ? '换个筛选条件或清空搜索试试。' : '点击右上角「新建项目」开始录入。'}</div>
          ${hasFilter ? '<button class="btn" data-empty="clear" style="margin-top:8px">清空筛选</button>' : ''}
        </div>`;
    }
    return;
  }

  container.innerHTML = app.filter.mode === 'cards'
    ? `<div class="cards">${list.map(recordCardHtml).join('')}</div>`
    : `<div class="records">${list.map(recordRowHtml).join('')}</div>`;
}

/* ------------------------------------------------------------ 行内菜单 */

let menuCleanup = null;

function closeMenu() {
  if (menuCleanup) {
    menuCleanup();
    menuCleanup = null;
  }
  if (app.menuEl) {
    app.menuEl.remove();
    app.menuEl = null;
  }
}

/** 按视口边界夹取坐标后定位菜单（需先挂到 DOM 上才能量到尺寸） */
function placeMenu(menu, x, y) {
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = `${Math.min(Math.max(12, x), window.innerWidth - mw - 12)}px`;
  menu.style.top = `${Math.min(Math.max(12, y), window.innerHeight - mh - 12)}px`;
}

/** 把菜单挂到 body 上，并注册关闭时机 */
function mountMenu(menu, x, y, onAction) {
  document.body.appendChild(menu);
  app.menuEl = menu;
  placeMenu(menu, x, y);

  if (onAction) {
    menu.addEventListener('click', (event) => {
      const btn = event.target.closest('button');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.m || btn.dataset.cm;
      closeMenu();
      onAction(action);
    });
  }

  // resize/blur 的 event.target 不是 Node，必须先判断类型
  const onDoc = (event) => {
    const target = event.target;
    if (!(target instanceof Node) || !menu.contains(target)) closeMenu();
  };
  document.addEventListener('mousedown', onDoc, true);
  window.addEventListener('resize', onDoc);
  window.addEventListener('blur', onDoc);
  menuCleanup = () => {
    document.removeEventListener('mousedown', onDoc, true);
    window.removeEventListener('resize', onDoc);
    window.removeEventListener('blur', onDoc);
  };
}

function buildMenu(html) {
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.innerHTML = html;
  return menu;
}

function openRowMenu(record, anchor) {
  closeMenu();
  const done = record.status === 'done';
  const menu = buildMenu(`
    <div class="menu-title">${esc(record.title)}</div>
    <button data-m="edit">✏️ 编辑项目</button>
    <button data-m="toggle">${done ? '↩️ 恢复进行中' : '✅ 标记完成'}</button>
    <button data-m="renew">🔁 完成并顺延周期…</button>
    ${record.reminder && record.reminder.acknowledgedFor === record.dueDate ? '' : '<button data-m="ack">🔕 清除本次提醒</button>'}
    ${(record.attachments || []).length ? '<button data-m="attach">📎 打开第一个附件</button>' : ''}
    <div class="sep"></div>
    <button data-m="delete" class="danger">🗑 删除项目</button>`);
  menu.dataset.id = record.id;

  // 锚在行的「更多操作」按钮上：右侧对齐，下方放不下就翻到上方
  mountMenu(menu, 0, 0, (action) => handleRecordAction(action, record));
  const rect = anchor.getBoundingClientRect();
  const mh = menu.offsetHeight;
  let y = rect.bottom + 6;
  if (y + mh > window.innerHeight - 12) y = Math.max(12, rect.top - mh - 6);
  placeMenu(menu, rect.right - menu.offsetWidth, y);
}

/** 分类右键菜单：改名 / 删除 */
function openCategoryMenu(category, x, y) {
  closeMenu();
  const isUncategorized = category.id === 'uncategorized';
  const canDelete = !category.builtin && !isUncategorized;
  const deleteTip = isUncategorized
    ? '「未分类」是系统兜底分类，不能删除'
    : category.builtin
      ? '内置分类不能删除'
      : '';

  const menu = buildMenu(`
    <div class="menu-title">${esc(category.name)}</div>
    <button data-cm="edit" ${isUncategorized ? 'disabled title="「未分类」不能改名"' : ''}>✏️ 修改分类</button>
    <div class="sep"></div>
    <button data-cm="delete" class="danger" ${canDelete ? '' : `disabled title="${esc(deleteTip)}"`}>🗑 删除分类</button>`);

  mountMenu(menu, x, y, (action) => {
    if (action === 'edit') openCategoryForm(category);
    if (action === 'delete') confirmDeleteCategory(category);
  });
}

async function handleRecordAction(action, record) {
  try {
    if (action === 'edit') return openRecordForm(record);
    if (action === 'toggle') {
      await api.setStatus(record.id, record.status === 'done' ? 'active' : 'done');
      toast(record.status === 'done' ? '已恢复为进行中' : '已标记完成');
      return refresh();
    }
    if (action === 'renew') return openRenewDialog(record);
    if (action === 'ack') {
      await api.acknowledge([record.id]);
      toast('已清除本次提醒，到期日修改后会重新提醒');
      return refresh();
    }
    if (action === 'attach') {
      const first = record.attachments[0];
      if (first) await api.openAttachment(first.path);
      return;
    }
    if (action === 'delete') {
      const ok = await confirmDialog({
        title: '删除项目',
        message: `确定要删除「${record.title}」吗？\n删除后附件也会一并清理，且无法恢复。`,
        okText: '删除',
        danger: true,
      });
      if (!ok) return;
      await api.deleteRecord(record.id);
      toast('已删除');
      return refresh();
    }
  } catch (err) {
    toastError(err);
  }
}

/* ------------------------------------------------------------ 续期对话框 */

function openRenewDialog(record) {
  const today = app.computed.today;
  const ref = openModal({
    title: '完成并顺延周期',
    subtitle: '适用于合同续签、车辆下次保养等周期性项目',
    width: 470,
    body: `
      <div class="field">
        <label>项目</label>
        <div style="font-size:14px;font-weight:600">${esc(record.title)}</div>
        <div class="hint">当前到期日 ${esc(fmtDateWithWeekday(record.dueDate))}</div>
      </div>
      <div class="field" style="margin-top:14px">
        <label>顺延周期</label>
        <div class="chips" id="renew-presets">
          ${[1, 3, 6, 12, 24].map((m) => `<button class="chip" data-m="${m}">${m} 个月</button>`).join('')}
        </div>
      </div>
      <div class="field" style="margin-top:14px">
        <label>自定义月数</label>
        <input class="input" id="renew-months" type="number" min="1" max="60" value="12" />
        <div class="hint">新的起始日 = 当前到期日，新的到期日 = 当前到期日 + N 个月</div>
      </div>`,
    footer: `
      <div class="spacer"></div>
      <button class="btn btn-ghost" data-close>取消</button>
      <button class="btn btn-primary" id="renew-ok">顺延并标记完成</button>`,
    onMount: ({ overlay }) => {
      const input = overlay.querySelector('#renew-months');
      overlay.querySelectorAll('#renew-presets .chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          input.value = chip.dataset.m;
          overlay.querySelectorAll('#renew-presets .chip').forEach((c) => c.classList.toggle('on', c === chip));
        });
      });
      overlay.querySelector('#renew-ok').addEventListener('click', async () => {
        const months = Number(input.value) || 12;
        try {
          await api.renewRecord(record.id, months);
          ref.close();
          toast(`已顺延 ${months} 个月`);
          refresh();
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

/* ------------------------------------------------------------ 表单对话框 */

function openRecordDetails(record, trigger) {
  const { title, categoryId, startDate, dueDate, advanceDays, note, extras, attachments } = record;
  const left = daysLeftOfRecord(record);
  const done = record.status === 'done';
  const tone = done ? 'muted' : URGENCY_PILL[urgencyOf(left, advanceDays)];
  const reminder = advanceDays === 0 ? '到期当天' : `提前 ${advanceDays} 天`;
  const field = (label, value) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  const body = `
    <div class="details" style="--c:${esc(catColor(categoryId))}">
      <div class="details-summary">
        <div class="record-ico">${esc(catIcon(categoryId))}</div>
        <div><div class="details-category">${esc(catName(categoryId))}</div>
          <h2>${esc(title)}</h2></div>
        <div class="details-status">
          <span class="pill ${tone}">${esc(done ? '已完成' : relativeText(left))}</span>
          ${record.priority ? `<strong>紧急等级</strong>${priorityBadge(record.priority)}` : ''}
        </div>
      </div>
      <dl class="details-dates">
        ${field('开始日期', startDate ? fmtDateWithWeekday(startDate) : '未设置')}
        ${field('到期日期', fmtDateWithWeekday(dueDate))}
        ${field('提醒时间', reminder)}
      </dl>
      ${extras.length ? `<section><h3>自定义字段</h3>
        <dl class="details-fields">${extras.map(e => field(e.key || '未命名', e.value || '—')).join('')}</dl></section>` : ''}
      ${note ? `<section><h3>备注</h3><p>${esc(note)}</p></section>` : ''}
      ${attachments.length ? `<section><h3>附件（${attachments.length}）</h3>
        ${attachments.map((file, i) => `<button class="details-file" data-file="${i}">
          <span>📎</span><span>${esc(file.name)}</span><span>打开 ↗</span>
        </button>`).join('')}</section>` : ''}
    </div>`;
  openModal({
    title: '项目详情', width: 660, body,
    footer: `<div class="spacer"></div><button class="btn btn-primary" data-edit>编辑</button>
      <button class="btn" data-close>关闭</button>`,
    onClose: () => trigger.focus({ preventScroll: true }),
    onMount: ({ dialog, close }) => {
      dialog.querySelector('[data-close]').focus({ preventScroll: true });
      dialog.querySelector('[data-edit]').addEventListener('click', () => {
        close();
        openRecordForm(record);
      });
      dialog.querySelectorAll('[data-file]').forEach(btn => {
        btn.addEventListener('click', () => api.openAttachment(attachments[btn.dataset.file].path).catch(toastError));
      });
    },
  });
}

function openRecordForm(record = null) {
  if (!app.state) return;
  const isEdit = Boolean(record);
  const cats = app.state.categories;
  const draft = {
    categoryId: record ? record.categoryId : (app.filter.categoryId || (cats[0] && cats[0].id) || 'uncategorized'),
    attachments: record ? record.attachments.map((a) => ({ ...a })) : [],
    extras: record ? record.extras.map((e) => ({ ...e })) : [],
    status: record ? record.status : 'active',
  };
  const defaultAdvance = record
    ? record.advanceDays
    : (catById(draft.categoryId) && catById(draft.categoryId).defaultAdvanceDays) || app.state.settings.defaultAdvanceDays;

  const advancePresets = [0, 1, 3, 5, 7, 15, 30, 60];

  const catChips = () => cats.map((c) => `
    <button type="button" class="chip ${c.id === draft.categoryId ? 'on' : ''}" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}">
      <span class="icon-badge" style="--c:${esc(c.color)}">${esc(c.icon)}</span>${esc(c.name)}
    </button>`).join('');

  const attachHtml = () => draft.attachments.length
    ? draft.attachments.map((a, i) => `
        <div class="attach" data-i="${i}">
          <span>📎</span><span class="name">${esc(a.name)}</span>
          <span class="size">${a.size ? fmtBytes(a.size) : ''}</span>
          <button type="button" class="icon-btn" data-attach-remove="${i}" title="移除">✕</button>
        </div>`).join('')
    : '<div class="hint" style="color:var(--text-3);font-size:12px">可添加合同扫描件、行驶证、发票等文件（会复制到数据目录）</div>';

  const extrasHtml = () => draft.extras.map((e, i) => `
    <div class="extra-row" data-i="${i}">
      <input class="input k" data-extra-key placeholder="字段（如车牌号）" value="${esc(e.key)}" />
      <input class="input" data-extra-val placeholder="内容（如 沪A·12345）" value="${esc(e.value)}" />
      <button type="button" class="icon-btn" data-extra-remove="${i}" title="删除">✕</button>
    </div>`).join('');

  const body = `
    <div class="form-grid">
      <div class="field full">
        <label>项目名称<span class="req">*</span></label>
        <input class="input" id="f-title" maxlength="200" placeholder="例如：办公室租赁合同、沪A·12345 车辆保养" value="${esc(record ? record.title : '')}" />
      </div>
      <div class="field full">
        <label>分类</label>
        <div class="chips" id="f-cats">${catChips()}</div>
      </div>
      <div class="field">
        <label>开始日期</label>
        <input class="input" id="f-start" type="date" value="${esc(record ? record.startDate : '')}" />
        <div class="hint">合同起始日 / 上次保养日，可留空</div>
      </div>
      <div class="field">
        <label>到期日期<span class="req">*</span></label>
        <input class="input" id="f-due" type="date" value="${esc(record ? record.dueDate : '')}" />
        <div class="hint">合同结束日 / 下次保养日</div>
      </div>
      <div class="field full">
        <label id="priority-label">紧急等级</label>
        <div class="chips" role="radiogroup" aria-labelledby="priority-label">
          ${[1, 2, 3, 0].map(level => `
            <label class="chip priority-choice level-${level}">
              <input type="radio" name="priority" value="${level}" ${(record?.priority || 0) === level ? 'checked' : ''}>
              ${level ? level + '级' : '正常'}
            </label>`).join('')}
        </div>
      </div>
      <div class="field full">
        <label>提前提醒</label>
        <div class="advance-row" id="f-advance-presets">
          ${advancePresets.map((d) => `<button type="button" class="chip ${Number(defaultAdvance) === d ? 'on' : ''}" data-adv="${d}">${d === 0 ? '到期当天' : `提前 ${d} 天`}</button>`).join('')}
        </div>
        <div class="row-2" style="margin-top:8px;align-items:center">
          <div style="display:flex;align-items:center;gap:8px">
            <input class="input" id="f-advance" type="number" min="0" max="365" value="${esc(defaultAdvance)}" style="width:110px" />
            <span class="hint">天开始提醒（0 = 当天）</span>
          </div>
        </div>
      </div>
      <div class="field full">
        <label>备注</label>
        <textarea class="textarea" id="f-note" maxlength="2000" placeholder="合同金额、对方联系人、保养项目…">${esc(record ? record.note : '')}</textarea>
      </div>
      <div class="field full">
        <label>自定义信息</label>
        <div class="extras" id="f-extras">${extrasHtml()}</div>
        <div style="margin-top:8px"><button type="button" class="btn btn-sm btn-ghost" id="f-add-extra">＋ 添加字段</button></div>
      </div>
      <div class="field full">
        <label>附件</label>
        <div class="attach-list" id="f-attachments">${attachHtml()}</div>
        <div style="margin-top:8px"><button type="button" class="btn btn-sm btn-ghost" id="f-add-attach">＋ 选择文件</button></div>
      </div>
    </div>`;

  const footer = `
    <div class="spacer"></div>
    <button class="btn btn-ghost" data-close>取消</button>
    <button class="btn btn-primary" id="f-save">${isEdit ? '保存修改' : '创建项目'}</button>`;

  const ref = openModal({
    title: isEdit ? '编辑项目' : '新建项目',
    subtitle: isEdit ? '修改后会自动重新计算提醒' : '合同、保养、证书等到期类项目都可以录入',
    width: 660,
    body,
    footer,
    onMount: ({ overlay }) => {
      const els = {
        title: overlay.querySelector('#f-title'),
        start: overlay.querySelector('#f-start'),
        due: overlay.querySelector('#f-due'),
        advance: overlay.querySelector('#f-advance'),
        note: overlay.querySelector('#f-note'),
        cats: overlay.querySelector('#f-cats'),
        extras: overlay.querySelector('#f-extras'),
        attachments: overlay.querySelector('#f-attachments'),
      };

      const syncAdvanceChips = () => {
        const value = Number(els.advance.value);
        overlay.querySelectorAll('#f-advance-presets .chip').forEach((chip) => {
          chip.classList.toggle('on', Number(chip.dataset.adv) === value);
        });
      };
      els.advance.addEventListener('input', syncAdvanceChips);

      overlay.querySelectorAll('#f-advance-presets .chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          els.advance.value = chip.dataset.adv;
          syncAdvanceChips();
        });
      });

      els.cats.addEventListener('click', (event) => {
        const chip = event.target.closest('[data-cat]');
        if (!chip) return;
        draft.categoryId = chip.dataset.cat;
        els.cats.querySelectorAll('[data-cat]').forEach((c) => c.classList.toggle('on', c === chip));
        const cat = catById(draft.categoryId);
        if (cat && !record) {
          els.advance.value = cat.defaultAdvanceDays;
          syncAdvanceChips();
        }
      });

      const syncExtras = () => {
        draft.extras = Array.from(els.extras.querySelectorAll('.extra-row')).map((row) => ({
          key: row.querySelector('[data-extra-key]').value.trim(),
          value: row.querySelector('[data-extra-val]').value.trim(),
        }));
      };

      const renderExtras = () => {
        els.extras.innerHTML = extrasHtml();
      };

      els.extras.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-extra-remove]');
        if (!btn) return;
        syncExtras();
        draft.extras.splice(Number(btn.dataset.extraRemove), 1);
        renderExtras();
      });

      overlay.querySelector('#f-add-extra').addEventListener('click', () => {
        syncExtras();
        draft.extras.push({ key: '', value: '' });
        renderExtras();
        const rows = els.extras.querySelectorAll('.extra-row');
        const last = rows[rows.length - 1];
        if (last) last.querySelector('[data-extra-key]').focus();
      });

      const renderAttach = () => {
        els.attachments.innerHTML = attachHtml();
      };

      els.attachments.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-attach-remove]');
        if (!btn) return;
        draft.attachments.splice(Number(btn.dataset.attachRemove), 1);
        renderAttach();
      });

      overlay.querySelector('#f-add-attach').addEventListener('click', async () => {
        try {
          const files = await api.pickAttachments();
          if (files && files.length) {
            draft.attachments.push(...files);
            renderAttach();
          }
        } catch (err) {
          toastError(err);
        }
      });

      els.title.focus();
      els.title.select();

      const submit = async () => {
        const title = els.title.value.trim();
        const dueDate = els.due.value;
        const startDate = els.start.value;
        if (!title) {
          toast('请填写项目名称', 'err');
          els.title.focus();
          return;
        }
        if (!dueDate) {
          toast('请选择到期日期', 'err');
          els.due.focus();
          return;
        }
        if (!parseYMD(dueDate)) {
          toast('到期日期格式不正确', 'err');
          return;
        }
        if (startDate && startDate > dueDate) {
          toast('开始日期不能晚于到期日期', 'err');
          return;
        }
        syncExtras();
        const payload = {
          id: record ? record.id : undefined,
          title,
          categoryId: draft.categoryId,
          priority: Number(overlay.querySelector('input[name="priority"]:checked').value),
          startDate,
          dueDate,
          advanceDays: Number(els.advance.value) || 0,
          note: els.note.value.trim(),
          extras: draft.extras.filter((e) => e.key || e.value),
          attachments: draft.attachments.map((a) => (a.path ? { name: a.name, path: a.path } : { name: a.name, sourcePath: a.sourcePath })),
          status: draft.status,
        };
        try {
          await api.saveRecord(payload);
          ref.close();
          toast(isEdit ? '已保存修改' : '项目已创建');
          if (!record && app.filter.view === 'done') app.filter.view = 'all';
          refresh();
        } catch (err) {
          toastError(err);
        }
      };

      overlay.querySelector('#f-save').addEventListener('click', submit);
      overlay.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submit();
      });
    },
  });
}

/* ------------------------------------------------------------ 分类对话框 */

/** 删除分类（右键菜单与编辑框里的删除按钮共用）：二次确认 + 项目归入未分类 */
async function confirmDeleteCategory(category) {
  const used = app.state.records.filter((r) => r.categoryId === category.id).length;
  const ok = await confirmDialog({
    title: '删除分类',
    message: `删除分类「${category.name}」？\n${used ? `该分类下的 ${used} 个项目会自动归入「未分类」。` : '该分类下暂无项目。'}`,
    okText: '删除',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.deleteCategory(category.id);
    if (app.filter.categoryId === category.id) app.filter.categoryId = null;
    toast('分类已删除');
    refresh();
    return true;
  } catch (err) {
    toastError(err);
    return false;
  }
}

function openCategoryForm(category = null) {
  const isEdit = Boolean(category);
  const draft = {
    icon: category ? category.icon : '📁',
    color: category ? category.color : COLOR_PRESETS[app.state.categories.length % COLOR_PRESETS.length],
  };
  const used = category
    ? app.state.records.filter((r) => r.categoryId === category.id).length
    : 0;

  const body = `
    <div class="form-grid">
      <div class="field full">
        <label>分类名称<span class="req">*</span></label>
        <input class="input" id="c-name" maxlength="40" placeholder="例如：合同文件、车辆保养、证照年检" value="${esc(category ? category.name : '')}" />
      </div>
      <div class="field">
        <label>图标</label>
        <div class="emoji-grid" id="c-emoji">
          ${EMOJI_PRESETS.map((e) => `<button type="button" class="emoji-btn ${e === draft.icon ? 'on' : ''}" data-emoji="${esc(e)}">${esc(e)}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>颜色</label>
        <div class="color-row" id="c-color">
          ${COLOR_PRESETS.map((c) => `<button type="button" class="color-dot ${c.toLowerCase() === String(draft.color).toLowerCase() ? 'on' : ''}" data-color="${esc(c)}" style="background:${esc(c)}"></button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>该分类默认提前提醒</label>
        <div style="display:flex;align-items:center;gap:8px">
          <input class="input" id="c-advance" type="number" min="0" max="365" value="${esc(category ? category.defaultAdvanceDays : app.state.settings.defaultAdvanceDays)}" style="width:120px" />
          <span class="hint">天</span>
        </div>
      </div>
    </div>`;

  const footer = `
    ${isEdit && !category.builtin && category.id !== 'uncategorized'
      ? `<button class="btn btn-danger btn-sm" id="c-delete">删除分类</button>`
      : ''}
    <div class="spacer"></div>
    <button class="btn btn-ghost" data-close>取消</button>
    <button class="btn btn-primary" id="c-save">${isEdit ? '保存' : '创建分类'}</button>`;

  const ref = openModal({
    title: isEdit ? '编辑分类' : '新建分类',
    width: 520,
    body,
    footer,
    onMount: ({ overlay }) => {
      overlay.querySelectorAll('#c-emoji .emoji-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          draft.icon = btn.dataset.emoji;
          overlay.querySelectorAll('#c-emoji .emoji-btn').forEach((b) => b.classList.toggle('on', b === btn));
        });
      });
      overlay.querySelectorAll('#c-color .color-dot').forEach((btn) => {
        btn.addEventListener('click', () => {
          draft.color = btn.dataset.color;
          overlay.querySelectorAll('#c-color .color-dot').forEach((b) => b.classList.toggle('on', b === btn));
        });
      });

      const name = overlay.querySelector('#c-name');
      name.focus();
      name.select();

      overlay.querySelector('#c-save').addEventListener('click', async () => {
        const value = name.value.trim();
        if (!value) {
          toast('请填写分类名称', 'err');
          name.focus();
          return;
        }
        if (isEdit) {
          // 不允许改成已有的分类名（服务端 saveCategory 也会再拦一次）
          const duplicated = app.state.categories.some((c) => c.id !== category.id && c.name === value);
          if (duplicated) {
            toast('已存在同名分类', 'err');
            name.focus();
            return;
          }
          const renamed = value !== category.name;
          const ok = await confirmDialog({
            title: '修改分类',
            message: renamed
              ? `将「${category.name}」改为「${value}」。\n该分类下的 ${used} 个项目会一并显示为新名称。`
              : `保存对分类「${category.name}」的修改？`,
            okText: '确认修改',
          });
          if (!ok) return;
        }
        try {
          await api.saveCategory({
            id: category ? category.id : undefined,
            name: value,
            icon: draft.icon,
            color: draft.color,
            defaultAdvanceDays: Number(overlay.querySelector('#c-advance').value) || 7,
          });
          ref.close();
          toast(isEdit ? '分类已修改' : '分类已保存');
          refresh();
        } catch (err) {
          toastError(err);
        }
      });

      const delBtn = overlay.querySelector('#c-delete');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          if (await confirmDeleteCategory(category)) ref.close();
        });
      }
    },
  });
}

/* ------------------------------------------------------------ 设置对话框 */

function openSettings() {
  if ($('#s-popup-mode')) return;
  const s = app.state.settings;
  const themeLabel = { auto: '跟随系统', light: '浅色', dark: '深色' };

  const body = `
    <div class="settings-section">
      <h4>外观</h4>
      <div class="settings-card">
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">主题</div>
            <div class="s-sub">当前：${themeLabel[s.theme] || '跟随系统'}</div>
          </div>
          <div class="seg-options" id="s-theme" style="flex:0 0 300px">
            ${['auto', 'light', 'dark'].map((t) => `<button data-choice="${t}" class="${s.theme === t ? 'on' : ''}">${themeLabel[t]}</button>`).join('')}
          </div>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h4>提醒</h4>
      <div class="settings-card">
        <div class="field">
          <label>默认提前提醒天数</label>
          <div style="display:flex;align-items:center;gap:8px">
            <input class="input" id="s-advance" type="number" min="0" max="365" value="${esc(s.defaultAdvanceDays)}" style="width:120px" />
            <span class="hint">新建项目时默认使用；分类可单独设置</span>
          </div>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">检查提醒的频率</div>
            <div class="s-sub">软件在后台按此频率检查到期项目</div>
          </div>
          <div class="select-wrap" style="width:170px">
            <select id="s-interval">
              ${[5, 15, 30, 60, 180, 360, 720].map((m) => `<option value="${m}" ${Number(s.checkIntervalMinutes) === m ? 'selected' : ''}>每 ${m < 60 ? `${m} 分钟` : `${m / 60} 小时`}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">按检查频率重复提醒</div>
            <div class="s-sub">未处理的项目每次检查都会重新提醒；关闭后每天最多提醒一次</div>
          </div>
          <button class="switch ${s.repeatDaily ? 'on' : ''}" data-switch="repeatDaily" role="switch"></button>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">桌面弹窗卡片</div>
            <div class="s-sub">所有进入提醒窗口的项目（含提前提醒）都会在右下角弹出卡片</div>
          </div>
          <button class="switch ${s.popupEnabled ? 'on' : ''}" data-switch="popupEnabled" role="switch"></button>
        </div>
        <div class="settings-row">
          <label for="s-popup-mode" class="s-main s-title">桌面弹窗卡片显示类别</label>
          <div class="select-wrap" style="width:170px">
            <select id="s-popup-mode" ${s.popupEnabled ? '' : 'disabled'}>
              <option value="all">按全部项目显示</option>
              <option value="category" ${s.popupByCategory ? 'selected' : ''}>按分类显示</option>
            </select>
          </div>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">提醒声音</div>
            <div class="s-sub">弹窗出现时播放提示音，关闭后静音</div>
          </div>
          <button class="switch ${s.soundEnabled ? 'on' : ''}" data-switch="soundEnabled" role="switch"></button>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">测试提醒</div>
            <div class="s-sub">发送一条系统通知和弹窗，验证提醒是否正常</div>
          </div>
          <button class="btn btn-sm" id="s-test">发送测试</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h4>启动</h4>
      <div class="settings-card">
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">开机自动启动</div>
            <div class="s-sub">登录 Windows 后在托盘静默运行，按时提醒</div>
          </div>
          <button class="switch ${s.autoLaunch ? 'on' : ''}" data-switch="autoLaunch" role="switch"></button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h4>数据</h4>
      <div class="settings-card">
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">导出数据</div>
            <div class="s-sub">CSV 便于用 Excel 查看；JSON 可用于备份和恢复</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-sm" id="s-export-csv">导出 CSV</button>
            <button class="btn btn-sm" id="s-export-json">导出备份</button>
          </div>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">导入数据</div>
            <div class="s-sub">从 JSON 备份恢复，可选择合并或覆盖</div>
          </div>
          <button class="btn btn-sm" id="s-import">导入…</button>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">数据目录</div>
            <div class="s-sub" style="word-break:break-all">${esc(app.dataDir)}</div>
          </div>
          <button class="btn btn-sm" id="s-open-dir">打开</button>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">立即检查一次</div>
            <div class="s-sub">马上执行到期检查并弹出符合条件的提醒</div>
          </div>
          <button class="btn btn-sm" id="s-check">立即检查</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <h4>关于</h4>
      <div class="settings-card">
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">使用说明</div>
            <div class="s-sub">查看软件功能介绍与图文操作指南</div>
          </div>
          <button class="btn btn-sm" id="s-manual">查看</button>
        </div>
        <div class="settings-row">
          <div class="s-main">
            <div class="s-title">更新日志</div>
            <div class="s-sub">查看各版本的功能变化与修复记录</div>
          </div>
          <button class="btn btn-sm" id="s-changelog">查看</button>
        </div>
      </div>
    </div>

    <div style="text-align:center;color:var(--text-3);font-size:11.5px;padding-bottom:4px">
      格远·事件提醒 v${esc(app.appVersion)} · 数据保存在本机，不会上传
    </div>`;

  const ref = openModal({
    title: '设置与数据',
    subtitle: '所有数据仅保存在本机，可随时备份导出',
    width: 660,
    body,
    footer: '<div class="spacer"></div><button class="btn btn-primary" data-close>完成</button>',
    onMount: ({ overlay }) => {
      const update = async (patch) => {
        try {
          await api.updateSettings(patch);
          toast('设置已保存');
          refresh();
        } catch (err) {
          toastError(err);
        }
      };

      overlay.querySelectorAll('#s-theme [data-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          overlay.querySelectorAll('#s-theme [data-choice]').forEach((b) => b.classList.toggle('on', b === btn));
          update({ theme: btn.dataset.choice });
        });
      });

      overlay.querySelector('#s-advance').addEventListener('change', (event) => {
        update({ defaultAdvanceDays: Number(event.target.value) || 0 });
      });

      overlay.querySelector('#s-interval').addEventListener('change', (event) => {
        update({ checkIntervalMinutes: Number(event.target.value) || 60 });
      });

      const popupMode = overlay.querySelector('#s-popup-mode');
      popupMode.addEventListener('change', () => update({ popupByCategory: popupMode.value === 'category' }));
      overlay.querySelectorAll('[data-switch]').forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.classList.toggle('on');
          if (btn.dataset.switch === 'popupEnabled') popupMode.disabled = !btn.classList.contains('on');
          update({ [btn.dataset.switch]: btn.classList.contains('on') });
        });
      });

      overlay.querySelector('#s-test').addEventListener('click', async () => {
        try {
          await api.testNotification();
          toast('已发送测试提醒');
        } catch (err) {
          toastError(err);
        }
      });

      overlay.querySelector('#s-manual').addEventListener('click', async () => {
        try {
          await api.openManual();
        } catch (err) {
          toastError(err);
        }
      });

      overlay.querySelector('#s-changelog').addEventListener('click', async () => {
        try {
          const text = await api.getChangelog();
          openModal({
            title: '更新日志',
            subtitle: '格远·事件提醒 · 版本记录',
            width: 620,
            body: `<pre class="changelog">${esc(text || '暂无更新日志')}</pre>`,
            footer: '<div class="spacer"></div><button class="btn btn-primary" data-close>知道了</button>',
          });
        } catch (err) {
          toastError(err);
        }
      });

      const doExport = async (format) => {
        try {
          const result = await api.exportData(format);
          if (result && !result.canceled) toast(`已导出到 ${result.path}`);
        } catch (err) {
          toastError(err);
        }
      };
      overlay.querySelector('#s-export-csv').addEventListener('click', () => doExport('csv'));
      overlay.querySelector('#s-export-json').addEventListener('click', () => doExport('json'));

      overlay.querySelector('#s-import').addEventListener('click', async () => {
        const choice = await new Promise((resolve) => {
          const r = openModal({
            title: '导入方式',
            width: 440,
            body: '<div style="color:var(--text-2);font-size:13.5px;line-height:1.7">选择「合并」会保留现有项目，只是把备份里的新项目加进来；选择「覆盖」会清空当前分类和项目，用备份内容替换。</div>',
            footer: '<div class="spacer"></div><button class="btn btn-ghost" data-cancel>取消</button><button class="btn" data-mode="merge">合并导入</button><button class="btn btn-danger" data-mode="replace">覆盖导入</button>',
            onMount: ({ overlay: o }) => {
              o.querySelector('[data-cancel]').addEventListener('click', () => { r.close(); resolve(null); });
              o.querySelector('[data-mode="merge"]').addEventListener('click', () => { r.close(); resolve('merge'); });
              o.querySelector('[data-mode="replace"]').addEventListener('click', () => { r.close(); resolve('replace'); });
            },
            onClose: () => resolve(null),
          });
        });
        if (!choice) return;
        try {
          const result = await api.importData(choice);
          if (result && !result.canceled) {
            toast(`导入完成：新增 ${result.added} 项，跳过 ${result.skipped} 项`, 'ok', 4200);
            refresh();
          }
        } catch (err) {
          toastError(err);
        }
      });

      overlay.querySelector('#s-open-dir').addEventListener('click', async () => {
        try {
          await api.openDataDir();
        } catch (err) {
          toastError(err);
        }
      });

      overlay.querySelector('#s-check').addEventListener('click', async () => {
        try {
          const result = await api.refreshNow();
          const count = result && Number(result.count) ? Number(result.count) : 0;
          if (count > 0) toast(`已检查：${count} 项需要提醒`);
          else toast('已检查：当前没有需要提醒的项目');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

/* ------------------------------------------------------------ 事件绑定 */

function bindEvents() {
  $('#nav').addEventListener('click', (event) => {
    const btn = event.target.closest('.nav-item');
    if (!btn) return;
    app.filter.view = btn.dataset.view;
    app.filter.categoryId = null;
    renderAll();
  });

  $('#stats').addEventListener('click', (event) => {
    const card = event.target.closest('[data-stat]');
    if (!card) return;
    app.filter.view = card.dataset.stat;
    app.filter.categoryId = null;
    renderAll();
  });

  $('#category-list').addEventListener('click', (event) => {
    const btn = event.target.closest('.cat-item');
    if (!btn) return;
    app.filter.categoryId = btn.dataset.id;
    app.filter.view = 'all';
    renderAll();
  });

  // 分类右键：修改分类 / 删除分类
  $('#category-list').addEventListener('contextmenu', (event) => {
    const item = event.target.closest('.cat-item');
    if (!item) return;
    const category = app.state.categories.find((c) => c.id === item.dataset.id);
    if (!category) return;
    event.preventDefault();
    openCategoryMenu(category, event.clientX, event.clientY);
  });

  let searchTimer = null;
  $('#search').addEventListener('input', (event) => {
    const value = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      app.filter.search = value;
      renderSectionHead();
      renderContent();
    }, 120);
  });

  $('#sort').addEventListener('change', (event) => {
    app.filter.sort = event.target.value;
    renderSectionHead();
    renderContent();
  });

  $('#view-toggle').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-viewmode]');
    if (!btn) return;
    app.filter.mode = btn.dataset.viewmode;
    $('#view-toggle').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    renderContent();
  });

  $('#new-record').addEventListener('click', () => openRecordForm());
  $('#add-category').addEventListener('click', () => openCategoryForm());
  $('#open-settings').addEventListener('click', () => openSettings());

  $('#content').addEventListener('click', (event) => {
    const emptyBtn = event.target.closest('[data-empty]');
    if (emptyBtn) {
      if (emptyBtn.dataset.empty === 'new') openRecordForm();
      if (emptyBtn.dataset.empty === 'category') openCategoryForm();
      if (emptyBtn.dataset.empty === 'clear') {
        app.filter = { ...app.filter, view: 'all', categoryId: null, search: '' };
        $('#search').value = '';
        renderAll();
      }
      return;
    }
    const actionBtn = event.target.closest('[data-action]');
    const card = event.target.closest('.record, .rcard');
    if (!card) return;
    const record = app.state.records.find((r) => r.id === card.dataset.id);
    if (!record) return;
    if (!actionBtn) return openRecordDetails(record, card.querySelector('.detail-link'));
    if (actionBtn.dataset.action === 'menu') openRowMenu(record, actionBtn);
  });

  $('#content').addEventListener('contextmenu', (event) => {
    const card = event.target.closest('[data-id]');
    if (!card) return;
    const record = app.state.records.find((r) => r.id === card.dataset.id);
    if (!record) return;
    event.preventDefault();
    openRowMenu(record, card);
  });

  $('#main-scroll').addEventListener('scroll', closeMenu, { passive: true });

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement && document.activeElement.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      if (!document.querySelector('.overlay')) openRecordForm();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      $('#search').focus();
      $('#search').select();
      return;
    }
    if (event.key === 'Escape') {
      if (app.menuEl) closeMenu();
      return;
    }
    if (!typing && event.key === '/') {
      event.preventDefault();
      $('#search').focus();
    }
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    applyTheme();
  });

  api.onStateChanged(() => {
    refresh();
  });

  api.onFocusCategory((categoryId) => {
    $('#s-popup-mode')?.closest('[data-modal-id]')?.querySelector('[data-close]')?.click();
    app.filter = { ...app.filter, view: 'all', categoryId, search: '' };
    $('#search').value = '';
    renderAll();
    $('#main-scroll').scrollTop = 0;
  });

  api.onFocusRecord((id) => {
    const record = app.state && app.state.records.find((r) => r.id === id);
    if (!record) return;
    app.filter = { ...app.filter, view: 'all', categoryId: null, search: '' };
    $('#search').value = '';
    renderAll();
    const el = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) {
      // 只滚动列表容器，不用 scrollIntoView（它会连带把根文档滚偏，顶栏被顶出）
      const main = $('#main-scroll');
      if (main) {
        const mRect = main.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const top = main.scrollTop + (eRect.top - mRect.top) - Math.max(0, (main.clientHeight - eRect.height) / 2);
        main.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1800);
    }
    // 防御：若根文档因其它路径被滚偏，立即复位，避免顶栏错位
    window.scrollTo(0, 0);
  });

  api.onDevOpen((view) => {
    if (view === 'form') openRecordForm();
    if (view === 'settings') openSettings();
  });
}

/* ------------------------------------------------------------ 启动 */

async function main() {
  try {
    await refresh();
  } catch (err) {
    console.error(err);
    toastError(err);
  }
  bindEvents();
}

const ready = main();
api.onOpenSettings(async () => {
  await ready;
  if (app.state) openSettings();
});
