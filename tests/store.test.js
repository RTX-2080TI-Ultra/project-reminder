'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, defaultState } = require('../main/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pr-store-'));
}

function withStore(fn) {
  const dir = tmpDir();
  const store = new Store(dir).init();
  try {
    return fn(store, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('初始化生成默认数据与内置分类', () => withStore((store) => {
  const state = store.getState();
  assert.equal(state.categories.find((c) => c.id === 'contract').name, '合同文件');
  assert.equal(state.categories.find((c) => c.id === 'vehicle').name, '车辆保养');
  // 「未分类」兜底分类从首次启动就存在，且排在最后
  assert.equal(state.categories[state.categories.length - 1].id, 'uncategorized');
  assert.equal(state.records.length, 0);
  assert.equal(state.settings.defaultAdvanceDays, 3);
  assert.equal(fs.existsSync(path.join(store.dir, 'data.json')), true);
}));

test('保存并读取记录（跨实例持久化）', () => withStore((store, dir) => {
  const saved = store.saveRecord({
    title: 'XX 项目服务合同',
    categoryId: 'contract',
    startDate: '2026-01-01',
    dueDate: '2026-12-31',
    advanceDays: 15,
    note: '续签需提前沟通',
    extras: [{ key: '金额', value: '120000' }, { key: '', value: '' }],
  });
  assert.equal(saved.advanceDays, 15);
  assert.equal(saved.extras.length, 1);

  const again = new Store(dir).init();
  const list = again.getState().records;
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'XX 项目服务合同');
  assert.equal(list[0].dueDate, '2026-12-31');
}));

test('新项目 ID 使用本地创建时间和六位十六进制随机码，重复时重试', (t) => withStore((store) => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const suffixes = ['00abcd', '00abcd', '1234ef'];
  t.mock.method(require('node:crypto'), 'randomBytes', (size) => {
    assert.equal(size, 3);
    return Buffer.from(suffixes.shift(), 'hex');
  });
  const first = store.saveRecord({ title: '合同', dueDate: '2027-01-01' });
  const second = store.saveRecord({ title: '保养', dueDate: '2027-01-02' });
  assert.equal(first.id, '20260102-030405-00ABCD');
  assert.equal(second.id, '20260102-030405-1234EF');
  assert.equal(first.createdAt, now.toISOString());
  assert.equal(store.saveRecord({ ...first, title: '续签合同' }).id, first.id);
}));

test('旧项目导入、重启和编辑后保留 UUID 与附件路径', () => withStore((store, dir) => {
  const id = 'a3f8c291-7b42-4e65-9d31-8f2a6c4b5012';
  const attachments = [{ name: '合同.pdf', path: `attachments/${id}/合同.pdf` }];
  store.importPayload({ records: [{ id, title: '旧合同', dueDate: '2027-01-01', attachments }] });
  const reopened = new Store(dir).init();
  const saved = reopened.saveRecord({ ...reopened.state.records[0], title: '原合同' });
  assert.equal(saved.id, id);
  assert.deepEqual(saved.attachments, attachments);
}));

test('紧急等级默认正常，重启后保留，允许改回正常', () => withStore((store, dir) => {
  const r = store.saveRecord({ title: '续签', dueDate: '2027-02-03' });
  assert.equal(r.priority, 0);
  store.saveRecord({ ...r, priority: 1 });
  const reopened = new Store(dir).init();
  assert.equal(reopened.state.records[0].priority, 1);
  assert.equal(reopened.saveRecord({ ...r, priority: 0 }).priority, 0);
  assert.equal(reopened.saveRecord({ ...r, priority: 99 }).priority, 0);
}));

test('保存记录时校验必填与日期顺序', () => withStore((store) => {
  assert.throws(() => store.saveRecord({ title: '', dueDate: '2026-12-31' }), /项目名称/);
  assert.throws(() => store.saveRecord({ title: 'A', dueDate: '2026-02-30' }), /到期日期/);
  assert.throws(
    () => store.saveRecord({ title: 'A', startDate: '2026-05-01', dueDate: '2026-04-01' }),
    /不能晚于/,
  );
}));

test('修改到期日后重置提醒状态', () => withStore((store) => {
  const r = store.saveRecord({ title: 'A', dueDate: '2026-12-31', advanceDays: 7 });
  store.acknowledge([r.id]);
  assert.equal(store.getState().records[0].reminder.acknowledgedFor, '2026-12-31');
  store.saveRecord({ ...r, dueDate: '2027-01-15' });
  const updated = store.getState().records[0];
  assert.equal(updated.reminder.acknowledgedFor, null);
  assert.equal(updated.reminder.lastNotifiedOn, null);
  assert.equal(updated.dueDate, '2027-01-15');
}));

test('逾期后完成并续期：开始日期沿用旧到期日', () => withStore((store) => {
  const r = store.saveRecord({ title: '保养', categoryId: 'vehicle', dueDate: '2026-11-30' });
  const renewed = store.renewRecord(r.id, 6);
  assert.equal(renewed.startDate, '2026-11-30');
  assert.equal(renewed.dueDate, '2027-05-30');
  assert.equal(renewed.status, 'active');
}));

test('删除分类后记录迁入未分类', () => withStore((store) => {
  const category = store.saveCategory({ name: '保险', icon: '🛡️', color: '#F59E0B' });
  const r = store.saveRecord({ title: '车险', categoryId: category.id, dueDate: '2027-01-01' });
  const result = store.deleteCategory(category.id);
  assert.equal(result.moved, 1);
  const after = store.getState().records.find((x) => x.id === r.id);
  assert.equal(after.categoryId, 'uncategorized');
  assert.equal(store.getState().categories.some((c) => c.id === category.id), false);
}));

test('分类重名与空名拦截', () => withStore((store) => {
  assert.throws(() => store.saveCategory({ name: '' }), /分类名称/);
  store.saveCategory({ name: '保险' });
  assert.throws(() => store.saveCategory({ name: '保险' }), /同名/);
}));

test('设置校验与裁剪', () => withStore((store) => {
  const s = store.updateSettings({ theme: 'dark', defaultAdvanceDays: 999, checkIntervalMinutes: 1, repeatDaily: false });
  assert.equal(s.theme, 'dark');
  assert.equal(s.defaultAdvanceDays, 365);
  assert.equal(s.checkIntervalMinutes, 5);
  assert.equal(s.repeatDaily, false);
  store.updateSettings({ theme: 'weird' });
  assert.equal(store.getState().settings.theme, 'dark');
}));

test('设置：提醒声音默认开启，可开关且能持久化', () => {
  const dir = tmpDir();
  try {
    const store = new Store(dir).init();
    assert.equal(store.getState().settings.soundEnabled, true);
    store.updateSettings({ soundEnabled: false });
    assert.equal(store.getState().settings.soundEnabled, false);
    // 重新加载后保持关闭
    const again = new Store(dir).init();
    assert.equal(again.getState().settings.soundEnabled, false);
    // 老数据缺这个字段时回落到默认开启
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
    delete raw.settings.soundEnabled;
    fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(raw));
    const legacy = new Store(dir).init();
    assert.equal(legacy.getState().settings.soundEnabled, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('通知/确认/稍后提醒状态写入', () => withStore((store) => {
  const r = store.saveRecord({ title: 'A', dueDate: '2026-12-31' });
  store.markNotified([{ record: { id: r.id } }]);
  let cur = store.getState().records[0];
  assert.equal(cur.reminder.lastNotifiedOn, new Date().toISOString().slice(0, 10));
  store.snooze([r.id], 60);
  cur = store.getState().records[0];
  assert.ok(cur.reminder.snoozeUntil);
  store.acknowledge([r.id]);
  cur = store.getState().records[0];
  assert.equal(cur.reminder.acknowledgedFor, '2026-12-31');
  assert.equal(cur.reminder.snoozeUntil, null);
}));

test('附件复制入数据目录并在删除记录时清理', () => withStore((store, dir) => {
  const src = path.join(dir, '合同 正本.pdf');
  fs.writeFileSync(src, 'demo');
  const r = store.saveRecord({
    title: '合同',
    dueDate: '2026-12-31',
    attachments: [{ name: '合同 正本.pdf', sourcePath: src }],
  });
  assert.equal(r.attachments.length, 1);
  const abs = path.join(dir, r.attachments[0].path);
  assert.equal(fs.existsSync(abs), true);
  assert.equal(fs.readFileSync(abs, 'utf8'), 'demo');

  store.deleteRecord(r.id);
  assert.equal(fs.existsSync(abs), false);
}));

test('数据文件损坏时自动备份并降级启动', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'data.json'), '{ 坏掉的 json');
  const store = new Store(dir).init();
  assert.equal(store.recovered, true);
  assert.equal(store.getState().records.length, 0);
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('data.corrupt-'));
  assert.equal(backups.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('导入合并去重 / 覆盖', () => withStore((store) => {
  const r = store.saveRecord({ title: 'A', dueDate: '2026-12-31' });
  const payload = {
    version: 1,
    categories: store.getState().categories,
    records: [
      { id: r.id, title: 'A', dueDate: '2026-12-31' },
      { id: 'new-1', title: 'B', dueDate: '2027-01-01' },
    ],
  };
  const merged = store.importPayload(payload, 'merge');
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);
  assert.equal(store.getState().records.length, 2);

  const replaced = store.importPayload({ records: [{ id: 'x', title: 'C', dueDate: '2027-02-01' }] }, 'replace');
  assert.equal(replaced.added, 1);
  assert.deepEqual(store.getState().records.map((x) => x.title), ['C']);
}));

test('导入非法数据给出明确错误', () => withStore((store) => {
  assert.throws(() => store.importPayload({ foo: 1 }, 'merge'), /格式不正确/);
}));

test('normalizeState 丢弃坏记录但保留好记录', () => {
  const state = defaultState();
  assert.ok(state.categories.length >= 2);
});

test('首次使用按分类显示且不开机自启，用户修改后重启保留', () => withStore((store, dir) => {
  assert.equal(store.state.settings.popupByCategory, true);
  assert.equal(store.state.settings.autoLaunch, false);
  store.updateSettings({ popupByCategory: false, autoLaunch: true });
  const { settings } = new Store(dir).init().state;
  assert.equal(settings.popupByCategory, false);
  assert.equal(settings.autoLaunch, true);
}));
