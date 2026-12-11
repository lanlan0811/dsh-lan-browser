# dsh-lan-browser 0.4.4

开发者工具不再只靠一条糊掉的提示，而是一个可读、可操作的弹窗；并且支持一键以调试模式重启。

## 变更

- 弹窗替换原来的 toast：说明原因、展示完整启动命令、支持「复制命令」。
- 新增「以调试模式重启」：自动关闭当前 DSH，并用原启动参数加上 `--remote-debugging-port` 重新打开（会话记录保留）。
- 重启助手通过 WMI 创建独立进程，不随应用退出而中断；保留 `DSH_HOME`、`--user-data-dir` 等原参数。
- F12 与工具栏按钮共用同一弹窗；调试端口已开启时仍然直接打开系统浏览器里的 DevTools。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.4
```
