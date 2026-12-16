[English](./CONTRIBUTING.md) · **简体中文**

# 参与 Codex GitDock 开发

从最新的 `main` 创建开发分支，向 **`main` 提交 PR**。合并默认会发布新版。不要手改版本号、推送发布标签或直接修改 `stable`。

| 分支 | 用途 |
| --- | --- |
| `feature/*` | 新功能，例如 `feature/history-search` |
| `fix/*` | 缺陷修复，例如 `fix/diff-scroll` |
| `docs/*`、`chore/*` | 文档与维护 |
| `main` | 审核通过的源码，只通过 PR 合并，不直接推送 |
| `stable` | Actions 自动生成的 Codex 插件市场，不作为 PR 目标 |

## 合并前

PR 标题请概括用户能感知的变化，正文写明验证结果。建议使用与 CI 一致的 Node.js 22 和 Git 2.37+：

```sh
npm ci --ignore-scripts
npm run check:version
npm test
npm run test:dom
```

合并前，在 GitHub 的 PR 侧栏 **Labels** 中选择一个标签。分支名、标题或勾选框都不能替代标签。没有权限时请维护者代为添加。

| PR 标签 | 以 0.0.1 为例 | 适用情况 |
| --- | --- | --- |
| 不加标签 | 0.0.2 | 修复或小改动 |
| `minor` | 0.1.0 | 向后兼容的新功能 |
| `major` | 1.0.0 | 不兼容变更 |
| `skip-release` | 不发布 | 仅文档或内部维护 |

多个标签同时存在时，优先级为 `skip-release` > `major` > `minor` > 补丁版。跳过发布的改动会随下次发布一起交付。

## 合并后

只有 PR 合并到 `main` 才会发布。创建或更新 PR 只运行只读检查。关闭未合并的 PR、直接推送、推送 Git 标签和合并到其他分支都不会发布。

在 **Actions → Publish GitDock** 查看进度。工作流按队列处理合并，检出该 PR 的确切合并提交，基于 `stable` 上的版本（首次以 `package.json` 为准）计算新版本、同步版本号并重新测试。测试通过后，工作流创建带 `vX.Y.Z` 标签的版本提交，准备含自动更新说明、ZIP 和 SHA256 的 Release 草稿，更新 `stable`，最后公开 Release。版本提交以合并提交为父提交，机器人不会回写受保护的 `main`。已发布版本以标签或 Release 为准，`main` 上保留开发基线版本。

遇到临时故障，在排除权限等问题后，对原工作流选择 **Re-run all jobs**，不要移动已有标签。重试可以继续完成草稿，不会重新发布过时的合并或覆盖已公开的 Release。

## 首次配置（维护者）

- 使用公开仓库 `kings1990/codex-gitdock`，将 `main` 设为默认分支。首次发布前，先让两份工作流进入 `main`。首次直接推送不会发布。
- 启用 Actions，在 **Issues → Labels** 创建 `minor`、`major`、`skip-release`。建议为 `main` 要求 PR 审核和 **GitDock checks** 状态检查，重点审核工作流及发布脚本变更。
- 允许发布作业的 `GITHUB_TOKEN` 写入 Release、`v*` 标签和专用的 `stable` 分支。首次发布由 Actions 创建 `stable`，请勿从 `main` 手动创建。
