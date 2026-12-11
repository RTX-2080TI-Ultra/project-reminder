/* 通用工具：日期、格式化、弹层、提示 */
'use strict';

export const DAY_MS = 86400000;
export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export const EMOJI_PRESETS = ['📄', '🚗', '💼', '🧾', '🏠', '📦', '🛠', '💡', '📌', '🔔', '🎯', '🧑‍💼', '🏦', '📱', '✈️', '🎓'];
export const COLOR_PRESETS = ['#5B7CFA', '#8B5CF6', '#EC4899', '#F59E0B', '#22B07D', '#0EA5E9', '#E5484D', '#64748B'];

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function ymdOf(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseYMD(value) {
  if (!value || typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  if (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

export function todayYMD() {
  return ymdOf(new Date());
}

export function daysLeftOf(dueDate, today = todayYMD()) {
  const a = parseYMD(dueDate);
  const b = parseYMD(today);
  if (!a || !b) return null;
  return Math.round((a.getTime() - b.getTime()) / DAY_MS);
}

export function fmtDateLong(value) {
  const d = parseYMD(value);
  if (!d) return '';
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function fmtDateShort(value) {
  const d = parseYMD(value);
  if (!d) return '';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function weekdayOf(value) {
  const d = parseYMD(value);
  return d ? WEEKDAYS[d.getDay()] : '';
}

export function fmtDateWithWeekday(value) {
  const d = parseYMD(value);
  if (!d) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${weekdayOf(value)}`;
}

export function relativeText(daysLeft) {
  if (daysLeft == null) return '未设置日期';
  if (daysLeft < 0) return `已逾期 ${-daysLeft} 天`;
  if (daysLeft === 0) return '今天到期';
  if (daysLeft === 1) return '明天到期';
  return `还有 ${daysLeft} 天`;
}

export function urgencyOf(daysLeft, advanceDays) {
  if (daysLeft == null) return 'none';
  if (daysLeft < 0) return 'overdue';
  if (daysLeft === 0) return 'today';
  if (daysLeft <= Math.max(1, Number(advanceDays) || 7)) return 'soon';
  return 'safe';
}

export const URGENCY_LABEL = {
  overdue: '已逾期',
  today: '今天到期',
  soon: '临期',
  safe: '正常',
  none: '—',
};

export const URGENCY_PILL = {
  overdue: 'overdue',
  today: 'today',
  soon: 'soon',
  safe: 'safe',
  none: 'muted',
};

export function fmtBytes(size) {
  const n = Number(size) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/* ------------------------------------------------------------ 提示 */

const MAX_TOASTS = 3;

/** 淡出并移除一条提示；每条提示各自持有一个定时器，互不影响 */
function dismissToast(node) {
  if (!node || !node.isConnected) return;
  clearTimeout(node.__toastTimer);
  node.__toastTimer = null;
  node.style.transition = 'opacity .2s ease, transform .2s ease';
  node.style.opacity = '0';
  node.style.transform = 'translateY(6px)';
  setTimeout(() => node.remove(), 220);
}

export function toast(message, type = 'ok', duration = 2600) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${type === 'err' ? 'err' : 'ok'}`;
  node.innerHTML = `<span class="t-ico">${type === 'err' ? '⚠️' : '✅'}</span><span>${esc(message)}</span>`;
  root.appendChild(node);
  node.__toastTimer = setTimeout(() => dismissToast(node), duration);
  // 连续触发时不无限堆叠：超出上限直接收掉最旧的一条
  while (root.children.length > MAX_TOASTS) {
    const oldest = root.firstElementChild;
    clearTimeout(oldest.__toastTimer);
    oldest.remove();
  }
}

export function toastError(err) {
  toast(err && err.message ? err.message : String(err), 'err', 3600);
}

/* ------------------------------------------------------------ 弹层 */

let modalSeq = 0;

export function openModal({ title, subtitle = '', body = '', footer = '', width = 620, onMount, onClose, closeOnBackdrop = true }) {
  const root = document.getElementById('overlay-root');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="dialog ${width <= 460 ? 'sm' : ''}" style="width:${width}px" role="dialog" aria-modal="true">
      <div class="dialog-head">
        <div>
          <div class="dialog-title">${esc(title)}</div>
          ${subtitle ? `<div class="dialog-sub">${esc(subtitle)}</div>` : ''}
        </div>
        <div class="spacer"></div>
        <button class="icon-btn" data-close title="关闭（Esc）">✕</button>
      </div>
      <div class="dialog-body">${body}</div>
      ${footer ? `<div class="dialog-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(overlay);
  const id = ++modalSeq;
  overlay.dataset.modalId = String(id);

  const close = () => {
    if (!overlay.isConnected) return;
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose && onClose();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  overlay.addEventListener('mousedown', (event) => {
    if (closeOnBackdrop && event.target === overlay) close();
  });
  overlay.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
  onMount && onMount({ overlay, close, dialog: overlay.querySelector('.dialog') });
  return { overlay, close, dialog: overlay.querySelector('.dialog') };
}

export function confirmDialog({ title, message, okText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
      ref.close();
    };
    const ref = openModal({
      title,
      width: 440,
      body: `<div style="color:var(--text-2);font-size:13.5px;line-height:1.7;white-space:pre-wrap">${esc(message)}</div>`,
      footer: `
        <div class="spacer"></div>
        <button class="btn btn-ghost" data-cancel>${esc(cancelText)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(okText)}</button>`,
      onMount: ({ overlay }) => {
        overlay.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
        overlay.querySelector('[data-ok]').addEventListener('click', () => finish(true));
      },
      onClose: () => {
        if (!done) {
          done = true;
          resolve(false);
        }
      },
    });
  });
}

export function promptText({ title, message = '', value = '', placeholder = '', okText = '保存' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      resolve(v);
      ref.close();
    };
    const ref = openModal({
      title,
      width: 440,
      body: `
        ${message ? `<div style="color:var(--text-2);font-size:13px;margin-bottom:12px">${esc(message)}</div>` : ''}
        <input class="input" id="prompt-input" value="${esc(value)}" placeholder="${esc(placeholder)}" />
      `,
      footer: `<div class="spacer"></div><button class="btn btn-ghost" data-cancel>取消</button><button class="btn btn-primary" data-ok>${esc(okText)}</button>`,
      onMount: ({ overlay }) => {
        const input = overlay.querySelector('#prompt-input');
        input.focus();
        input.select();
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') finish(input.value.trim() || null);
        });
        overlay.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
        overlay.querySelector('[data-ok]').addEventListener('click', () => finish(input.value.trim() || null));
      },
      onClose: () => {
        if (!done) {
          done = true;
          resolve(null);
        }
      },
    });
  });
}
