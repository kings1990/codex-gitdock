[English](./README.md) · **简体中文**

<p align="center">
  <img src="./plugins/git-dock/ui/mark.svg" width="72" height="72" alt="Git">
</p>

<h1 align="center">Codex GitDock</h1>

<p align="center">在 Codex 侧边面板里审阅差异、按行拆分提交、预览推送。</p>

<p align="center">
  <img src="https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS%20%7C%20Linux-366bdd?style=flat-square" alt="Windows, macOS, Linux">
  <img src="https://img.shields.io/badge/Node.js-20%2B-328353?style=flat-square" alt="Node.js 20+">
  <img src="https://img.shields.io/badge/Git-2.37%2B-e44c30?style=flat-square" alt="Git 2.37+">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-366bdd?style=flat-square" alt="MIT 许可证"></a>
</p>

<p align="center">
  <a href="#安装插件">安装插件</a> ·
  <a href="#更新插件">更新插件</a> ·
  <a href="#打开-gitdock">打开 GitDock</a> ·
  <a href="#主要功能">主要功能</a> ·
  <a href="./docs/features.zh-CN.md">功能指南</a> ·
  <a href="./docs/features.zh-CN.md#常见问题">常见问题</a>
</p>

<p align="center">
  <video src="./screenshot/getstarted_zh.mp4" controls muted playsinline preload="metadata" width="100%"></video>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/kings1990/codex-gitdock/main/screenshot/getstarted_zh.mp4"><strong>▶ 观看 GitDock 入门演示</strong></a>（28 秒，无声）
</p>

## 安装插件

**环境要求：** Node.js 20+、npm、Git 2.37+（Windows 请使用 Git for Windows）、支持 Git 插件市场的 Codex CLI 和支持 MCP App 标签页的 Codex 桌面客户端。

```sh
npx github:kings1990/codex-gitdock
```

[手动安装](./docs/features.zh-CN.md#手动安装) · [离线安装（ZIP）](./docs/features.zh-CN.md#离线安装)

## 更新插件

点击面板底部的 **关于与更新 → 立即更新**，或再次运行：

```sh
npx github:kings1990/codex-gitdock
```

更新后，新建 Codex 会话。若仍显示旧版，请重启 Codex。

[离线版更新](./docs/features.zh-CN.md#更新与卸载)

## 打开 GitDock

在 Codex 桌面客户端中，为可信的本地 Git 仓库新建会话。

- **对话（推荐）**：发送 `open @GitDock` 或 `打开 @GitDock`。
- **手动打开**：点击右上角的 **侧边面板 → ＋ → GitDock**。

## 主要功能

- **[审阅变更](./docs/features.zh-CN.md#审阅变更)**：切换统一或并排视图，在文件差异中搜索，或跳到下一个变更块。
- **[拆分提交](./docs/features.zh-CN.md#提交)**：勾选整个文件，或按块、按行暂存，其他改动保留在工作区。
- **[查看历史](./docs/features.zh-CN.md#分支与历史)**：浏览提交图，追溯文件改名前的历史，比较分支差异。
- **[预览推送](./docs/features.zh-CN.md#预览推送)**：推送前核对远端地址、目标分支、待推送的提交和累计差异。
- **[后台操作](./docs/features.zh-CN.md#后台任务)**：Git 操作在后台执行时，仍可查看差异、编辑提交草稿或操作其他独立仓库。

## 许可证

Codex GitDock 采用 [MIT 许可证](./LICENSE)。

---

[更新与卸载](./docs/features.zh-CN.md#更新与卸载) · [操作保护](./docs/features.zh-CN.md#操作保护) · [开发与验证](./docs/features.zh-CN.md#开发与验证) · [分支与发布策略](./CONTRIBUTING.zh-CN.md)
