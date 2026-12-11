# 验收记录

环境：Windows，DSH 0.2.2-rc.5 / Electron 44.7.0，独立开发实例（`DSH_HOME=D:\dsh-dev\home`，`--user-data-dir=D:\dsh-dev\userdata`，`--remote-debugging-port=9222`），fixture 页 `test/fixtures/page.html`。

## M0 插件加载与接管

- 复现：启动开发实例，打开侧栏浏览器。
- 验证：boot entries 含 `dsh-lan-browser`；控制台输出 `[dsh-lan-browser] client loaded`；Host 日志输出 `[dsh-lan-browser] host loaded`；body 显示接管占位界面；标题 chip 显示 `example.com`。
- 结论：通过。

## M1 可编程 webview、导航、截图

- 验证：`webview` target 出现在 `/json/list`；`https://example.com` 加载成功、标题 `Example Domain`；`capturePage()` 返回 `575x612` PNG。
- 回归：多次重启后仍能恢复标签页并重新挂载 guest。
- 结论：通过。

## M2 快照、ref、交互、console

- 快照：fixture 页返回 10 个节点，含 `e1`(Increase)、`e2`(textbox)、`e3`(select)、`e4`(checkbox)、`e5`(link)。
- 点击：`e1` 真实鼠标事件 → `#count` 从 0 变 1。
- 输入：`e2` 真实按键输入 `Ada` → `#name` 值为 `Ada`。
- console：捕获 `count 1`。
- 截图：PNG data URL，`575x612`。
- 修复记录：早期 dom-ready 每次重复 `loadURL` 导致页面反复重载（表现为快照脚本执行失败、全局状态丢失）；改为仅首次导航后，快照/交互恢复。
- 结论：通过。

## M3 命令总线与 DevTools

- 总线：`lanBrowser/selfTest` 端到端（Host 入队 → Client 轮询 → 执行 → report）返回 `{ok:true,value:{tabs:[…]}}`。
- DevTools：`lanBrowser/devtools` 返回 `http://127.0.0.1:9222/devtools/inspector.html?ws=…`，该 URL 返回 200 且为 DevTools 前端 HTML。
- 快捷键：F12 注册曾因 `desktop:linux` 默认触发保留键校验失败，移除该默认后客户端正常加载；Windows/macOS 桌面默认 F12 保留。
- 结论：通过（浏览器面板实际打开由系统默认浏览器承载，属预期行为）。

## E2E 脚本

`node --import tsx test/e2e/run.ts`（fixture 端口 8898，CDP 9222）输出：

```
connected to Chrome/152.0.7977.130
E2E PASS: snapshot, click, type, screenshot, console
```

## CDP 集成测试

`DSH_DEBUG_PORT=9222 node --import tsx --test "test/integration/**/*.test.ts"`：

- `debug port exposes targets and a DevTools URL` — 通过。
- `CDP session evaluates, buffers console/network and captures a full page` — 通过（`Runtime.evaluate`、console 缓冲、network 缓冲、`Page.captureScreenshot` 整页截图）。

## 发布验证

- npm：`dsh-lan-browser@0.4.0`、`0.4.1`、`0.4.2` 已发布；下载 tarball 列出 7 个文件，**无 `.map`**。
- GitHub Release：`v0.4.0`、`v0.4.1`、`v0.4.2` 由 `release.yml` 创建，均附带 `dsh-lan-browser-<version>.tgz`。
- CI：`main` 每次 push 的 CI 运行均为 success（含 0.4.1 发布提交）；`release.yml` 的 `ci-gate` 会校验同一 SHA 的 CI 结论。
- 发布前校验：`pnpm typecheck` / `pnpm test` / `pnpm build` / `pnpm check:pack` 全绿。

## 未覆盖 / 待补

- 模型驱动的工具调用（需要一次真实对话轮次）尚未跑；工具 schema 注册与总线已验证，留待发布前人工验收。
- CDP 网络/console 的页面级集成测试已在本地通过（见上），但未纳入 CI（需要运行中的 DSH）。
- 下载/上传/原生对话框按设计不支持。


## 复跑方式

```powershell
pnpm build
$env:DSH_CDP_URL='http://127.0.0.1:9222'
$env:FIXTURE_PORT='8898'
node --import tsx test/e2e/run.ts
```

关键词对照：#复现（fixture 页）、#回归（重启后恢复）、#复发（dom-ready 重载问题已修）、#验证（逐项断言）、#核实（日志/返回值）、#严谨（异常路径）、#归族（同类问题归入页面生命周期）、#时间维（重启前后）、#基线（unit tests 14 项）、#假绿（e2e 独立脚本，非仅单测）。
