# dsh-lan-browser 0.4.2

补齐工具栏缩放，完成计划中 M4 的交互项。

## 变更

- 工具栏新增缩放：75%–200%，按 10% 步进；重新挂载标签页后保持当前缩放。
- 缩放只作用于当前 guest，不影响 DSH 应用本身。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.2
```
