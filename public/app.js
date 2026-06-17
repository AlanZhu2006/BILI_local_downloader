const form = document.querySelector('#downloadForm');
const urlInput = document.querySelector('#urlInput');
const qualitySelect = document.querySelector('#qualitySelect');
const cookiesSelect = document.querySelector('#cookiesSelect');
const playlistInput = document.querySelector('#playlistInput');
const autoSaveInput = document.querySelector('#autoSaveInput');
const probeButton = document.querySelector('#probeButton');
const downloadButton = document.querySelector('#downloadButton');
const cancelButton = document.querySelector('#cancelButton');
const statusText = document.querySelector('#statusText');
const statusPill = document.querySelector('#statusPill');
const preview = document.querySelector('#preview');
const thumb = document.querySelector('#thumb');
const videoTitle = document.querySelector('#videoTitle');
const videoMeta = document.querySelector('#videoMeta');
const progressLabel = document.querySelector('#progressLabel');
const progressDetail = document.querySelector('#progressDetail');
const barFill = document.querySelector('#barFill');
const logBox = document.querySelector('#logBox');
const resultPanel = document.querySelector('#resultPanel');
const fileList = document.querySelector('#fileList');
const clearLog = document.querySelector('#clearLog');

let currentJobId = null;
let events = null;

function setStatus(kind, text, detail) {
  statusPill.className = `status-pill ${kind || ''}`.trim();
  statusPill.textContent = text;
  if (detail) statusText.textContent = detail;
}

function appendLog(line) {
  logBox.textContent += `${line}\n`;
  logBox.scrollTop = logBox.scrollHeight;
}

function setProgress(progress) {
  const percent = Math.max(0, Math.min(100, Number(progress.percent || 0)));
  barFill.style.width = `${percent}%`;
  progressLabel.textContent = percent ? `下载中 ${percent.toFixed(percent >= 10 ? 1 : 2)}%` : '下载中';
  const bits = [progress.size, progress.speed && `速度 ${progress.speed}`, progress.eta && `剩余 ${progress.eta}`].filter(Boolean);
  progressDetail.textContent = bits.join(' · ');
}

function resetResult() {
  resultPanel.hidden = true;
  fileList.innerHTML = '';
}

function formatBytes(size) {
  if (!Number.isFinite(size)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = size;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index ? 1 : 0)} ${units[index]}`;
}

function showFiles(files) {
  fileList.innerHTML = '';
  for (const file of files) {
    const row = document.createElement('div');
    row.className = 'file-item';
    row.innerHTML = `<div><strong></strong><br><small></small></div><a target="_blank" rel="noreferrer">保存</a>`;
    row.querySelector('strong').textContent = file.name;
    row.querySelector('small').textContent = formatBytes(file.size);
    row.querySelector('a').href = file.url;
    row.querySelector('a').download = file.name;
    fileList.appendChild(row);
  }
  resultPanel.hidden = files.length === 0;
}

function saveInBrowser(files) {
  for (const file of files) {
    const link = document.createElement('a');
    link.href = file.url;
    link.download = file.name;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
  if (files.length) {
    appendLog(`已交给浏览器保存：${files.length} 个文件`);
  }
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || '请求失败');
  return data;
}

function payload() {
  return {
    url: urlInput.value,
    quality: qualitySelect.value,
    cookies: cookiesSelect.value,
    playlist: playlistInput.checked
  };
}

async function refreshStatus() {
  try {
    const response = await fetch('/api/status');
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || '环境不可用');
    setStatus('ready', '就绪', `yt-dlp ${data.ytdlp} · 下载目录：${data.downloads}`);
  } catch (error) {
    setStatus('error', '异常', error.message);
    downloadButton.disabled = true;
    probeButton.disabled = true;
  }
}

async function probe() {
  resetResult();
  preview.hidden = true;
  probeButton.disabled = true;
  appendLog('解析视频信息...');
  try {
    const info = await postJson('/api/probe', payload());
    videoTitle.textContent = info.title;
    videoMeta.textContent = [info.uploader, info.duration ? `${Math.round(info.duration / 60)} 分钟` : ''].filter(Boolean).join(' · ');
    if (info.thumbnail) {
      thumb.src = info.thumbnail;
      thumb.alt = info.title;
    }
    preview.hidden = false;
    appendLog(`解析完成：${info.title}`);
  } catch (error) {
    appendLog(`解析失败：${error.message}`);
  } finally {
    probeButton.disabled = false;
  }
}

function connectEvents(jobId) {
  if (events) events.close();
  events = new EventSource(`/api/jobs/${jobId}/events`);

  events.addEventListener('state', event => {
    const state = JSON.parse(event.data);
    for (const line of state.logs || []) appendLog(line);
    if (state.progress) setProgress(state.progress);
    if (state.files) showFiles(state.files);
  });

  events.addEventListener('progress', event => {
    setProgress(JSON.parse(event.data));
  });

  events.addEventListener('log', event => {
    appendLog(JSON.parse(event.data).line);
  });

  events.addEventListener('done', event => {
    const data = JSON.parse(event.data);
    barFill.style.width = '100%';
    progressLabel.textContent = '下载完成';
    progressDetail.textContent = '';
    showFiles(data.files || []);
    if (autoSaveInput.checked) saveInBrowser(data.files || []);
    downloadButton.disabled = false;
    cancelButton.disabled = true;
    currentJobId = null;
    events.close();
  });

  events.addEventListener('failed', event => {
    appendLog(`任务结束：${JSON.parse(event.data).error}`);
    downloadButton.disabled = false;
    cancelButton.disabled = true;
    currentJobId = null;
    events.close();
  });

  events.addEventListener('error', () => {
    if (currentJobId) appendLog('事件连接已断开');
  });
}

async function startDownload(event) {
  event.preventDefault();
  resetResult();
  logBox.textContent = '';
  barFill.style.width = '0%';
  progressLabel.textContent = '正在启动';
  progressDetail.textContent = '';
  downloadButton.disabled = true;
  cancelButton.disabled = false;
  try {
    const data = await postJson('/api/download', payload());
    currentJobId = data.jobId;
    connectEvents(currentJobId);
  } catch (error) {
    appendLog(`启动失败：${error.message}`);
    downloadButton.disabled = false;
    cancelButton.disabled = true;
  }
}

async function cancelDownload() {
  if (!currentJobId) return;
  await postJson(`/api/jobs/${currentJobId}/cancel`, {});
  cancelButton.disabled = true;
}

probeButton.addEventListener('click', probe);
form.addEventListener('submit', startDownload);
cancelButton.addEventListener('click', cancelDownload);
clearLog.addEventListener('click', () => {
  logBox.textContent = '';
});

refreshStatus();
