# dsh-lan-browser

给 DeepSeek Harness 桌面版用的开源浏览器控制插件：接管内置 `browser` 侧栏标签页，把页面变成模型可编程的浏览器，并提供 `browser_*` 工具。需要时可开调试模式，用 F12 打开真正的 Chrome DevTools。

> 状态：开发中（M0 骨架）。

## 安装

```sh
dsh plugin --profile desktop add dsh-lan-browser
```

## 开发

```sh
pnpm install
pnpm build        # lib/index.js + lib/client.js
pnpm typecheck
pnpm test
```

## 安全

- 不修改 DSH 安装本体，不自动下载任何内容。
- 调试端口仅在用户显式以 `--remote-debugging-port` 启动时可用，且只监听 127.0.0.1。
- 高风险操作（执行 JS、访问内网、密码框输入）走 DSH 审批。
- 全量操作审计为 JSONL，仅追加、不可执行。

## 许可

MIT
