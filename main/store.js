'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { addMonths, clampAdvance, isYMD, todayYMD } = require('./reminders');

const SCHEMA_VERSION = 1;
const MAX_BACKUPS = 7;

const BUILTIN_CATEGORIES = [
  { id: 'contract', name: '合同文件', icon: '📄', color: '#5B7CFA', defaultAdvanceDays: 7, builtin: true, order: 0 },
  { id: 'vehicle', name: '车辆保养', icon: '🚗', color: '#22B07D', defaultAdvanceDays: 15, builtin: true, order: 1 },
];

const UNCATEGORIZED = {
  id: 'uncategorized',
  name: '未分类',
  icon: '📌',
  color: '#8A94A6',
  defaultAdvanceDays: 7,
  builtin: false,
  order: 999,
};

const DEFAULT_SETTINGS = {
  theme: 'auto',
  defaultAdvanceDays: 3,
  checkIntervalMinutes: 60,
  repeatDaily: true,
  popupEnabled: true,
  popupByCategory: true,
  soundEnabled: true,
  autoLaunch: false,
  lastBackupDate: null,
};

function newRecordId(records, now) {
  const date = todayYMD(now).replaceAll('-', '');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join('');
  let id;
  do {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    id = `${date}-${time}-${suffix}`;
  } while (records.some(record => record.id === id));
  return id;
}

function defaultState() {
  return {
    version: SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    // 「未分类」始终存在并排在最后，作为删除分类后的兜底归属
    categories: [
      ...BUILTIN_CATEGORIES.map((c) => ({ ...c })),
      { ...UNCATEGORIZED, order: BUILTIN_CATEGORIES.length },
    ],
    records: [],
  };
}

function str(value, max = 2000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function safeColor(value, fallback = '#5B7CFA') {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value) : fallback;
}

function normalizeExtras(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const key = str(item.key, 60);
    const value = str(item.value, 300);
    if (!key && !value) continue;
    out.push({ key, value });
  }
  return out;
}

function normalizeAttachments(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const name = str(item.name, 260);
    const rel = typeof item.path === 'string' ? item.path : '';
    const src = typeof item.sourcePath === 'string' ? item.sourcePath : '';
    if (!name) continue;
    if (rel.startsWith('attachments/')) out.push({ name, path: rel });
    else if (src) out.push({ name, sourcePath: src });
  }
  return out;
}

function normalizePriority(value) {
  return [1, 2, 3].includes(value) ? value : 0;
}

function normalizeRecord(raw, categories) {
  if (!raw || typeof raw !== 'object') return null;
  const title = str(raw.title, 200);
  if (!title) return null;
  if (!isYMD(raw.dueDate)) return null;
  const categoryId = categories.some((c) => c.id === raw.categoryId) ? raw.categoryId : 'uncategorized';
  const reminder = raw.reminder && typeof raw.reminder === 'object' ? raw.reminder : {};
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    title,
    categoryId,
    startDate: isYMD(raw.startDate) ? raw.startDate : '',
    dueDate: raw.dueDate,
    priority: normalizePriority(raw.priority),
    advanceDays: clampAdvance(raw.advanceDays, 7),
    note: str(raw.note, 2000),
    extras: normalizeExtras(raw.extras),
    attachments: normalizeAttachments(raw.attachments),
    status: raw.status === 'done' ? 'done' : 'active',
    reminder: {
      lastNotifiedOn: isYMD(reminder.lastNotifiedOn) ? reminder.lastNotifiedOn : null,
      notifiedDueDate: isYMD(reminder.notifiedDueDate) ? reminder.notifiedDueDate : null,
      acknowledgedFor: isYMD(reminder.acknowledgedFor) ? reminder.acknowledgedFor : null,
      snoozeUntil: typeof reminder.snoozeUntil === 'string' ? reminder.snoozeUntil : null,
    },
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

/** 容错归一化：坏数据不应该让应用起不来 */
function normalizeState(raw) {
  const state = defaultState();
  if (!raw || typeof raw !== 'object') return state;

  // 旧版没有分类显示选项，沿用逐项展示。
  if (raw.settings?.popupByCategory === undefined) state.settings.popupByCategory = false;

  if (raw.settings && typeof raw.settings === 'object') {
    const s = raw.settings;
    if (['auto', 'light', 'dark'].includes(s.theme)) state.settings.theme = s.theme;
    state.settings.defaultAdvanceDays = clampAdvance(s.defaultAdvanceDays, DEFAULT_SETTINGS.defaultAdvanceDays);
    const interval = Number(s.checkIntervalMinutes);
    if (Number.isFinite(interval)) state.settings.checkIntervalMinutes = Math.max(5, Math.min(1440, Math.round(interval)));
    for (const key of ['repeatDaily', 'popupEnabled', 'popupByCategory', 'soundEnabled', 'autoLaunch']) {
      if (typeof s[key] === 'boolean') state.settings[key] = s[key];
    }
    if (isYMD(s.lastBackupDate)) state.settings.lastBackupDate = s.lastBackupDate;
  }

  if (Array.isArray(raw.categories)) {
    const seen = new Set();
    const cleaned = [];
    for (const c of raw.categories) {
      if (!c || typeof c !== 'object') continue;
      const id = typeof c.id === 'string' ? c.id : '';
      const name = str(c.name, 40);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      cleaned.push({
        id,
        name,
        icon: str(c.icon, 8) || '📁',
        color: safeColor(c.color),
        defaultAdvanceDays: clampAdvance(c.defaultAdvanceDays, 7),
        builtin: Boolean(c.builtin),
        order: Number.isFinite(Number(c.order)) ? Number(c.order) : cleaned.length,
      });
    }
    if (cleaned.length) state.categories = cleaned;
  }

  const ids = new Set(state.categories.map((c) => c.id));
  if (!ids.has('uncategorized')) state.categories.push({ ...UNCATEGORIZED, order: state.categories.length });

  if (Array.isArray(raw.records)) {
    state.records = raw.records.map((r) => normalizeRecord(r, state.categories)).filter(Boolean);
  }

  if (Number.isFinite(Number(raw.version)) && Number(raw.version) < SCHEMA_VERSION) {
    state.version = SCHEMA_VERSION;
  }
  return state;
}

function sanitizeFileName(name) {
  let out = String(name || 'file').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!out) out = 'file';
  if (out.length > 120) {
    const ext = path.extname(out).slice(0, 20);
    out = out.slice(0, 120 - ext.length) + ext;
  }
  return out;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.attachmentsDir = path.join(dir, 'attachments');
    this.backupsDir = path.join(dir, 'backups');
    this.state = defaultState();
    this.recovered = false;
    this.corruptBackup = null;
    this._listeners = new Set();
  }

  init() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.attachmentsDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.state = this._load();
    this._dailyBackup();
    this.save();
    return this;
  }

  _load() {
    if (!fs.existsSync(this.file)) return defaultState();
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return normalizeState(raw);
    } catch (err) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const target = path.join(this.dir, `data.corrupt-${stamp}.json`);
      try {
        fs.renameSync(this.file, target);
        this.corruptBackup = target;
      } catch (_) {
        /* 备份失败也要能启动 */
      }
      this.recovered = true;
      return defaultState();
    }
  }

  _dailyBackup() {
    if (!fs.existsSync(this.file)) return;
    const today = todayYMD();
    const target = path.join(this.backupsDir, `data-${today}.json`);
    try {
      if (!fs.existsSync(target)) fs.copyFileSync(this.file, target);
      const files = fs.readdirSync(this.backupsDir)
        .filter((f) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .sort()
        .reverse();
      for (const old of files.slice(MAX_BACKUPS)) fs.rmSync(path.join(this.backupsDir, old), { force: true });
      this.state.settings.lastBackupDate = today;
    } catch (_) {
      /* 备份失败不阻塞启动 */
    }
  }

  save() {
    const payload = JSON.stringify(this.state, null, 2);
    const tmp = `${this.file}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      // Windows 上偶发 EPERM（杀毒软件占用），退化为直接写
      try {
        fs.writeFileSync(this.file, payload, 'utf8');
        fs.rmSync(tmp, { force: true });
      } catch (err2) {
        console.error('[store] 保存失败', err, err2);
        throw new Error('数据保存失败，请检查磁盘空间或权限');
      }
    }
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(reason) {
    for (const fn of this._listeners) {
      try {
        fn(reason, this.getState());
      } catch (err) {
        console.error('[store] listener error', err);
      }
    }
  }

  getState() {
    return {
      version: this.state.version,
      settings: { ...this.state.settings },
      categories: this.state.categories.map((c) => ({ ...c })),
      records: this.state.records.map((r) => ({
        ...r,
        extras: r.extras.map((e) => ({ ...e })),
        attachments: r.attachments.map((a) => ({ ...a })),
        reminder: { ...r.reminder },
      })),
      dataDir: this.dir,
      recovered: this.recovered,
    };
  }

  _category(id) {
    return this.state.categories.find((c) => c.id === id);
  }

  _touch() {
    this.save();
    this._emit('change');
  }

  // ---------- 记录 ----------

  saveRecord(input = {}) {
    const savedAt = new Date();
    const now = savedAt.toISOString();
    const existing = input.id ? this.state.records.find((r) => r.id === input.id) : null;
    const title = str(input.title, 200);
    if (!title) throw new Error('请填写项目名称');
    if (!isYMD(input.dueDate)) throw new Error('请选择有效的到期日期');
    if (input.startDate && !isYMD(input.startDate)) throw new Error('开始日期格式不正确');
    if (input.startDate && input.startDate > input.dueDate) throw new Error('开始日期不能晚于到期日期');

    const categoryId = this._category(input.categoryId) ? input.categoryId : 'uncategorized';
    const record = {
      id: existing ? existing.id : newRecordId(this.state.records, savedAt),
      title,
      categoryId,
      startDate: isYMD(input.startDate) ? input.startDate : '',
      dueDate: input.dueDate,
      priority: normalizePriority(input.priority === undefined ? existing?.priority : input.priority),
      advanceDays: clampAdvance(input.advanceDays, this.state.settings.defaultAdvanceDays),
      note: str(input.note, 2000),
      extras: normalizeExtras(input.extras),
      attachments: [],
      status: input.status === 'done' ? 'done' : 'active',
      reminder: existing ? { ...existing.reminder } : { lastNotifiedOn: null, notifiedDueDate: null, acknowledgedFor: null, snoozeUntil: null },
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };

    // 到期日变化后重新武装提醒
    if (existing && existing.dueDate !== record.dueDate) {
      record.reminder = { lastNotifiedOn: null, notifiedDueDate: null, acknowledgedFor: null, snoozeUntil: null };
    }

    record.attachments = this._materializeAttachments(record.id, input.attachments, existing);

    if (existing) {
      const index = this.state.records.findIndex((r) => r.id === existing.id);
      this.state.records[index] = record;
      this._cleanupRemovedAttachments(existing.attachments, record.attachments);
    } else {
      this.state.records.push(record);
    }
    this._touch();
    return { ...record };
  }

  _materializeAttachments(recordId, incoming, existing) {
    const result = [];
    for (const item of normalizeAttachments(incoming)) {
      if (item.path) {
        result.push({ name: item.name, path: item.path });
      } else if (item.sourcePath) {
        try {
          result.push(this._copyAttachment(recordId, item.sourcePath));
        } catch (err) {
          console.error('[store] 附件复制失败', item.sourcePath, err);
        }
      }
    }
    return result;
  }

  _copyAttachment(recordId, sourcePath) {
    const dir = path.join(this.attachmentsDir, recordId);
    fs.mkdirSync(dir, { recursive: true });
    const base = sanitizeFileName(path.basename(sourcePath));
    let target = path.join(dir, base);
    if (fs.existsSync(target)) {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      let i = 1;
      while (fs.existsSync(target)) target = path.join(dir, `${stem} (${i++})${ext}`);
    }
    fs.copyFileSync(sourcePath, target);
    return { name: path.basename(target), path: `attachments/${recordId}/${path.basename(target)}` };
  }

  _cleanupRemovedAttachments(before, after) {
    const keep = new Set(after.map((a) => a.path));
    for (const item of before || []) {
      if (item.path && !keep.has(item.path)) {
        try {
          fs.rmSync(path.join(this.dir, item.path), { force: true });
        } catch (_) { /* ignore */ }
      }
    }
  }

  deleteRecord(id) {
    const record = this.state.records.find((r) => r.id === id);
    if (!record) return false;
    this.state.records = this.state.records.filter((r) => r.id !== id);
    try {
      fs.rmSync(path.join(this.attachmentsDir, id), { recursive: true, force: true });
    } catch (_) { /* ignore */ }
    this._touch();
    return true;
  }

  setStatus(id, status) {
    const record = this.state.records.find((r) => r.id === id);
    if (!record) return false;
    record.status = status === 'done' ? 'done' : 'active';
    record.updatedAt = new Date().toISOString();
    this._touch();
    return true;
  }

  /** 完成保养类项目并按周期生成下一次到期日 */
  renewRecord(id, months) {
    const record = this.state.records.find((r) => r.id === id);
    if (!record) return null;
    const span = Math.max(1, Math.min(60, Math.round(Number(months) || 12)));
    const previousDue = record.dueDate;
    record.startDate = previousDue;
    record.dueDate = addMonths(previousDue, span);
    record.status = 'active';
    record.reminder = { lastNotifiedOn: null, notifiedDueDate: null, acknowledgedFor: null, snoozeUntil: null };
    record.updatedAt = new Date().toISOString();
    this._touch();
    return { ...record };
  }

  acknowledge(ids = []) {
    const today = todayYMD();
    let changed = 0;
    for (const record of this.state.records) {
      if (!ids.includes(record.id)) continue;
      record.reminder.acknowledgedFor = record.dueDate;
      record.reminder.lastNotifiedOn = today;
      record.reminder.snoozeUntil = null;
      record.updatedAt = new Date().toISOString();
      changed += 1;
    }
    if (changed) this._touch();
    return changed;
  }

  snooze(ids = [], minutes = 60) {
    const until = new Date(Date.now() + Math.max(1, Number(minutes) || 60) * 60000).toISOString();
    let changed = 0;
    for (const record of this.state.records) {
      if (!ids.includes(record.id)) continue;
      record.reminder.snoozeUntil = until;
      record.updatedAt = new Date().toISOString();
      changed += 1;
    }
    if (changed) this._touch();
    return changed;
  }

  markNotified(items) {
    const today = todayYMD();
    for (const item of items) {
      const record = this.state.records.find((r) => r.id === item.record.id);
      if (!record) continue;
      record.reminder.lastNotifiedOn = today;
      record.reminder.notifiedDueDate = record.dueDate;
    }
    this._touch();
  }

  // ---------- 分类 ----------

  saveCategory(input = {}) {
    const name = str(input.name, 40);
    if (!name) throw new Error('请填写分类名称');
    const existing = input.id ? this._category(input.id) : null;
    const duplicate = this.state.categories.find((c) => c.name === name && c.id !== (existing && existing.id));
    if (duplicate) throw new Error('已存在同名分类');
    const category = {
      id: existing ? existing.id : `cat-${crypto.randomUUID().slice(0, 8)}`,
      name,
      icon: str(input.icon, 8) || '📁',
      color: safeColor(input.color),
      defaultAdvanceDays: clampAdvance(input.defaultAdvanceDays, this.state.settings.defaultAdvanceDays),
      builtin: existing ? existing.builtin : false,
      order: existing ? existing.order : this.state.categories.length,
    };
    if (existing) {
      const index = this.state.categories.findIndex((c) => c.id === existing.id);
      this.state.categories[index] = category;
    } else {
      this.state.categories.push(category);
    }
    this._touch();
    return { ...category };
  }

  deleteCategory(id) {
    if (id === 'uncategorized') throw new Error('“未分类”不能删除');
    const exists = this._category(id);
    if (!exists) return false;
    if (!this._category('uncategorized')) {
      this.state.categories.push({ ...UNCATEGORIZED, order: this.state.categories.length });
    }
    let moved = 0;
    for (const record of this.state.records) {
      if (record.categoryId === id) {
        record.categoryId = 'uncategorized';
        moved += 1;
      }
    }
    this.state.categories = this.state.categories.filter((c) => c.id !== id);
    this._touch();
    return { moved };
  }

  // ---------- 设置 ----------

  updateSettings(patch = {}) {
    const s = this.state.settings;
    if (['auto', 'light', 'dark'].includes(patch.theme)) s.theme = patch.theme;
    if (patch.defaultAdvanceDays !== undefined) s.defaultAdvanceDays = clampAdvance(patch.defaultAdvanceDays, s.defaultAdvanceDays);
    if (patch.checkIntervalMinutes !== undefined) {
      const n = Number(patch.checkIntervalMinutes);
      if (Number.isFinite(n)) s.checkIntervalMinutes = Math.max(5, Math.min(1440, Math.round(n)));
    }
    for (const key of ['repeatDaily', 'popupEnabled', 'popupByCategory', 'soundEnabled', 'autoLaunch']) {
      if (typeof patch[key] === 'boolean') s[key] = patch[key];
    }
    this._touch();
    return { ...s };
  }

  // ---------- 导入导出 ----------

  exportPayload() {
    return {
      app: 'project-reminder',
      version: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: { ...this.state.settings },
      categories: this.state.categories.map((c) => ({ ...c })),
      records: this.getState().records,
    };
  }

  importPayload(payload, mode = 'merge') {
    if (!payload || !Array.isArray(payload.records)) throw new Error('文件格式不正确：缺少记录列表');
    const incoming = normalizeState({
      version: payload.version,
      settings: payload.settings,
      categories: Array.isArray(payload.categories) ? payload.categories : this.state.categories,
      records: payload.records,
    });
    if (mode === 'replace') {
      this.state.categories = incoming.categories;
      this.state.records = incoming.records;
      if (payload.settings) this.state.settings = { ...incoming.settings, lastBackupDate: this.state.settings.lastBackupDate };
      this._touch();
      return { added: incoming.records.length, skipped: 0, categoriesAdded: incoming.categories.length };
    }
    const catIds = new Set(this.state.categories.map((c) => c.id));
    let categoriesAdded = 0;
    for (const c of incoming.categories) {
      if (catIds.has(c.id) || c.id === 'uncategorized') continue;
      this.state.categories.push(c);
      catIds.add(c.id);
      categoriesAdded += 1;
    }
    const ids = new Set(this.state.records.map((r) => r.id));
    let added = 0;
    let skipped = 0;
    for (const record of incoming.records) {
      if (ids.has(record.id)) {
        skipped += 1;
        continue;
      }
      this.state.records.push(record);
      ids.add(record.id);
      added += 1;
    }
    this._touch();
    return { added, skipped, categoriesAdded };
  }

  // ---------- 附件 ----------

  resolveAttachment(relPath) {
    const abs = path.resolve(this.dir, relPath);
    const root = path.resolve(this.dir);
    if (!abs.startsWith(root + path.sep)) throw new Error('附件路径非法');
    return abs;
  }

  copyAttachmentToRecord(recordId, sourcePath) {
    return this._copyAttachment(recordId, sourcePath);
  }
}

module.exports = {
  BUILTIN_CATEGORIES,
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  Store,
  defaultState,
  normalizeState,
  sanitizeFileName,
};
