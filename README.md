# Game Life · 游戏人生

一份私人游戏游玩年鉴：年度数据英雄区、年度回顾、封面墙与时间轴。

- **线上地址（只读，发给朋友的就是它）**：<https://lkig.github.io/game-life/>
- 线上仓库只包含纯静态成品（`gh-pages` 分支），不含源码、密钥、Excel 备份或日志。

---

## 怎么用

### 只想看看 / 发给朋友

- 打开线上链接，手机和电脑都适配；单款游戏也有独立链接（详情页 →「复制本条链接」）。
- 没有网络时，直接双击 [`site/index.html`](site/index.html) 也能完整浏览：数据、字体、封面都在本地，无需启动任何服务。
- **不需要**为了浏览启动后台服务。

### 新增、修改一款游戏

1. 双击 [`start_studio.bat`](start_studio.bat)（或在终端运行 `python tools/studio.py`）。
   浏览器会自动打开 <http://127.0.0.1:8765/>，页面底部出现「本地编辑模式」工具条。
2. 两种编辑入口：
   - 工具栏 **＋新增游戏**：填写名称、日期、时长、评分、天数、平台、类型、短评等；
   - 已有游戏：鼠标悬停封面左上角的铅笔按钮，或点开详情 →「编辑资料」。
3. **封面自动获取**：新增保存时会按 `英文名 → 别名 → 中文名` 的顺序在 SteamGridDB 搜索并下载最佳竖版封面，自动补成 2:3 并压缩为 WebP。
   匹配不准时，在详情页点「自动匹配封面」重试，或「上传封面」选本地图片（PNG / JPG / WebP / GIF，≤25MB）。
4. 每次保存都会立刻更新：`data/games.json`（唯一数据源）、`site/data/games.js`（站点读取的副本）以及 `backups/Game Life 备份.xlsx`。
5. 此时改动**只在本机**，线上朋友还看不到。

### 发布给朋友

- 在 Studio 底部工具条点击 **发布上线**。它会：刷新 Excel 备份 → 本地留一次 git 提交 → 构建 `dist/` → 提交并推送到 GitHub 的 `gh-pages` 分支。
- 通常 30–60 秒后，朋友刷新 <https://lkig.github.io/game-life/> 就能看到；顶部的状态文字会显示上次发布时间。
- 只发布成品：`tools/`、`studio/`、`.env`、`_legacy/`、`backups/` 都不会进入 `dist/`，也不会被推送到远端。

### Excel 备份与恢复

- Excel 的角色是**备份**：每次保存、发布都会写入 [`backups/Game Life 备份.xlsx`](backups)；也可在工具条点「Excel 备份」手动刷新。
- 「恢复备份」会读取这种格式的 `.xlsx`（名称、日期为必需列），用它**替换**当前全部记录；同 ID 或同名游戏的封面会尽量保留。恢复前有确认提示，恢复后需要再次「发布上线」。
- 原始的历史 Excel 与旧版代码已归档在 `_legacy/`（不进 git、不发布），其中的旧脚本带有硬编码密钥，不要外传。

---

## 目录结构

```
GmaeLife/
├─ site/                 # 纯静态成品源：index.html + assets + covers + data/games.js
│  ├─ assets/            # app.css / app.js / fonts.css（内嵌 Fraunces）/ favicon / og-cover
│  ├─ covers/            # gNNN.webp（2:3，≤600px 宽，质量 86）
│  └─ data/games.js      # 由 store.save_data() 生成的 window.__GL_DATA__
├─ studio/               # 仅本地编辑器注入的 editor.js / editor.css（不发布）
├─ tools/
│  ├─ studio.py          # 本地编辑服务器（127.0.0.1:8765，API 需 X-GL-Studio 头）
│  ├─ store.py           # 数据校验、读写、派生 JSON/JS
│  ├─ covers.py          # SteamGridDB 搜索匹配 + 图片处理（2:3、WebP）
│  ├─ excelio.py         # Excel 备份导出 / 解析恢复
│  ├─ publish.py         # 构建 dist/ 并推送 gh-pages
│  ├─ build.py?          # （构建逻辑在 publish.build_dist）
│  └─ migrate_legacy.py  # 一次性迁移脚本（历史参考）
├─ data/games.json       # 唯一数据源（含 meta）
├─ backups/              # Excel 备份（不进 git）
├─ dist/                 # gh-pages 工作树（仅成品，不进 git 的 main）
├─ _legacy/              # 旧项目归档（不进 git；含旧密钥脚本）
├─ start_studio.bat      # 双击启动编辑器
├─ requirements.txt      # 仅本地工具需要：openpyxl、Pillow
├─ .env                  # SGDB_API_KEY=…（不进 git；本地工具读取）
└─ .env.example
```

> 构建逻辑在 `tools/publish.py` 的 `build_dist()` 中。`data/games.json` 与 `site/data/games.js` 是源与派生关系；手动改数据请改 `data/games.json` 后运行 `python -c "from tools import store; store.write_data_js(store.load_data())"`，或直接使用 Studio。

### 数据模型（单条）

```json
{
  "id": "g001",
  "name_cn": "看门狗", "name_en": null,
  "date": "2019-02-07",
  "playtime_hours": 23.0, "rating": 8.9, "days": null,
  "platform": "Steam", "genres": ["开放世界"],
  "notes": null, "extra_info": null,
  "cover": "covers/g001.webp",
  "cover_source": { "provider": "steamgriddb", "name": "Watch Dogs", "game_id": 0, "grid_id": 0, "updated": 1797934693.6 }
}
```

- `id` 稳定递增（`gNNN`）；同名游戏允许重复（如不同周目的《群星》各占一条）。
- `playtime_hours` / `rating` 可为 `null`；统计时只计入已填写的条目。
- 封面缺失时前端会自动生成按标题首字与渐变配色的海报占位图，不会出现裂图。

---

## 主题与视觉

- 当前主题 `nocturne`：深夜档案馆 —— 暗色底、暖金强调、Fraunces 展示字体（内嵌 base64，离线可用）+ 中文系统衬线回退。
- 所有颜色、字体、圆角、阴影集中在 [`site/assets/app.css`](site/assets/app.css) 顶部的 `:root, [data-theme="nocturne"]` 变量块。
- 新增风格：复制该变量块为 `[data-theme="你的主题名"] { … }` 覆盖同名变量，把 `site/index.html` 的 `<html data-theme="nocturne">` 改成新名字即可（可再加一个切换按钮把值写到 `document.documentElement.dataset.theme`）。布局与逻辑无需改动。
- 交互：年份切换（2019–2026 与「全部」）同时驱动英雄区、封面墙/时间轴、年度回顾；搜索、平台、类型、排序；封面墙 / 时间轴切换；详情弹窗支持 Esc、焦点循环与单条分享链接。

## 环境与安全

- 本地开发需要 Python 3.11+（本机 3.13 已验证）：`pip install -r requirements.txt`。
- `SGDB_API_KEY` 只存在于本地 `.env`，由 `tools/covers.py` 在调用 SteamGridDB 时读取；**不要提交 `.env`，也不要贴到聊天/截图里**。若旧密钥曾外泄，请到 SteamGridDB 后台重置并更新 `.env`。
- `tools/studio.py` 只监听 `127.0.0.1`；所有 `/api/*` 请求必须带 `X-GL-Studio: 1` 且来源为本机（否则 403），不提供 CORS。请勿把它绑定到 `0.0.0.0` 或做内网穿透。
- 发布到 GitHub Pages 的是公开仓库的 `gh-pages` 分支，只包含 `dist/` 内容；公开内容为你的游玩清单（这是你确认可以公开的范围）。
- 旧版 `server.py` 的 `0.0.0.0` 静态服务、无鉴权 `POST /api/save-covers`、硬编码 API Key 已随重构下线，仅留在 `_legacy/` 中不再运行。

## 常见问题

- **发布后短时间看不到更新？** GitHub Pages 部署有延迟，通常 30–60 秒；稍后强制刷新。Studio 工具条状态会提示上次发布时间与提交号。
- **封面没找到 / 找错了？** 在新增表单补上准确的英文名；详情页点「自动匹配封面」重试，或「上传封面」。SGDB 访问失败时（网络/限流/Key 失效）会给出明确提示，数据本身仍已保存。
- **想改端口？** 设置环境变量 `GL_STUDIO_PORT=…` 后运行 `python tools/studio.py`。
- **本地打开字体缺失？** 不需要联网：Fraunces 以 base64 内嵌在 `assets/fonts.css` 中。

## 许可与致谢

- 本项目为个人游玩记录展示；封面图片版权归各游戏发行商/开发商所有，来源于 SteamGridDB。
- 设计参考了游戏日志站 Backloggd / GG App 与桌面库 Playnite 的信息组织方式；界面实现为本项目独立编写。
