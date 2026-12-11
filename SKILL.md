# dsh-lan-browser 工具手册（模型用）

本插件把 DSH 侧栏浏览器变成可控页面。所有工具都需要一个已打开标签页；`tabId` 省略时使用当前会话最近打开的标签页。

## 推荐工作流

1. `browser_open` 打开 URL（或 `browser_status` 看当前状态）。
2. `browser_snapshot` 拿页面快照：交互元素带 `[e1]`、`[e2]` 这样的 ref，附坐标与滚动位置。
3. `browser_click` / `browser_type` / `browser_press` / `browser_select` 用 ref 操作页面。
4. 再取快照确认结果；页面变化后旧 ref 失效，会返回 `SNAPSHOT_STALE`，重新快照即可。
5. 需要看页面效果时 `browser_screenshot`，需要排查脚本/请求时 `browser_console` / `browser_network`。

## 工具

| 工具 | 用途 |
|---|---|
| `browser_status` | 运行模式（cdp/lite）、调试端口、连接状态、标签页列表 |
| `browser_open` | 打开 URL；带 `tabId` 时在该标签页导航 |
| `browser_tabs` | 列出标签页 |
| `browser_close` | 关闭标签页 |
| `browser_navigate` | goto / back / forward / reload / stop |
| `browser_snapshot` | YAML 快照 + ref；`mode:'full'` 含标题与正文 |
| `browser_click` | 点击 ref 或选择器（默认真实鼠标事件） |
| `browser_type` | 输入文本（ASCII 走真实按键，其余走原生 setter） |
| `browser_press` | 按键（Enter/Tab/Escape/方向键…） |
| `browser_hover` | 悬停 |
| `browser_scroll` | 滚动或把元素滚入视口 |
| `browser_select` | 选择 `<select>` 选项 |
| `browser_wait` | 等加载 / 选择器 / 短暂网络空闲 |
| `browser_screenshot` | 视口截图落盘；`fullPage` 需调试模式 |
| `browser_evaluate` | 执行 JS（默认关闭，需在设置里开启并经审批） |
| `browser_console` | console 与页面异常 |
| `browser_network` | fetch/XHR（调试模式下含导航与静态资源） |
| `browser_storage` | Cookie（非 HttpOnly）/ localStorage / sessionStorage |
| `browser_pick` | 让用户点选页面元素，返回 ref 与选择器 |
| `browser_devtools` | 打开该标签页的 Chrome DevTools（需调试模式启动） |
| `browser_act` | 通用兜底（按 action 转发） |

## 注意

- ref 只在最近一次快照内有效；导航或 DOM 大改后请重新快照。
- 下载、上传、原生对话框当前不支持（返回 `UNSUPPORTED`）。
- `browser_evaluate` 的代码是 async 函数体，用 `return` 返回 JSON 可序列化的值。
- 访问内网地址会触发用户确认（可在设置中关闭确认或禁止内网）。
