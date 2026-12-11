# dsh-lan-browser 0.4.6

把 `HTTP 404 / transport failure` 也归入“Host 旧版本”，提示直接告诉用户重启 DSH。

## 修复

- `restartDebug` 的错误分类补上 `transport failure`、`HTTP 404`：这类 404 说明当前 Host 没注册该端点，属于客户端已热更新、Host 未重启的版本错位。
- 弹窗提示改为“Host 端还是旧版本，请完全退出 DSH 再打开”，而不是笼统的重启失败。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.6
```
