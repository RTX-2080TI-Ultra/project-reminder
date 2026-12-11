/* 把 README.md 转成适合浏览器打印的 HTML（由 Edge 无头模式输出 PDF）
   用法：node scripts/build-readme-pdf.js [输出 html 路径] */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'README.md');
const OUT = path.resolve(ROOT, process.argv[2] || '.tmp/readme-print.html');

function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function urlOf(target) {
  if (/^(https?:|mailto:|data:)/i.test(target)) return target;
  const abs = path.resolve(ROOT, target);
  return pathToFileURL(abs).href;
}

function inline(text) {
  let s = esc(text);
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => `<img src="${urlOf(src)}" alt="${alt}" />`);
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => `<a href="${urlOf(href)}">${label}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  return s;
}

function render(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*$/.test(line)) { i += 1; continue; }

    // 代码块
    if (/^```/.test(line.trim())) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // 分隔线
    if (/^---+$/.test(line.trim())) { out.push('<hr />'); i += 1; continue; }

    // 表格
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      out.push('<table><thead><tr>' + head.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') +
        '</tbody></table>');
      continue;
    }

    // 引用
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      out.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`);
      continue;
    }

    // 列表（最多两层）
    if (/^\s*[-*]\s+/.test(line)) {
      let level = 0;
      let html = '';
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const m = /^(\s*)[-*]\s+(.*)$/.exec(lines[i]);
        const indent = Math.floor(m[1].length / 2);
        while (level < indent) { html += '<ul>'; level += 1; }
        while (level > indent) { html += '</ul>'; level -= 1; }
        html += `<li>${inline(m[2])}</li>`;
        i += 1;
      }
      while (level > 0) { html += '</ul>'; level -= 1; }
      out.push(`<ul>${html}</ul>`);
      continue;
    }

    // 普通段落
    const buf = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) && !/^```/.test(lines[i].trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) &&
      !/^\s*\|/.test(lines[i]) && !/^---+$/.test(lines[i].trim())) {
      buf.push(lines[i]);
      i += 1;
    }
    out.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  return out.join('\n');
}

const md = fs.readFileSync(SRC, 'utf8');
const body = render(md);

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>格远·事件提醒 · 使用说明</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #1b2333; font-family: "Microsoft YaHei", "Microsoft YaHei UI", "Segoe UI", sans-serif; font-size: 12.5px; line-height: 1.75; }
  h1 { font-size: 26px; margin: 0 0 14px; padding-bottom: 10px; border-bottom: 2px solid #5b7cfa; }
  h2 { font-size: 18px; margin: 24px 0 10px; padding-left: 9px; border-left: 4px solid #5b7cfa; }
  h3 { font-size: 15px; margin: 18px 0 8px; }
  p { margin: 8px 0; }
  code { background: #f1f4f9; padding: 1px 5px; border-radius: 4px; font-family: Consolas, "Courier New", monospace; font-size: 11.5px; }
  pre { background: #f6f8fc; border: 1px solid #e7eaf1; border-radius: 8px; padding: 10px 12px; white-space: pre-wrap; word-break: break-word; }
  pre code { background: none; padding: 0; font-size: 11px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; }
  th, td { border: 1px solid #dfe4ec; padding: 6px 8px; font-size: 11.5px; vertical-align: middle; }
  th { background: #f3f5fa; text-align: center; }
  td img, p img { max-width: 100%; border: 1px solid #e7eaf1; border-radius: 8px; }
  blockquote { margin: 10px 0; padding: 8px 12px; border-left: 4px solid #c7d0e0; background: #f7f9fc; color: #5a6478; }
  a { color: #3b5bdb; text-decoration: none; }
  hr { border: none; border-top: 1px solid #e7eaf1; margin: 18px 0; }
  h1, h2, h3 { page-break-after: avoid; }
  img, table, pre, blockquote { page-break-inside: avoid; }
  .footer { margin-top: 26px; padding-top: 10px; border-top: 1px solid #e7eaf1; color: #8b95a8; font-size: 10.5px; text-align: center; }
</style>
</head>
<body>
${body}
<div class="footer">格远·事件提醒 v1.1.2 · 使用说明 · 数据保存在本机，不会上传</div>
</body>
</html>`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log('html written:', OUT);
console.log('html bytes:', Buffer.byteLength(html, 'utf8'));
