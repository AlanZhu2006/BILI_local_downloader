const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const youtubedl = require('youtube-dl-exec');

const app = express();
const port = Number(process.env.PORT || 5177);
const rootDir = __dirname;
const publicDir = path.join(rootDir, 'public');
const downloadDir = path.join(rootDir, 'downloads');
const jobs = new Map();
const browserHeaders = [
  'Origin:https://www.bilibili.com',
  'Referer:https://www.bilibili.com',
  'User-Agent:Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
];

fs.mkdirSync(downloadDir, { recursive: true });

app.use(express.json({ limit: '1mb' }));
app.use(express.static(publicDir));
app.use('/downloads', express.static(downloadDir, {
  fallthrough: false,
  setHeaders(res, filePath) {
    const filename = encodeURIComponent(path.basename(filePath));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  }
}));

function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('请输入 B 站链接');
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const parsed = new URL(candidate);
  const host = parsed.hostname.toLowerCase();
  const allowed = [
    'bilibili.com',
    'b23.tv',
    'bilibili.tv'
  ].some(domain => host === domain || host.endsWith(`.${domain}`));
  if (!allowed) throw new Error('只支持 bilibili.com、b23.tv 或 bilibili.tv 链接');
  return parsed.toString();
}

function cookieFlags(source) {
  if (!source || source === 'none') return {};
  return { cookiesFromBrowser: source };
}

function formatFlags(quality) {
  if (quality === 'audio') {
    return {
      extractAudio: true,
      audioFormat: 'mp3',
      audioQuality: 0
    };
  }
  if (quality === '1080') return { format: 'bv*[height<=1080]+ba/b[height<=1080]/best' };
  if (quality === '720') return { format: 'bv*[height<=720]+ba/b[height<=720]/best' };
  return { format: 'bv*+ba/best' };
}

function publicFile(filePath) {
  const rel = path.relative(downloadDir, filePath);
  if (rel.startsWith('..')) return null;
  return `/downloads/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
}

function collectFiles(startedAt) {
  return fs.readdirSync(downloadDir)
    .map(name => path.join(downloadDir, name))
    .filter(file => {
      const stat = fs.statSync(file);
      return stat.isFile() && stat.mtimeMs >= startedAt - 2000 && !/\.(part|ytdl|temp)$/i.test(file);
    })
    .map(file => ({
      name: path.basename(file),
      size: fs.statSync(file).size,
      url: publicFile(file)
    }))
    .sort((a, b) => b.size - a.size);
}

function push(job, event, payload) {
  const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  job.clients.forEach(res => res.write(message));
}

function appendLog(job, text) {
  const lines = String(text).split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    job.logs.push(line);
    if (job.logs.length > 300) job.logs.shift();
    const match = line.match(/\[download\]\s+([0-9.]+)%\s+of\s+(.+?)(?:\s+at\s+(.+?))?(?:\s+ETA\s+(.+))?$/);
    if (match) {
      job.progress = {
        percent: Number(match[1]),
        size: match[2] || '',
        speed: match[3] || '',
        eta: match[4] || ''
      };
      push(job, 'progress', job.progress);
    }
    push(job, 'log', { line });
  }
}

function safeError(error) {
  const text = String(error && (error.stderr || error.message || error) || '下载失败');
  return text.split('\n').filter(Boolean).slice(-5).join('\n');
}

app.get('/api/status', async (req, res) => {
  try {
    const version = await youtubedl('--version');
    res.json({
      ok: true,
      ytdlp: String(version).trim(),
      ffmpeg: true,
      downloads: downloadDir
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: safeError(error), downloads: downloadDir });
  }
});

app.post('/api/probe', async (req, res) => {
  try {
    const url = normalizeUrl(req.body.url);
    const flags = {
      dumpSingleJson: true,
      noWarnings: true,
      noPlaylist: true,
      addHeader: browserHeaders,
      ...cookieFlags(req.body.cookies)
    };
    const info = await youtubedl(url, flags, { timeout: 45000 });
    res.json({
      ok: true,
      title: info.title || '未命名视频',
      uploader: info.uploader || info.channel || '',
      duration: info.duration || 0,
      thumbnail: info.thumbnail || '',
      webpage_url: info.webpage_url || url
    });
  } catch (error) {
    res.status(400).json({ ok: false, error: safeError(error) });
  }
});

app.post('/api/download', (req, res) => {
  let url;
  try {
    url = normalizeUrl(req.body.url);
  } catch (error) {
    res.status(400).json({ ok: false, error: error.message });
    return;
  }

  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = Date.now();
  const quality = req.body.quality || 'best';
  const playlist = Boolean(req.body.playlist);
  const job = {
    id,
    url,
    startedAt,
    status: 'running',
    progress: { percent: 0, size: '', speed: '', eta: '' },
    logs: [],
    files: [],
    clients: new Set(),
    process: null
  };
  jobs.set(id, job);

  const flags = {
    ...formatFlags(quality),
    ...cookieFlags(req.body.cookies),
    noPlaylist: !playlist,
    addHeader: browserHeaders,
    mergeOutputFormat: quality === 'audio' ? undefined : 'mp4',
    embedMetadata: true,
    windowsFilenames: true,
    trimFilenames: 180,
    newline: true,
    noWarnings: true,
    output: path.join(downloadDir, '%(title).180B [%(id)s].%(ext)s')
  };

  Object.keys(flags).forEach(key => flags[key] === undefined && delete flags[key]);

  const subprocess = youtubedl.exec(url, flags, {
    cwd: rootDir,
    env: { ...process.env, HOME: os.homedir() }
  });

  job.process = subprocess;
  appendLog(job, `开始下载：${url}`);

  subprocess.stdout.on('data', chunk => appendLog(job, chunk));
  subprocess.stderr.on('data', chunk => appendLog(job, chunk));

  subprocess
    .then(() => {
      job.status = 'done';
      job.progress = { ...job.progress, percent: 100 };
      job.files = collectFiles(startedAt);
      push(job, 'done', { files: job.files, progress: job.progress });
    })
    .catch(error => {
      job.status = 'error';
      job.error = safeError(error);
      push(job, 'failed', { error: job.error });
    })
    .finally(() => {
      job.clients.forEach(client => client.end());
    });

  res.json({ ok: true, jobId: id });
});

app.get('/api/jobs/:id/events', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  job.clients.add(res);

  res.write(`event: state\ndata: ${JSON.stringify({
    status: job.status,
    progress: job.progress,
    logs: job.logs,
    files: job.files,
    error: job.error || ''
  })}\n\n`);

  req.on('close', () => {
    job.clients.delete(res);
  });
});

app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).json({ ok: false, error: '任务不存在' });
    return;
  }
  if (job.status !== 'running') {
    res.json({ ok: true, status: job.status });
    return;
  }
  job.status = 'cancelled';
  if (typeof job.process.cancel === 'function') job.process.cancel();
  else if (typeof job.process.kill === 'function') job.process.kill('SIGTERM');
  push(job, 'failed', { error: '已取消下载' });
  res.json({ ok: true, status: job.status });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`Bili Local Downloader running at http://127.0.0.1:${port}`);
  console.log(`Downloads: ${downloadDir}`);
});
