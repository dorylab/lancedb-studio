# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

用只读方式浏览本地 LanceDB 数据表。在数据集中选择 **products → 图库 → Product 001 → 查找相似记录**。样例共 123 行，返回 ID 2–11 的十条相似记录，另有两张缺失或损坏的图片和两个历史版本。可从 Dory 侧栏切换到历史版本和内置 Explorer。

## 启动样例

使用 Node 24 和 npm，支持 Apple Silicon Mac 及 glibc Linux x64/arm64。npm 包发布前，将 `KIT` 设为包含六个对应版本压缩包的目录。首次安装其他依赖可能需要网络。

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run preview -- --locale zh
```

样例生成在 `fixtures/data`。开发驱动拥有当前用户的系统权限。默认仅使用样例目录，真实目录需要单独授权。执行 `npm run dev -- --desktop` 唤起 Dory 并批准项目，按 Ctrl+C 停止。

## 开发

本项目由公开 blank-datasource 模板创建。React 页面位于 `frontend/src`，共享 Zod 契约生成 `@dory/generated` 客户端类型。隔离的 TypeScript 后端位于 `backend/src/handlers`，原生驱动位于 `driver/src`。保存组件即可刷新浏览器，单独修改后端时保留当前页面。可从开发检查器查看修订号。

```sh
npm run docs -- datasource --locale zh
npm run docs -- api.driver --locale zh
npm run doctor -- --locale zh
```

可给 Agent 这样的任务。请改进缺失图片的无障碍提示，保留四语和主题，用样例完成测试，交付预览地址和本地安装包。

## 验证与打包

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npx --no-install playwright install --only-shell chromium
npm run test:e2e
npm run check
npm run build
npm run package
```

在目标平台打包。Linux 需安装 GNU binutils 用于 strip。App Kit 根据 `driver/package.json` 选择已锁定的原生依赖，输出 `.dory/build` 和本机的 `dist/*.doryapp`。正式签名和发布需单独授权。
