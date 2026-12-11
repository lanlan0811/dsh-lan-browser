# dsh-lan-browser 0.4.3

修复接管后「开始」页不再显示浏览器入口的问题。

## 修复

- 接管的 tab 定义补上 `guide` 卡片：标题「浏览器」、描述「打开网页，交给模型控制」、自绘 SVG 图标。
- 之前 extension 覆盖 builtin 后，`tabs.guide()` 只读取生效定义，而我们的定义没有 guide，导致侧栏空白页的浏览器卡片消失；现在与内置一致。

## 升级

```sh
dsh plugin --profile desktop add dsh-lan-browser@0.4.3
```
