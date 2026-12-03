# 数据与部署

## 两种构建

| 命令 | 数据来源 | 使用场景 |
| --- | --- | --- |
| `pnpm build` | 源码中的合成示例 | CI、独立使用者、演示部署 |
| `pnpm build:history` | R2 公开历史清单 | 维护者的公开历史站 |
| `pnpm dev:archive` | 本机 `private-data/data/` | 有本地历史快照的开发环境 |

## 通过 Cloudflare R2 分发历史

维护者的 Vercel 项目设置 `FOOTPATH_R2_ORIGIN=https://footpath-data.deanxi.xyz`。构建从 `history/current.json` 读取数据版本、记录数、索引和基准摘要，核对轨迹算法版本后写出 `data/version.json`。浏览器从 R2 加载索引、轨迹和基准，旧的 `/data/<SHA-256>.bin` 链接重定向到同一对象。

R2 按内容摘要保存轨迹、索引、基准和每个已发布版本的清单。同步先校验引用的全部对象，再用上次读取的 ETag 有条件地替换 `history/current.json`。失败或并发写入时可从当前版本重试。旧快照及其对象可用于固定版本重建。

维护者仓库未设置 R2 环境变量时，`pnpm build:history` 从维护者的 R2 下载完整数据并生成自包含站。其他仓库可以指定自己的 R2 公共域名。已有 fork 未配置 R2 时继续读取该 fork 自己的月份 Releases。

## 早期月份归档

原 GitHub 月包、旧版索引、清单及发布说明保存在 [R2 归档清单](https://footpath-data.deanxi.xyz/archive/github-releases/index.json)。按 `tag` 选择月份，使用附件的 `url` 下载，并按 `sha256` 核验。`source` 记录迁移前的原地址。每个月包包含按北京时间跑步开始日期归档的索引及三维轨迹，可独立解包。原目录中的 URL 保留作溯源，历史导入脚本会把维护者的旧附件地址映射到 R2。

## Vercel

导入 `deanxizian/footpath-studio`，根目录为仓库根，框架 Vite、Node.js 24、安装命令 `pnpm install --frozen-lockfile`、输出目录 `dist`。历史站构建命令为 `pnpm build:history`；其他使用者可以选 `pnpm build`。

代码通过 GitHub 集成部署：功能分支生成 Preview，PR 合入 `main` 后生产部署。数据通过 [Vercel Deploy Hook](https://vercel.com/docs/deploy-hooks) 部署：数据 Action 更新 R2 后，请求绑定 `main` 的 Hook，让同一份代码重新读取最新数据并构建。无需为了触发部署创建 commit。

Hook 地址只保存在 Repository Secret `VERCEL_DEPLOY_HOOK` 中，不放入源码或日志。Vercel 构建只读取 R2 公开清单，不接收 Stryd 会话。同步任务每次比较生产站的数据 revision、索引、基准与 R2 清单；不一致时触发部署并等待更新，超时会使 Action 失败，下次同步继续重试。定时和手动同步都在数据已是最新时跳过 Hook，没有强制重建选项。验证同步时无需再请求部署，避免 GitHub 合入 `main` 自动部署之后重复构建相同数据；需要排查构建故障时，在 Vercel 中手动 Redeploy。

### 部署保留

维护者项目在 Vercel 的 **Settings → Build and Deployment → Deployment Retention Policy** 中设置：取消、失败和预览部署保留 **1 天**，生产部署保留 **1 天**。此设置保存在 Vercel 项目中，fork 本仓库不会继承。

保留期限不是部署数量上限。Vercel 对最近的部署、当前生产域名和活跃分支等存在[保留例外](https://vercel.com/docs/deployment-retention#exceptions-to-the-retention-policy)，自动回收也存在延迟。启用 R2 后，新历史站部署仅包含应用和版本指针。大型旧部署按平台保留规则轮换。

## 还原指定版本

```sh
# 当前版本的摘要可对 history/current.json 原始字节计算 SHA-256 获得
node scripts/fetch-public-history.mjs --snapshot <快照SHA-256> --target public-history
pnpm exec vite build --mode public-history
node scripts/check-public-release.mjs --history
```

以上构建使用完整本地数据时，请在未设置 `FOOTPATH_R2_ORIGIN` 的维护者仓库运行。CLI 会校验总索引、各次跑步内容及引用关系。`--catalog-only` 仅还原索引。`--manifest /path/to/published-history.json` 可导入迁移前的月份清单。`pnpm pack:history --source private-data --output .cache/monthly-publication` 可以在本地重新生成旧格式月份包。
