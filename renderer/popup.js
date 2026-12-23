/* 右下角提醒卡片 */
(() => {
  'use strict';

  const api = window.api;
  let items = [];
  let summary = null;
  let busy = false;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pillOf(item) {
    if (item.daysLeft < 0) return { cls: 'overdue', text: `逾期 ${-item.daysLeft} 天` };
    if (item.daysLeft === 0) return { cls: 'today', text: '今天到期' };
    if (item.daysLeft <= 3) return { cls: 'soon', text: `还有 ${item.daysLeft} 天` };
    return { cls: 'safe', text: `还有 ${item.daysLeft} 天` };
  }

  function render() {
    const list = document.getElementById('popup-list');
    const title = document.getElementById('popup-title');
    const sub = document.getElementById('popup-sub');
    const total = summary?.total ?? items.length;
    if (!total) {
      title.textContent = '暂无待处理提醒';
      sub.textContent = '一切正常';
      list.innerHTML = '';
      return;
    }
    const urgent = summary?.urgent ?? items.filter((i) => i.daysLeft <= 0).length;
    title.textContent = `${total} 个项目需要关注`;
    sub.textContent = urgent ? `其中 ${urgent} 项已逾期或今天到期` : '临近到期，建议提前处理';
    const groups = summary ? summary.groups.map((group) => `
        <button class="pitem pgroup" data-id="${esc(group.id)}" style="--c:${esc(group.color || '#5B7CFA')}">
          <span class="pico">${esc(group.icon || '📌')}</span>
          <span class="ptitle" title="${esc(group.name)}">${esc(group.name)}</span>
          <span class="pcount">共 ${group.count} 项</span>
        </button>`).join('') : '';
    list.innerHTML = items.map((item) => {
      const pill = pillOf(item);
      const dateText = item.dueDate ? `到期日 ${item.dueDate}` : '';
      return `
      <div class="pitem" data-id="${esc(item.id || '')}" style="--c:${esc(item.color || '#5B7CFA')}">
        <div class="pico" style="--c:${esc(item.color || '#5B7CFA')}">${esc(item.categoryIcon || '📌')}</div>
        <div class="pbody">
          <div class="ptitle">${item.priority ? `<span class="priority level-${item.priority}">${item.priority}级</span>` : ''}${esc(item.title)}</div>
          <div class="pmeta">${esc(item.categoryName || '')} · ${esc(dateText)}</div>
        </div>
        <span class="ppill ${pill.cls}">${esc(pill.text)}</span>
      </div>`;
    }).join('') + groups;
  }

  function action(payload) {
    if (busy) return;
    busy = true;
    api.popupAction(payload);
    setTimeout(() => {
      busy = false;
      window.close();
    }, 120);
  }

  document.getElementById('popup-close').addEventListener('click', () => window.close());

  document.getElementById('popup-open').addEventListener('click', () => {
    if (summary) return action({ type: 'open-category', categoryId: null });
    action({ type: 'open', ids: items.slice(0, 1).map((i) => i.id).filter(Boolean) });
  });

  document.getElementById('popup-ack').addEventListener('click', () => {
    // 与右上角关闭一致：只关闭提醒窗口，不修改任何项目状态
    window.close();
  });

  document.getElementById('popup-snooze').addEventListener('click', () => {
    action({ type: 'snooze', ids: items.map((i) => i.id).filter(Boolean), minutes: 60 });
  });

  document.getElementById('popup-list').addEventListener('click', (event) => {
    const row = event.target.closest('.pitem');
    if (!row) return;
    if (row.classList.contains('pgroup')) return action({ type: 'open-category', categoryId: row.dataset.id });
    const item = items.find((i) => String(i.id) === row.dataset.id) || items[0];
    if (!item || !item.id) return;
    action({ type: 'open', ids: [item.id] });
  });

  api.onPopupData((data) => {
    summary = Array.isArray(data?.groups) ? data : null;
    items = summary ? summary.pinned : Array.isArray(data) ? data : [];
    window.__popupGot = summary?.total ?? items.length;
    render();
  });

  // 提醒提示音：主进程只在「设置里开启声音」且确实是新一轮提醒时才发这个信号
  let sound = null;
  api.onPopupSound(() => {
    try {
      if (!sound) {
        sound = new Audio('assets/notify.wav');
        sound.volume = 0.7;
        sound.preload = 'auto';
      }
      sound.currentTime = 0;
      const playing = sound.play();
      if (playing && typeof playing.then === 'function') {
        playing
          .then(() => { window.__soundPlayed = true; })
          .catch((err) => { window.__soundError = String((err && err.message) || err); });
      } else {
        window.__soundPlayed = true;
      }
    } catch (err) {
      window.__soundError = String((err && err.message) || err);
    }
  });

  // 通知主进程“我准备好了”，避免数据在监听注册前丢失
  api.popupReady();
  window.__popupReadySent = true;
  window.__popupLoaded = true;
})();
