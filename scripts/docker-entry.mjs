// Docker 一键自托管入口：零外部依赖静态文件服务器（支持 gzip + 强缓存）+ 内置每日 07:00 定时抓取
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createGzip } from 'node:zlib';

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_DIR = path.resolve('public');
const DATA_DIR = path.resolve(process.env.SITE_DATA_DIR ?? 'data');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

let running = false;
function runPipeline() {
  if (running) return;
  running = true;
  console.log(`[${new Date().toISOString()}] 启动每日抓取管线…`);
  const child = spawn(process.execPath, ['brief.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, SITE_DATA_DIR: DATA_DIR, PREV_DATA_DIR: DATA_DIR },
  });
  child.on('exit', (code) => {
    running = false;
    console.log(`[${new Date().toISOString()}] 抓取管线结束（exit ${code}）`);
  });
}

// 首次启动若无数据，立即抓第一期；随后每天北京时间 07:00 自动跑
if (!existsSync(path.join(DATA_DIR, 'latest.json'))) {
  runPipeline();
}
let lastRunDay = '';
setInterval(() => {
  const now = new Date();
  const day = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (hour === 7 && lastRunDay !== day) {
    lastRunDay = day;
    runPipeline();
  }
}, 60_000);

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('..')) return null;
  if (clean.startsWith('/data/')) {
    const p = path.join(DATA_DIR, clean.slice('/data/'.length));
    return existsSync(p) && statSync(p).isFile() ? p : null;
  }
  const candidate = path.join(PUBLIC_DIR, clean === '/' ? 'index.html' : clean);
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  const withIndex = path.join(candidate, 'index.html');
  if (existsSync(withIndex) && statSync(withIndex).isFile()) return withIndex;
  return null;
}

http.createServer((req, res) => {
  const file = resolveFile(req.url || '/');
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(file);
  const headers = {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control': file.includes('_next') ? 'public, max-age=31536000, immutable' : 'public, max-age=60',
  };
  const acceptGzip = String(req.headers['accept-encoding'] ?? '').includes('gzip');
  const compressible = ['.html', '.js', '.css', '.json', '.svg', '.webmanifest', '.txt'].includes(ext);
  if (acceptGzip && compressible) {
    headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    createReadStream(file).pipe(createGzip()).pipe(res);
  } else {
    res.writeHead(200, headers);
    createReadStream(file).pipe(res);
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log(`morning-brief 已启动：http://localhost:${PORT}`);
});
