# BILI Local Downloader

一个运行在本机的 B 站视频下载小工具。浏览器页面负责输入链接和展示进度，本地 Node 服务负责调用 `yt-dlp` 与 FFmpeg 完成解析、下载和音视频合并。

> 仅用于下载你有权保存的内容。不要用于绕过付费、会员、DRM、地区限制或版权限制。

## 为什么不是纯 GitHub Pages

GitHub Pages 只能托管静态 HTML/CSS/JS，不能在服务器端运行程序。B 站视频下载通常需要：

- 请求 B 站网页和接口，解析视频标题、分 P、清晰度、音视频流地址；
- 处理 B 站风控需要的请求头、Cookie 或浏览器登录态；
- 分别下载视频流和音频流；
- 调用 FFmpeg 把音频和视频合并为一个可播放文件；
- 把生成的文件写入本机磁盘。

这些事情浏览器前端和 GitHub Pages 都不能独立完成，所以本项目采用“本地网页 + 本地服务”的结构。

## 下载原理

项目启动后会在本机打开一个 Express 服务：

```text
浏览器页面 -> 本地 Node 服务 -> yt-dlp -> B 站接口/媒体流
                                   |
                                   v
                                FFmpeg 合并
                                   |
                                   v
                           本地 downloads 目录
                                   |
                                   v
                         浏览器保存到系统 Downloads
```

具体流程：

1. 用户在页面输入 B 站链接。
2. 前端把链接发送给本机接口 `/api/download`。
3. 后端校验域名，只允许 `bilibili.com`、`b23.tv`、`bilibili.tv`。
4. 后端通过 `youtube-dl-exec` 调用项目本地安装的 `yt-dlp`。
5. `yt-dlp` 解析视频信息，选择清晰度，并下载视频/音频分片。
6. 如果音视频是分离的，`yt-dlp` 会调用系统 FFmpeg 合并为 MP4。
7. 下载进度通过 Server-Sent Events 实时推送到浏览器页面。
8. 文件先保存到项目的 `downloads/` 目录。
9. 页面默认会在完成后自动触发浏览器下载，让浏览器把文件保存到系统默认下载目录，通常是 `~/Downloads`。

## 功能

- 输入 B 站链接下载视频。
- 支持最高可用、最高 1080p、最高 720p、仅音频 MP3。
- 支持选择浏览器 Cookie 来源，用于下载需要登录态才能访问的清晰度。
- 支持单视频或分 P / 合集下载。
- 实时显示下载日志和进度。
- 下载完成后可自动交给浏览器保存到系统 Downloads 文件夹。

## 环境要求

- Node.js
- npm
- FFmpeg

macOS 可以通过 Homebrew 安装 FFmpeg：

```bash
brew install ffmpeg
```

## 安装

```bash
git clone https://github.com/AlanZhu2006/BILI_local_downloader.git
cd BILI_local_downloader
npm install
```

## 启动

```bash
npm start
```

打开浏览器访问：

```text
http://127.0.0.1:5177
```

## 使用说明

1. 粘贴 B 站视频链接。
2. 选择清晰度。
3. 如果需要 1080p 或更高清晰度，先在浏览器中登录 B 站，再在页面选择对应的“登录态”来源，例如 Chrome 或 Safari。
4. 如果要下载分 P 或合集，勾选“下载分 P / 合集”。
5. 点击“直接下载”。

下载完成后，页面会显示文件列表。默认情况下，页面还会自动触发浏览器下载，把文件保存到浏览器默认下载目录。

## 更新 yt-dlp

```bash
npm run update-ytdlp
```

## 项目结构

```text
.
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── downloads/
├── server.js
├── package.json
└── package-lock.json
```

## 注意事项

- `downloads/` 是本地生成目录，不会提交到 Git。
- `node_modules/` 不会提交到 Git，安装时通过 `npm install` 生成。
- B 站接口和风控策略可能变化，如果解析失败，先尝试更新 `yt-dlp`。
- 使用浏览器登录态时，本项目只是让 `yt-dlp` 从本机浏览器读取 Cookie，不会把 Cookie 上传到远程服务器。
