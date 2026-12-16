# 开发 LanceDB Studio

[English](develop.md) · [简体中文](develop.zh.md) · [日本語](develop.ja.md) · [Español](develop.es.md) · [Agent 指南](../AGENTS.md)

Studio 是只读的 Dory 数据源应用。Next.js 静态导出数据集和历史版本页面，Node 驱动读取已有的 LanceDB 目录。使用 Node 24 和 npm，支持 Apple Silicon Mac 及 glibc Linux x64/arm64。Linux 需要 GNU binutils。

## 用样例数据库启动

锁定版本尚未发布到 npm 时，先把 `KIT` 设为对应开发包的解压目录，再缓存其中的安装包。安装其他依赖可能需要联网。

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
```

在项目根目录运行以下命令。

```sh
npm ci --ignore-scripts
npm run setup:driver
npm --prefix frontend ci --ignore-scripts
npm run docs -- datasource --locale zh
npm run preview -- --locale zh
```

首次启动时，CLI 在 `.tmp/fixtures/A` 创建样例数据库。项目驱动拥有当前用户的操作系统权限，仅运行可信代码。依次选择 **products → 图库 → Product 001 → 查找相似记录**，应返回 ID 为 2 到 11 的十条记录。切换到「历史版本」并选择 **products**，可以看到两个版本。静态导出成功后，页面自动刷新。保持终端运行，按 Ctrl+C 停止。

在 Apple Silicon Mac 上执行 `npm run dev -- --desktop` 并在 Dory 中确认项目即可调试。遇到问题运行 `npm run doctor`。用户单独授权后，才能在该 Desktop 命令后加 `--directory /绝对路径` 读取已有的测试副本。真实路径不得传入前端。

## 交给 Agent 开发

> 请为 Studio 中缺失图片的占位符补齐无障碍说明，保持驱动只读。用样例数据测试两种布局、两种主题和四种语言，交付预览和本地安装包。

先读 [AGENTS.md](../AGENTS.md)。运行 `npm run --silent docs -- api.driver --locale zh --json` 查询本地驱动 API。自动化预览命令 `npm run --silent preview -- --locale zh --json` 每行输出一个 JSON 事件，预览地址仅在本机使用。

- 保持 `dory.manifest.json` 与驱动握手一致。用 `app.getContext()` 获取实际允许的方法，通过 `data.scan` 读取记录，通过 `driver.invoke` 调用 `searchSimilar` 和 `listVersions`。
- 同步维护 `frontend/app/strings.ts` 和清单里的本地化标题。组合模式的菜单由 Dory 显示，完整模式由 Studio 显示，并通过 SDK 打开 Explorer。复用宿主主题变量，保留原始数据和每个视图的浏览状态。

## 验证与打包

重新构建前先停止预览。发行测试使用临时密钥，验证两种布局，并比较读取前后的样例数据库摘要。

```sh
npx --no-install playwright install --only-shell chromium
npm test && npm run check
npm run build && npm run typecheck && npm run test:ui
npm run test:release
npm run package
```

在目标平台用原生打包脚本生成安装包。交付 `dist/local/<version>/composed/` 下的文件路径、测试结果和重启预览命令。正式签名和发布需要单独授权，详见[独立发行说明](../README.md#build-independent-releases)。
