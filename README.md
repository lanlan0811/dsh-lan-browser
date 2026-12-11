# dsh-lan-browser

给 DeepSeek Harness 桌面版用的开源浏览器控制插件：接管内置 `browser` 侧栏标签页，把页面变成模型可编程的浏览器，并提供一整套 `browser_*` 工具。需要时以调试模式启动，可按 F12 在系统浏览器里打开真正的 Chrome DevTools。

- 仅桌面版；Web 模式没有可编程 webview。
- 不改 DSH 安装本体，不自动下载任何内容。
- MIT 许可。

## 安装

```sh
dsh plugin --profile desktop add dsh-lan-browser
```

安装后在 DSH 设置里可以调整：暂停接管、JS 执行开关、高危确认、内网访问、调试端口、审计开关等。

## 使用

打开侧栏浏览器（Ctrl+T、Chat 链接或 `browser_open`），模型即可使用 `browser_*` 工具。推荐流程：打开 → `browser_snapshot` → 用 ref 点击/输入 → 再快照确认。

工具手册见 [SKILL.md](./SKILL.md)，场景示例与工具速查见 [docs/usage.md](./docs/usage.md)。

## 能做什么

- **手动**：侧栏浏览器支持多标签、地址栏、前进后退、缩放、截图、在系统浏览器打开。
- **模型操作**：21 个 `browser_*` 工具覆盖打开/导航/快照/点击/输入/按键/悬停/滚动/下拉/等待/截图/console/网络/存储/拾取/执行 JS/DevTools。
- **快照 + ref**：`browser_snapshot` 返回带 `ref` 的 YAML 树，后续用 ref 精确操作；页面变化后 ref 失效会明确报错。
- **观测**：console 与网络请求缓冲；调试端口下可读 HttpOnly cookie、整页截图、打开真实 Chrome DevTools。
- **安全**：JS 执行默认关闭、高危操作审批、内网访问审批、JSONL 审计、仅 http(s)。

常用说法：

> 打开 https://example.com，快照一下，然后点 “More information...”  
> 打开我的本地页面 http://127.0.0.1:3000，看下 console 有没有报错  
> 在这个页面搜索 “DSH” 并提交


### F12 / DevTools

打包版 DSH 默认禁用了内置 webview 的 DevTools。要使用真正的 Chrome DevTools：

1. 完全退出 DSH。
2. 带调试端口启动（在安装目录执行）：

```powershell
& '.\DeepSeek Harness.exe' --remote-debugging-port=9222
```

3. 插件会通过 `/json/list` 找到对应页面，并在系统浏览器打开 `http://127.0.0.1:9222/devtools/inspector.html?...`。
4. 在页面里按 F12，或点工具栏的开发者工具按钮。

不想手动敲命令时：点工具栏的开发者工具按钮，弹窗里点「以调试模式重启」——插件会关闭当前 DSH，并用原启动参数加上 `--remote-debugging-port` 自动重开（会话记录保留）。

调试端口只监听 `127.0.0.1`；开启期间本机其他进程也能连接，建议用完即退。

## 开发

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

本地联调：把仓库 link 到一个独立的 DSH profile（`DSH_HOME` 指向临时目录），用 `--user-data-dir` 与 `--remote-debugging-port` 启动第二个实例，避免影响正在使用的 DSH。

### 验收

每个功能/修复后执行严格验收（复现、回归、复发、验证、核实、严谨、归族、时间维、基线、假绿），记录见 [docs/acceptance.md](./docs/acceptance.md)。

## 限制

- 下载、上传、原生对话框、权限请求不支持（主进程策略决定）。
- 无调试模式时，console/网络只有页面加载后注入 hook 能捕获的部分；导航请求与静态资源需要调试模式。
- 整页截图需要调试模式。
- 只支持 http(s) URL。

## 安全

- 调试端口只绑 loopback；`--remote-allow-origins` 不需要放开。
- 高风险操作（执行 JS、访问内网、密码框输入）走 DSH 审批。
- 审计为 JSONL，只追加不可执行；位置默认 `$DSH_HOME/lan-browser/audit/`。
- 页面内容视为不可信输入，工具结果只做 JSON 解析，不执行页面返回的代码。

## 许可

MIT
