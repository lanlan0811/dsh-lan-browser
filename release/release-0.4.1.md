# dsh-lan-browser 0.4.1

补上通用调度工具，修复 SKILL 与工具清单不一致的问题。

## 变更

- 新增 `browser_act`：按 `action` 分发到 navigate / snapshot / click / type / press / hover / scroll / select / wait / screenshot / console / network / storage / pick，方便脚本模式与 PTC 调用。
- `browser_act` 刻意不分发 `browser_evaluate` 与 `browser_devtools`：两者保留独立工具，继续受设置开关与审批约束。

## 安装 / 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.1
```
