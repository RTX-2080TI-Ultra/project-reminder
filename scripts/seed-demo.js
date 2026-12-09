/**
 * 生成演示数据：node scripts/seed-demo.js [--data-dir 目录]
 * 用于本地截图/手动体验，不会影响正式数据。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../main/store.js');

const ROOT = path.resolve(__dirname, '..');

function argValue(name) {
  const prefix = `--${name}=`;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith(prefix)) return args[i].slice(prefix.length);
    if (args[i] === `--${name}`) return args[i + 1];
  }
  return null;
}

function ymd(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(base, n) {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + n);
  return ymd(d);
}

const dataDir = path.resolve(ROOT, argValue('data-dir') || '.tmp/demo-data');
fs.rmSync(dataDir, { recursive: true, force: true });

const store = new Store(dataDir).init();
const today = new Date();

const insurance = store.saveCategory({ name: '保险年检', icon: '🛡️', color: '#F59E0B', defaultAdvanceDays: 30 });
const device = store.saveCategory({ name: '设备维护', icon: '🛠️', color: '#06B6D4', defaultAdvanceDays: 10 });

const seed = [
  {
    title: '办公楼租赁合同',
    categoryId: 'contract',
    startDate: addDays(today, -300),
    dueDate: addDays(today, 3),
    advanceDays: 7,
    note: '续租需提前一个月书面申请，押金条款待确认。',
    extras: [
      { key: '合同编号', value: 'HT-2026-018' },
      { key: '对方单位', value: '星河物业' },
      { key: '负责人', value: '张敏' },
    ],
  },
  {
    title: '车辆保养（沪A·8F672）',
    categoryId: 'vehicle',
    startDate: addDays(today, -95),
    dueDate: addDays(today, 12),
    advanceDays: 15,
    note: '更换机油机滤，检查刹车片与轮胎磨损。',
    extras: [
      { key: '车型', value: '奥迪 A6L' },
      { key: '里程', value: '63,200 km' },
      { key: '门店', value: '永达 4S 店' },
    ],
  },
  {
    title: '消防设备年检',
    categoryId: device.id,
    startDate: addDays(today, -340),
    dueDate: addDays(today, -2),
    advanceDays: 7,
    note: '物业已催办，尽快预约检测机构上门。',
    extras: [{ key: '检测机构', value: '沪安消防' }],
  },
  {
    title: '营业执照续期',
    categoryId: 'uncategorized',
    dueDate: addDays(today, 30),
    advanceDays: 30,
    note: '线上一网通办提交，需要法人身份证扫描件。',
  },
  {
    title: '商业车险续保',
    categoryId: insurance.id,
    dueDate: addDays(today, 7),
    advanceDays: 15,
    note: '对比三家报价后确认，重点看三者险额度。',
    extras: [{ key: '保单号', value: 'PICC-2026-9911' }],
  },
  {
    title: '年度审计报告',
    categoryId: 'contract',
    startDate: addDays(today, -400),
    dueDate: addDays(today, -10),
    advanceDays: 7,
    status: 'done',
    note: '已提交并归档至共享盘。',
  },
];

for (const record of seed) {
  store.saveRecord(record);
}

const state = store.getState();
console.log(`demo data: ${dataDir}`);
console.log(`records: ${state.records.length}, categories: ${state.categories.length}`);
