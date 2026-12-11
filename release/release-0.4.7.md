# dsh-lan-browser 0.4.7

DevTools 标签复用与重连：重启 DSH 或页面目标变化后，按 F12 会刷新同一个 DevTools 标签，不再留下指向旧目标的死连接。

## 修复

- `openDevtoolsFor` 记录打开的 DevTools 窗口；再次打开时先关闭旧窗口，再用固定窗口名打开新 URL，避免浏览器标签里残留“Debugging connection was closed”。
- 目标 id 属于具体页面实例：DSH 重启、webview 重建后旧 id 失效，必须重新取 `/json/list` 再打开；现在一次 F12 即可完成。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.7
```
