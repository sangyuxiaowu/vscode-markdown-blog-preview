# 发布维护

发布流程使用 GitHub Actions 和 Marketplace Trusted Publishing，无需保存长期发布令牌。首次使用前，在 [Marketplace 发布者管理页面](https://marketplace.visualstudio.com/manage)的 `sangsq` 发布者下创建 Trusted Publishing 策略：

- Repository owner：`sangyuxiaowu`
- Repository：`vscode-markdown-blog-preview`
- Workflow：`release.yml`
- Environment：留空

发布时先更新 `package.json` 中的版本及 `CHANGELOG.md`；依赖变更时更新 `bun.lock`。提交并推送后，推送与版本一致的标签，例如：

```shell
git tag v1.8.0
git push origin v1.8.0
```

工作流仅接受 `v主版本.次版本.修订版本` 的正式版本标签，并检查其与 `package.json` 一致。随后使用 Bun 按锁文件安装依赖，测试最新 VS Code，打包并发布同一个 VSIX 到 Marketplace 和 GitHub Release。任一步骤失败会停止后续发布；Marketplace 已成功但 GitHub Release 失败时，可在 Actions 中仅重试失败的作业。发布说明由 GitHub 自动生成。

开发和发布使用 Bun 1.4.3 与 Node.js 24：依赖安装执行 `bun install --frozen-lockfile`，测试执行 `bun run test`，打包执行 `bun run vsix`。VSCE 在打包时仍会调用 Node.js 附带的 npm 来运行 `vscode:prepublish`，该脚本再调用 Bun 构建。

`tsc` 使用 TypeScript 7，`typescript` 别名保留 TypeScript 6 API 供 ESLint 和 `ts-loader` 使用；升级这些工具时需检查两套版本的兼容性。
