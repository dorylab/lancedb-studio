# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

LanceDB Studio 1.5.0 在 Dory 中提供只读浏览和检索界面。你可以从一张标错的图片出发，查找相似训练样本，对比索引检索和精确扫描，再把需要复核的记录保存下来。运行示例无需模型密钥。

在支持插件写入的 Dory 中，Work 获得授权后可向已有本地表新增、修改或删除一行。「写入前确认」模式下，请先核对操作参数。写入需使用表的最新版本，新增时需提供全部字段。修改和删除前，先用 `query` 读取目标行，使用该版本返回的内部 `id`。每次变更后都要重新读取最新版本。单次请求上限为 16 KiB。自动生成向量的表和对象存储仍为只读。

[表格](assets/studio-table.png) · [图库](assets/studio-gallery.png) · [检索对比](assets/studio-similar.png) · [向量空间](assets/studio-embeddings.png) · [SQL](assets/studio-sql.png) · [保存查询](assets/studio-sql-save.png) · [历史版本](assets/studio-history.png) · [筛选](assets/studio-filter.png) · [深色模式](assets/studio-filter-dark.png) · [资源浏览](assets/studio-explorer.png) · [版本差异](assets/studio-versions.png)

## 在 Work 中分析数据

Dory 0.45.0 及以上版本可将结果快照用于 Chart 和 Report。选择本地或对象存储连接后，使用以下只读方法。

- `workCount` 在数据源端统计符合条件的记录数。使用 `workQuery` 读取标量字段。例如 `{"table":"products","columns":["id","name"],"pageSize":50}` 会按固定版本读取示例的 123 行。需要筛选时传入 `filter`，例如 `[{"column":"id","op":"lte","value":"120"}]`。可重跑的最新版本查询支持手动刷新。
- `workSearch` 支持 `vector`、`fts` 和 `hybrid`。在工具和参数中同时指定 `topK`。全文检索要求已有全文索引。以内部 `rowId` 为样本时还需传入对应的 `version`。每次最多返回 200 个匹配项，响应大小限制可能缩短结果。检索与指定版本的查询仅保留快照。
- Knowledge 通过 `describeMetadata` 读取完整字段定义。检查结构变化不会直接修改 Markdown。

## 启动离线示例

使用 Node 24 和 npm，支持 Apple Silicon Mac 及 glibc Linux x64/arm64。新版 App Kit 和 SDK 已固定在 `vendor/`，首次安装其余依赖可能需要联网。

```sh
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run demo:preview -- --locale zh
```

预览在临时项目中运行，会读取 `fixtures/demo/data` 的副本。若该目录不存在，预览会在临时项目中生成示例。需要反复使用时，可先执行一次 `npm run demo` 生成本地副本。按 Ctrl+C 退出。开发驱动拥有当前用户的系统权限，真实目录和外部服务需单独授权。

## 排查一条错误标注

1. 打开 **数据集 → images → 图库**。示例里有 5,000 个程序生成的几何图案。`id = 1` 的琥珀色圆形被标成了 `Square`。打开它，选择 `image_embedding`，点击 **查找相似记录**。
2. 源图片属于评估集。先选中它，再在 **检索** 中添加 `split = train` 过滤条件。使用余弦距离查找前 20 条，启用精确扫描对比，查看漏项和排名变化。还可以查看执行计划、复制 JavaScript SDK 查询。主动开启运行时分析会再次执行检索。
3. 在 `caption` 上全文搜索 `amber`。混合检索用倒数排名融合（RRF）合并全文和向量结果。图片向量由像素颜色汇总得到，`text_embedding` 由词语哈希生成。
4. 打开 **历史版本**，将当前快照与 `baseline`（4,900 条，未建索引）及 `indexed`（已建索引，尚未追加 100 条）比较。在另一版本重放时会使用源向量。内部行 ID 只对原快照有效，因此结果中可能再次出现源记录。
5. 查看字段结构、索引覆盖率与统计数据，或用 PCA 和 UMAP 绘制二维或三维散点图。圈选需要复核的样本并保存，可导出包含版本和行 ID 的 JSON 清单，或把选定的标量列导出成 CSV、JSONL。

## 检索实验

[配置参数](assets/playground-options.png) · [对比结果](assets/playground-zh.png) · [深色模式](assets/playground-dark-zh.png) · [桌面端](assets/playground-desktop.png) · [字段授权](assets/playground-consent.png) · [Web 语义检索](assets/playground-web.png)

在 **数据集 → images → 检索** 中选择「查询文本」，选中 `text_embedding`，输入 `amber triangle`。离线预览使用与示例相同的 64 维词哈希模型。核对模型后确认向量空间，再添加对比组，将 B 设为「混合」，勾选「重排模型」，选择 `caption`，点击「全部运行」。

- 一次可比较 2–4 组。展开配置可修改距离、Top K、前置或后置过滤、探测分区数和精排系数。重排在召回和 RRF 融合之后执行，最多读取 200 条候选、8 个文本字段。每条最多 4 KiB，合计最多 512 KiB。
- 用「相关」「部分相关」「不相关」标注结果，再次点击取消标注。完整标注当前结果并集后显示 Precision 和 nDCG，计算 Precision 时部分相关也计入相关。ANN Recall 仅用于同一查询在重排前的索引结果与精确扫描对比。
- 保存实验会保存配置、标注和指标摘要。勾选后才保存查询文本。原始向量需要重新粘贴，生成向量和候选正文不保存。恢复后需手动运行。快照变化后不会复用旧标注。

### 使用 Dory 原生服务商

宿主需要支持 AI 权限的 Dory 0.40.1 或更高版本。进入 **设置 → AI 服务商**，为已有配置添加 OpenAI 兼容 Embedding 或 Cohere、Jina 兼容重排模型。可以按用途设置默认模型并测试。插件通过 Dory 调用模型，首次运行时检查发送范围。在应用中心的后端设置或开发调试面板的权限页可以撤销本连接的 AI 授权。相同维度不能保证模型兼容。

如需离线验证原生调用，先运行 `npm run retrieval`，再运行 `npm run retrieval:server`，仅连接本机 `fixtures/retrieval/data`。在 Dory Desktop 新增 OpenAI 兼容服务商，地址为 `http://127.0.0.1:8787/v1`，密钥留空。添加以下模型。

| 模型                   | 适用场景                                                                          |
| ---------------------- | --------------------------------------------------------------------------------- |
| `crc32-words-64`       | `words.vector`，64 维，可任意输入文本                                             |
| `apple-sentence-en-v1` | `sentences.vector`，512 维预计算英语语义向量，试用 `Photographing stars at night` |
| `term-overlap`         | 使用 Cohere 或 Jina 协议，选择 `body` 字段做确定性重排                            |

真实语义样例使用 Apple NaturalLanguage 在本地生成，服务只支持随附的英文问题和样本正文。它不会下载模型或调用云端。可用 `fixtures/retrieval-embeddings.swift` 检查生成过程。按 Ctrl+C 停止本地服务。

## 宿主能力和使用上限

新版 Dory 连接成功后会优先打开 **SQL 控制台**，不可用时打开 **数据集**。侧栏里已授权的 **SQL 控制台** 和 **资源浏览** 排在 **数据集**、**历史版本** 前面。打开 `images`，选中 v1，点击工具栏的 **在 SQL 控制台中打开**。运行 `SELECT count(*) FROM images` 可查到 4,900 行，在控制台切换到 v4 后再运行可查到 5,000 行。

在表树里点击 **+** 添加关联表，最多可选择四张表，每张表可单独选版本。按 ⌘S 或 Ctrl+S 打开 **保存查询**，SQL 和各表的快照版本会一起存入 **我的查询**。在已安装的连接中，有权限时可勾选 **添加到知识库**。从 **查询** 重新打开时会恢复原来的快照。开发会话只在本地保存个人查询。

请在 Dory 中打开已安装的连接来运行和保存 SQL。没有 Dory SQL 控制台的独立预览仍可浏览和检索数据集。旧版内嵌编辑器保存的查询不会自动迁移。

固定版本的 Kit 支持基础浏览和检索。SQL、直接下载及音视频播放需要宿主提供对应能力。使用新版 Kit 预览时，先装好其依赖，指定 CLI 的绝对路径。

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run demo:preview -- --locale zh
```

- DuckDB 可对选中快照的标量列执行一条只读 SELECT 或 WITH 查询。输入最多 20 万行、64 MiB，结果最多显示 1,000 行。宿主不支持直接下载时，可预览导出内容。
- 支持以现有记录或粘贴的向量发起检索，最多返回 200 条。全文检索需要已有全文索引。降维最多抽取 20,000 条，向量分量总数不超过 2,400 万。
- 支持按需为 8 MB、800 万像素以内的 JPEG 和 PNG 图片生成缩略图。原图和音视频预览每项最多 3 MB，具体格式取决于浏览器解码能力。查看器不会访问外部 Blob URI。
- 每次最多选择 5,000 条。每位用户在每个连接中可保存 24 条查询或样本集，每项最多 144 KiB。单次响应和导出需在 4 MiB 内预留封装空间。预览模式仅临时保存数据。
- S3、MinIO、Agent 和 MCP 需要在 Dory 宿主中配置并授权。凭据由宿主管理。示例仅使用本地数据。

## 开发与验证

`driver/src` 中的 `defineDriver` 从 `dory.manifest.json` 读取能力声明，统一管理连接生命周期和请求校验。驱动负责数据库操作，Work 审批与回读验证由宿主处理。

使用常规预览运行较小的回归样例。`fixtures/data` 包含 123 个商品、两张缺失或损坏的图片和两个版本。选择 **products → 图库 → Product 001 → 查找相似记录**，会返回 ID 2–11。停止预览后继续执行文档和诊断命令。

```sh
npm run preview -- --locale zh
npm run docs -- datasource --locale zh
npm run docs -- api.driver --locale zh
npm run doctor -- --locale zh
```

React 页面位于 `frontend/src`，隔离的 TypeScript 处理器位于 `backend/src/handlers`，原生驱动位于 `driver/src`。修改 `shared/contract.ts` 后执行 `npm run generate` 以更新 `@dory/generated`。需要与桌面端联调时运行 `npm run dev -- --desktop`，在 Dory 中批准项目，再通过 Inspector 查看当前修订。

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

本地安装时运行 `npm run package:local`，再从 `dist/local` 选择未签名的 `local.lancedb-studio` 安装包。它使用独立的驱动 ID `local-lancedb`，保留 `dist` 中原有的 `dory.lancedb-studio` 安装包。

请在目标平台打包。Linux 需要 GNU binutils 中的 `strip`。App Kit 选择锁定的原生绑定，生成 `.dory/build` 和 `dist/*.doryapp`。签名和发布需要单独授权。

[驱动性能测试](docs/benchmarks.md)记录了两轮本机测量，涵盖 10 万条 768 维向量和 100 万条标量记录。执行 `node scripts/benchmark.mjs` 可复现。数据不含界面渲染和网络延迟。

用新版 Kit 运行浏览器测试时，还会验证跨表查询与 JSONL 下载。

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run test:e2e
```
