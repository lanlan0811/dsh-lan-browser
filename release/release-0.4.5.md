# dsh-lan-browser 0.4.5

修复「重启请求失败」提示含糊的问题：客户端热更新后，Host 端仍是旧版本时，会明确提示需要完整重启 DSH。

## 修复

- `restartDebug` 识别端点缺失（Host 未加载新版），返回 `HOST_OUTDATED`。
- 弹窗对该情况给出可执行的说明：完全退出 DSH 再打开，然后按 F12；不再显示笼统的“重启请求失败”。

## 背景

DSH 的客户端插件会热更新，Host 插件不会；在 link 安装下，改了 `lib/` 后可能出现“新 UI + 旧 Host”的版本错位。完整重启一次即可对齐。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.5
```
