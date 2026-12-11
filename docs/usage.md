# dsh-lan-browser 使用示例

这份文档回答两件事：**你能让它做什么**，以及**你该怎么说**。

插件把 DSH 侧栏的 `browser` 标签页接管成一个可编程浏览器：你手动能像普通浏览器一样用，模型则通过 21 个 `browser_*` 工具操作同一个页面。

## 快速开始

1. 在 DSH 里按 `Ctrl+T`，或点「开始」页的「浏览器」卡片，打开浏览器标签页。
2. 在地址栏输入 URL，或直接在对话里说“打开 …”。
3. 模型会按「打开 → 快照 → 用 ref 操作 → 再快照确认」的流程工作。

## 工具速查

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `browser_status` | 插件与调试端口状态 | 无 |
| `browser_open` | 新建标签页并打开 URL | `url` |
| `browser_tabs` | 列出标签页 | 无 |
| `browser_close` | 关闭标签页 | `tabId` |
| `browser_navigate` | 当前标签页跳转 | `url` |
| `browser_snapshot` | 页面结构快照（YAML + ref） | `tabId`、`mode`、`maxNodes` |
| `browser_screenshot` | 截图（可视区域 / 调试端口下整页） | `tabId`、`fullPage` |
| `browser_click` | 点击元素 | `ref` 或 `x`/`y` |
| `browser_type` | 输入文本 | `ref`、`text`、`submit` |
| `browser_press` | 按键 | `key` |
| `browser_hover` | 悬停 | `ref` |
| `browser_scroll` | 滚动页面或滚到元素 | `ref` 或 `deltaY` |
| `browser_select` | 选择 `<select>` 选项 | `ref`、`values` |
| `browser_wait` | 等待加载/选择器/网络空闲 | `for`、`selector` |
| `browser_console` | 读取页面 console | `tabId`、`clear` |
| `browser_network` | 读取网络请求 | `tabId`、`clear` |
| `browser_storage` | 读写 cookie / localStorage / sessionStorage | `area`、`action` |
| `browser_pick` | 进入拾取模式，由你点选元素 | `timeoutMs` |
| `browser_evaluate` | 执行 JS（默认关闭，需在设置里开） | `expression` |
| `browser_devtools` | 打开该标签页的 Chrome DevTools | `tabId` |
| `browser_act` | 通用分发器，按 `action` 调上面的页面操作 | `action`、`args` |

`browser_act` 只分发页面操作（navigate/snapshot/click/type/…/storage/pick），**不**分发 `evaluate` 和 `devtools`，这两个保留独立工具和各自的开关/审批。

## 典型场景

### 1. 打开页面并了解结构

你可以说：

> 打开 https://example.com，告诉我页面上有什么

实际动作：`browser_open` → `browser_snapshot`。快照是 YAML，可交互元素带 `ref`，例如：

```yaml
- role: link
  name: More information...
  ref: e7
```

### 2. 点击、输入、提交

你可以说：

> 在搜索框输入 “DSH”，然后点搜索

实际动作：`browser_snapshot` 拿到输入框和按钮的 ref → `browser_type {ref, text}` → `browser_click {ref}`。

`browser_type` 的 `submit: true` 等价于输入后回车。

### 3. 下拉框、悬停、滚动

> 把“城市”下拉框选成“杭州”，然后滚到页面底部

实际动作：`browser_select {ref, values:["杭州"]}` → `browser_scroll {deltaY: 2000}`。

悬停菜单用 `browser_hover`；滚动到某个元素用 `browser_scroll {ref}`。

### 4. 等待异步加载

> 点登录后等页面加载完，再看下有没有报错

实际动作：`browser_click` → `browser_wait {for:"networkIdle"}`（或 `{for:"selector", selector:"..."}`）→ `browser_console`。

### 5. 排查页面问题

> 这个页面为什么白屏？

实际动作：`browser_console` 看报错、`browser_network` 看失败请求。**注意**：没有调试端口时，只能看到注入脚本之后发生的 fetch/XHR；导航请求和静态资源需要调试端口。

### 6. 截图

> 截个图看看现在长什么样

实际动作：`browser_screenshot` 返回 `dataUrl`，DSH 里可以直接显示。调试端口开启时传 `fullPage: true` 可截整页。

### 7. 存储与登录态

> 看看这个站点的 cookie 和 localStorage

实际动作：`browser_storage {area:"cookie", action:"list"}`；HttpOnly cookie 走调试端口读取。

### 8. 执行 JS（需先开启）

> 在页面里执行 `document.title`

实际动作：`browser_evaluate {expression:"document.title"}`。该工具默认关闭：设置 → 插件 → dsh-lan-browser → `evaluate: enabled`。执行任意 JS 属于高危操作，默认每次都要审批。

### 9. 打开 DevTools

> 帮我打开这个页面的开发者工具

实际动作：`browser_devtools` 或按 F12。需要 DSH 以 `--remote-debugging-port` 启动；没有端口时弹窗会给出启动命令，并支持一键以调试模式重启。

### 10. 多标签

> 再开一个标签页看 GitHub，然后回到第一个

实际动作：`browser_open` → `browser_tabs` 拿到 `tabId` → 后续工具传 `tabId` 指定操作对象。

### 11. 让你自己点选元素

> 我不知道那个按钮叫什么，你让我点一下

实际动作：`browser_pick` 进入拾取模式，你在页面上点一个元素，插件返回它的 ref 与选择器，后续可直接用这个 ref 操作。

## ref 的生命周期

- `ref` 只在**当前快照**内有效；页面导航、DOM 大改、重新快照后旧 ref 失效，工具会返回明确的失效错误。
- 遇到 ref 失效：重新 `browser_snapshot`，用新 ref 操作。
- 也可以不用 ref，直接传坐标 `x`/`y`（插件会派发真实鼠标事件）。

## 设置项

| 设置 | 默认 | 说明 |
|---|---|---|
| `paused` | `false` | 暂停接管，恢复内置浏览器 |
| `evaluate` | `disabled` | `browser_evaluate` 开关 |
| `approval` | `high-risk` | 高危操作审批级别 |
| `allowPrivateNetwork` | `false` | 是否允许访问内网地址 |
| `debugPort` | `9222` | DevTools 调试端口 |
| `maxTabs` | `5` | 标签页上限 |
| `snapshotMaxNodes` | `800` | 单次快照节点上限 |
| `audit` | `true` | 是否写 JSONL 审计 |
| `screenshotDir` | 空 | 截图落盘目录（可选） |

## 常见错误

| 错误 | 含义 | 处理 |
|---|---|---|
| `CDP_UNAVAILABLE` | 调试端口没开 | 按弹窗命令启动，或点「以调试模式重启」 |
| `TARGET_NOT_FOUND` | 端口开了但找不到该标签页的调试目标 | 刷新页面后重试 |
| `REF_STALE` / ref 失效 | 快照已过期 | 重新 `browser_snapshot` |
| `TAB_NOT_FOUND` | tabId 不存在 | `browser_tabs` 重新确认 |
| `SESSION_GONE` | 会话已结束 | 重新打开浏览器标签页 |
| 超时 | 页面太慢或命令被取消 | 重试，或调大 `pollHoldMs` |

## 限制

- 下载、上传文件选择框、原生弹窗（alert/confirm）不支持。
- Web 模式（浏览器里开 DSH）没有 `<webview>`，接管不可用。
- 没有调试端口时：DevTools 不可用；console/网络只有注入 hook 之后的部分；整页截图不可用。
- 只允许 `http(s)` URL。
- 调试端口只监听 `127.0.0.1`，但开启期间本机其他进程也能连接，用完建议退出调试模式。
