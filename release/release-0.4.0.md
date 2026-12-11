# dsh-lan-browser 0.4.0

首个可用版本：接管 DSH 内置浏览器侧栏，给模型完整的页面控制工具，并支持在调试模式下用 F12 打开真实 Chrome DevTools。

## 新功能

- 接管内置 `browser` 标签页：Chat 链接、Ctrl+T、地址栏入口都进入本插件；禁用插件即恢复内置实现。
- 可编程 `<webview>`：真实鼠标/键盘事件、截图、标签页保活。
- 工具面（20 个）：
  - 导航与标签页：`browser_open`、`browser_tabs`、`browser_close`、`browser_navigate`
  - 页面理解与交互：`browser_snapshot`（YAML + ref）、`browser_click`、`browser_type`、`browser_press`、`browser_hover`、`browser_scroll`、`browser_select`、`browser_wait`
  - 观测：`browser_screenshot`、`browser_console`、`browser_network`、`browser_storage`
  - 高级：`browser_evaluate`（默认关闭）、`browser_pick`、`browser_devtools`、`browser_act`
- 调试模式：`--remote-debugging-port` 启动后，F12 在系统浏览器打开 DevTools 前端；网络/console 走 CDP，支持整页截图。
- 安全：高危操作（执行 JS、内网访问、密码框输入）走 DSH 审批；全量 JSONL 审计；调试端口仅 loopback。

## 安装

```sh
dsh plugin --profile desktop add dsh-lan-browser
```

## 已知限制

- 仅桌面版；Web 模式无可编程 webview。
- 下载、上传、原生对话框、权限请求不支持。
- 无调试模式时，console/网络只覆盖 hook 安装后的 fetch/XHR。
- DevTools 需要以调试参数启动 DSH（先完全退出）。

## 安全说明

- 不修改 DSH 安装本体，不自动下载任何内容。
- 调试端口只监听 127.0.0.1；开启期间本机其他进程可连接，建议用完即退。
- 页面内容视为不可信输入，工具不做代码执行（`browser_evaluate` 需显式开启并经审批）。
