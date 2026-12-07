# dsh-session-delete

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的左侧历史会话列表加一个**红色删除按钮**：悬停出现，点击确认后把这个会话的记录从磁盘上真正删掉。

DeepSeek Harness 自带「归档」，但归档只是隐藏，`session.v4.jsonl.zstd` 还在磁盘上。这个插件补上真正的删除。

## 功能

- **悬停删除按钮** —— 每个会话行末尾出现红色垃圾桶，排在「归档」「置顶」之后。
- **右键菜单项** —— 无悬停设备（触屏）时走会话的 `...` 菜单，同一套逻辑。
- **确认弹窗** —— 显示会话标题，说明日志会被永久移除；Esc 或点背景取消。
- **真删** —— 取消置顶 / 取消归档 → 从工作区登记里摘除 → 删除会话目录 → 删除投影缓存副本 → 刷新列表。
- **中文 / 英文** —— 跟随 DSH 界面语言。

## 安装

### 方式一：插件页安装（推荐）

1. 把本仓库下载或 `git clone` 到本地任意目录。
2. 打开 DeepSeek Harness → 左下角 **设置** → **插件**。
3. 点 **添加插件**，选择这个目录（含 `package.json` 的那一层）。
4. 启用 **删除会话**，按 `Ctrl + R` 刷新页面。

### 方式二：手动装进 profile

在 `$DSH_HOME/profiles/<profile>/package.json` 的 `dsh.profile.bundles` 里加一行 `dsh-session-delete`，然后在该目录执行 `pnpm install`，重启 DSH。

## 用法

鼠标移到左侧任意历史会话上 → 点红色垃圾桶 → 点「删除」。

删除完成后：

- 会话日志目录（`$DSH_HOME/sessions/<项目>/<会话 id>/`）消失；
- 投影缓存记录（`$DSH_HOME/storages/session_projcache/sessions/<会话 id>.json`）消失；
- 该会话从工作区登记中摘除。

## 已知限制

- **正在跑任务的会话不能删**。Agent 处于 `running` 时宿主返回 `session-running`，界面上提示等它停下来。这是刻意的：任务还在往日志里写。
- **删掉当前打开的会话后，那一行要重启 DSH 才消失**。日志文件已经没了，但会话对象还挂在进程内存里，界面上会残留一行。重启后彻底干净。
- **删除不可撤销**，没有回收站。
- 只支持 **Web / Desktop 的 Web 界面**（`platform: web`），CLI 无界面。

## 实现说明

插件分两半：

| 文件 | 作用 |
|---|---|
| `index.js` | 宿主半。注册 `POST /api/session-delete`，执行上面那套删除流程 |
| `client.js` | 浏览器半。用 `window.__ModuleLoader__` 注册到三个槽位 |

浏览器半注册的槽位：

- `sidebar.workspaces.session.row.action` —— 悬停按钮（order 300）
- `sidebar.workspaces.session.menu.item` —— `...` 菜单项（order 700）
- `shell.overlay` —— 确认弹窗（order 70）

宿主半走 `ctx.connection.fetch.register()`，所以请求经过 DSH 自己的同源 + 会话 Cookie 校验，不额外开端口。

删除时的安全护栏：

- 会话 id 必须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`，挡掉路径穿越；
- 只删「会话目录 + 形如 `session*.jsonl(.zstd)` 的日志文件」这一种结构，遇到别的结构直接报 `unexpected-artifact` 不删；
- 日志已经不存在时按幂等成功处理。

## 开发

`dev/` 下是本地验证与排障脚本，不随包发布：

```bash
node dev/verify.mjs          # 宿主删除链路（13 项）
node dev/verify-client.mjs   # 浏览器半注册与清理逻辑（14 项）
node dev/audit-sessions.mjs  # 只读审计：会话在/已删、缓存残留
node dev/purge-orphan-cache.mjs [--apply]  # 清孤立缓存
node dev/inspect-session.mjs <session-id>  # 查某会话的投影状态
node dev/probe-lock.mjs      # 验证 Windows 带句柄删除行为
```

## License

MIT
