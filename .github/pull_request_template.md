## Changes / 改动

<!-- What changed for users, and why? / 用户能看到什么变化？为什么要改？ -->

## Verification / 验证

<!-- List the checks you ran and their results. / 请写明运行过的检查和结果。 -->

## Release / 发布

Target **`main`**, not `stable`. Merging publishes a **patch** by default.
向 **`main`** 提交，勿合入 `stable`。默认合并后发布补丁版。

Use **Labels** before merging / 合并前在侧栏设置 PR 标签：
- `minor` — new feature / 新功能
- `major` — breaking change / 不兼容变更
- `skip-release` — no release, e.g. docs only / 不发布，例如仅修改文档

See [CONTRIBUTING.md](../CONTRIBUTING.md) · [分支与发布策略](../CONTRIBUTING.zh-CN.md)
