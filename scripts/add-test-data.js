'use strict';

/**
 * 一键插入 10 条测试数据：2 条已完成、2 条逾期、其余临近到期（今天/1/2/3/6/10 天后）。
 * 到期日按「运行当天」相对计算，所以在任何机器上跑都能得到同样的分布。
 *
 *   node scripts/add-test-data.js                      # 写入正式数据目录 %APPDATA%\项目提醒器
 *   node scripts/add-test-data.js --data-dir=.tmp/x    # 写入指定目录（自动化测试用）
 *   node scripts/add-test-data.js --export=out.json    # 只生成可「导入 JSON」的文件，不碰数据目录
 *   node scripts/add-test-data.js --clean              # 删除之前插入的测试数据
 *   node scripts/add-test-data.js --dry-run            # 只打印，不写盘
 *
 * 重复执行是安全的：脚本会先按 id 清理上一轮插入的测试数据再重新插入，
 * 这样每次都能拿到「相对今天」的新日期；正式数据只会多一份自动快照备份。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, defaultState } = require('../main/store.js');
const { addDays, todayYMD, daysBetween } = require('../main/reminders.js');

const TAG_FILE = '.test-data.json';
const SNAPSHOT_PREFIX = 'data-before-test-';

function parseArgs(argv) {
  const out = { dataDir: null, export: null, clean: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (arg.includes('=')) return arg.slice(arg.indexOf('=') + 1);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        i += 1;
        return next;
      }
      return '';
    };
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--clean') out.clean = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg.startsWith('--data-dir')) out.dataDir = value();
    else if (arg.startsWith('--export')) out.export = value();
    else {
      console.error(`未知参数：${arg}`);
      process.exit(2);
    }
  }
  return out;
}

function defaultDataDir() {
  const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, '项目提醒器');
}

/** 写盘前把原 data.json 拷到 backups/，回滚时直接复制回去即可 */
function snapshotBeforeWrite(dir) {
  const file = path.join(dir, 'data.json');
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = `${SNAPSHOT_PREFIX}${stamp}.json`;
  try {
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
    fs.copyFileSync(file, path.join(dir, 'backups', name));
    return `backups/${name}`;
  } catch (err) {
    console.error('[test-data] 快照备份失败（继续执行）:', err.message);
    return null;
  }
}

function readTagged(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, TAG_FILE), 'utf8'));
    return Array.isArray(raw && raw.ids) ? raw.ids : [];
  } catch (_) {
    return [];
  }
}

function writeTagged(dir, ids) {
  try {
    fs.writeFileSync(
      path.join(dir, TAG_FILE),
      JSON.stringify({ insertedAt: new Date().toISOString(), ids }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.error('[test-data] 写入标记文件失败（下次可能重复插入）:', err.message);
  }
}

/** 10 条：2 已完成 / 2 逾期 / 6 临近到期，分布在不同分类与提前天数 */
function buildPlan(store) {
  const today = todayYMD();
  const d = (offset) => addDays(today, offset);
  const has = (id) => store.state.categories.some((c) => c.id === id);
  const cat = (id) => (has(id) ? id : 'uncategorized');

  return [
    {
      title: '采购合同（2026 Q1 备件）',
      categoryId: cat('contract'),
      startDate: d(-120),
      dueDate: d(-3),
      advanceDays: 7,
      note: '供应商已发货，验收合格后走付款流程。',
      extras: [
        { key: '合同编号', value: 'PUR-2026-013' },
        { key: '对方单位', value: '苏州恒力机电' },
      ],
    },
    {
      title: '车辆年检（沪A·8F672）',
      categoryId: cat('vehicle'),
      startDate: d(-360),
      dueDate: d(-1),
      advanceDays: 15,
      note: '行驶证、交强险保单已备好，检测站需提前一天预约。',
      extras: [
        { key: '车型', value: '奥迪 A6L' },
        { key: '里程', value: '63,200 km' },
      ],
    },
    {
      title: '物业费缴纳（第四季度）',
      categoryId: cat('uncategorized'),
      dueDate: d(0),
      advanceDays: 3,
      note: '物业已发催缴短信，微信小程序直接支付即可。',
    },
    {
      title: '质量体系认证年审',
      categoryId: cat('contract'),
      dueDate: d(1),
      advanceDays: 7,
      note: '审核老师下周三上门，需准备内审记录与整改报告。',
      extras: [{ key: '证书编号', value: 'ISO-9001-2026' }],
    },
    {
      title: '服务器托管续费',
      categoryId: cat('uncategorized'),
      dueDate: d(2),
      advanceDays: 3,
      note: '机房年付有 9 折，走公司对公转账。',
    },
    {
      title: '商标续展（第 35 类）',
      categoryId: cat('contract'),
      dueDate: d(3),
      advanceDays: 7,
      note: '代理机构已出方案，需盖章回传扫描件。',
    },
    {
      title: '车辆保养（沪A·8F672）',
      categoryId: cat('vehicle'),
      startDate: d(-95),
      dueDate: d(6),
      advanceDays: 15,
      note: '机油机滤 + 空调滤芯，顺带检查刹车片。',
      extras: [{ key: '门店', value: '永达 4S 店' }],
    },
    {
      title: '年度审计报告',
      categoryId: cat('contract'),
      startDate: d(-300),
      dueDate: d(10),
      advanceDays: 15,
      note: '会计事务所初稿已出，待补充银行流水。',
    },
    {
      title: '社保基数申报（已完成）',
      categoryId: cat('uncategorized'),
      dueDate: d(-12),
      advanceDays: 3,
      status: 'done',
      note: '上月已在一网通办完成申报，无需再处理。',
    },
    {
      title: '办公室租赁合同续签（已完成）',
      categoryId: cat('contract'),
      startDate: d(-365),
      dueDate: d(-20),
      advanceDays: 30,
      status: 'done',
      note: '已续签 3 年，押金沿用原合同。',
    },
  ];
}

/** 中文在终端占两列，按显示宽度补空格才能对齐 */
function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += wide ? 2 : 1;
  }
  return width;
}

function padDisplay(text, width) {
  const gap = width - displayWidth(text);
  return gap > 0 ? `${text}${' '.repeat(gap)}` : String(text);
}

function describeRow(store, index, item) {
  const today = todayYMD();
  const left = daysBetween(today, item.dueDate);
  const category = store.state.categories.find((c) => c.id === item.categoryId);
  const state = item.status === 'done' ? '已完成' : left < 0 ? `逾期 ${-left} 天` : left === 0 ? '今天到期' : `还有 ${left} 天`;
  const title = `${String(index + 1).padStart(2)}. ${item.title}`;
  return `  ${padDisplay(title, 40)} ${padDisplay(category ? category.name : '未分类', 10)} 到期 ${item.dueDate}  ${state}`;
}

function insertAll(store, plan, { dryRun }) {
  const inserted = [];
  const skipped = [];
  if (dryRun) return { inserted: plan, skipped };
  const existingTitles = new Set(store.state.records.map((r) => r.title));
  for (const item of plan) {
    if (existingTitles.has(item.title)) {
      skipped.push(item);
      continue;
    }
    const saved = store.saveRecord(item);
    inserted.push(saved);
    existingTitles.add(saved.title);
  }
  return { inserted, skipped };
}

function removeTagged(store) {
  const ids = readTagged(store.dir);
  let removed = 0;
  for (const id of ids) {
    if (store.deleteRecord(id)) removed += 1;
  }
  writeTagged(store.dir, []);
  return removed;
}

function runExport(target, dryRun) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gly-testdata-'));
  try {
    const store = new Store(tmpDir).init();
    const plan = buildPlan(store);
    const { inserted } = insertAll(store, plan, {});
    // 固定 id，保证多次「合并导入」不会产生重复项目
    inserted.forEach((record, index) => {
      record.id = `test-rec-${String(index + 1).padStart(2, '0')}`;
    });
    const payload = store.exportPayload();
    payload.records = inserted;
    if (!dryRun) {
      fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
      fs.writeFileSync(path.resolve(target), JSON.stringify(payload, null, 2), 'utf8');
    }
    return { count: inserted.length, plan, store };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log([
      '用法：node scripts/add-test-data.js [选项]',
      '',
      '  --data-dir=<目录>   写入指定数据目录（默认 %APPDATA%\\项目提醒器）',
      '  --export=<文件>     只生成可「导入 JSON」的文件，不写任何数据目录',
      '  --clean             删除之前插入的测试数据',
      '  --dry-run           只打印将要插入的内容，不写盘',
      '  -h, --help          显示本帮助',
    ].join('\n'));
    return;
  }

  const dir = path.resolve(args.dataDir || defaultDataDir());

  if (args.export) {
    const result = runExport(args.export, args.dryRun);
    console.log(`已生成可导入的测试数据（${result.count} 条）：${path.resolve(args.export)}`);
    console.log('在另一台电脑上：打开程序 → 设置 → 从 JSON 导入（合并）→ 选这个文件。');
    result.plan.forEach((item, index) => console.log(describeRow(result.store, index, item)));
    return;
  }

  const preexisting = fs.existsSync(path.join(dir, 'data.json'));
  if (!args.dryRun && !args.clean && preexisting) {
    const snap = snapshotBeforeWrite(dir);
    if (snap) console.log(`已快照原数据：${snap}`);
  }
  // dry-run 不碰磁盘：用内存里的默认状态生成计划
  const store = args.dryRun ? { dir, state: defaultState() } : new Store(dir).init();
  const plan = buildPlan(store);

  if (args.clean) {
    if (args.dryRun) {
      console.log(`将删除测试数据 ${readTagged(dir).length} 条（--dry-run 未执行）`);
      return;
    }
    const removed = removeTagged(store);
    console.log(`已删除测试数据 ${removed} 条，数据目录：${dir}`);
    console.log(`当前共 ${store.state.records.length} 条项目。`);
    return;
  }

  const before = Array.isArray(store.state.records) ? store.state.records.length : 0;
  const cleaned = args.dryRun ? 0 : removeTagged(store);
  const { inserted, skipped } = insertAll(store, plan, { dryRun: args.dryRun });
  if (!args.dryRun) writeTagged(dir, inserted.map((r) => r.id));

  console.log(`\n数据目录：${dir}`);
  console.log(`原有项目 ${before - cleaned} 条${cleaned ? `（已先清理上一轮测试数据 ${cleaned} 条）` : ''}`);
  console.log(`\n本次${args.dryRun ? '将插入（未写盘）' : '已插入'} ${inserted.length} 条${skipped.length ? `，跳过同名 ${skipped.length} 条` : ''}：`);
  plan.forEach((item, index) => console.log(describeRow(store, index, item)));

  if (args.dryRun) {
    console.log('\n（--dry-run：未写入任何文件）');
    return;
  }

  const active = store.state.records.filter((r) => r.status !== 'done');
  const overdue = active.filter((r) => r.dueDate < todayYMD()).length;
  const today = active.filter((r) => r.dueDate === todayYMD()).length;
  console.log(
    `\n统计：共 ${store.state.records.length} 条｜逾期 ${overdue}｜今天到期 ${today}｜已完成 ${store.state.records.length - active.length}`
  );
  console.log('\n提示：如果程序正在运行，请先退出（托盘图标右键 → 退出）再重新打开，才能看到新数据。');
  if (!process.env.PR_DATA_DIR && !args.dataDir) {
    console.log('（本脚本默认写入正式数据目录；只想试跑可加 --data-dir=.tmp/test-data）');
  }
}

if (require.main === module) main();

module.exports = { buildPlan, displayWidth, insertAll, main };
