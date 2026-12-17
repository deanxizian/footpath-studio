# 数据与部署

## 两种构建

| 命令 | 数据来源 | 使用场景 |
| --- | --- | --- |
| `pnpm build` | 源码中的合成示例 | CI、独立使用者、演示部署 |
| `pnpm build:history` | R2 公开历史清单 | 维护者的公开历史站 |
| `pnpm dev:archive` | 本机 `private-data/data/` | 有本地历史快照的开发环境 |

## 通过 Cloudflare R2 分发历史

维护者的 Vercel 项目和 GitHub Actions 仓库变量都设置为 `FOOTPATH_R2_ORIGIN=https://footpath.deanxi.xyz`。构建从 `current.json` 读取数据版本、记录数、索引和基准摘要，核对轨迹算法版本后写出 `data/version.json`。浏览器从 R2 加载预计算的分析索引，按活动读取明细，仅在查看特定里程段的三维轨迹时读取原始轨迹，网站域名下的 `/data/<SHA-256>.bin` 链接重定向到 R2 根目录的同名对象。

R2 在桶根目录保存轨迹、总索引、分析索引和按次读取的活动明细 `<SHA-256>.bin`、三维基准 `references-<SHA-256>.json`、版本清单 `snapshot-<SHA-256>.json` 和当前清单 `current.json`。同步先校验引用的全部对象，再用上次读取的 ETag 有条件地替换 `current.json`。失败或并发写入时可从当前版本重试。旧快照及其对象可用于固定版本重建。

`footpath.deanxi.xyz` 与旧域名 `footpath-data.deanxi.xyz` 绑定同一个 `footpath` 桶。构建会把数据域名写入网页，因此旧部署仍需保留旧域名。旧域名上的 Cloudflare URL 改写继续将 `/data/`、`/references/` 和 `/history/` 下的历史请求映射到桶根目录。已有旧版 R2 桶的部署，应先将内容复制到上述根目录文件名，核对摘要并配置旧地址改写，再切换构建和同步。

维护者仓库未设置 R2 环境变量时，`pnpm build:history` 从维护者的 R2 下载完整数据并生成自包含站。其他仓库可以指定自己的 R2 公共域名。已有 fork 未配置 R2 时继续读取该 fork 自己的月份 Releases。

## 在本机按月打包

需要按月离线分析时，下载现行数据，再在本机生成月份包。打包按北京时间的跑步开始日期分月。

```sh
node scripts/fetch-public-history.mjs --target public-history
pnpm pack:history --source public-history --output .cache/history-releases
```

工作流直接发布单次跑步。早期公开月包已经退役。已有旧清单和附件时，把附件放入 `.cache/history-releases/<tag>/`，再用 `--manifest <清单路径>` 校验并还原该版本。

## Vercel

导入 `deanxizian/footpath-studio`，根目录为仓库根，框架 Vite、Node.js 24、安装命令 `pnpm install --frozen-lockfile`、输出目录 `dist`。历史站构建命令为 `pnpm build:history`；其他使用者可以选 `pnpm build`。

代码通过 GitHub 集成部署：功能分支生成 Preview，PR 合入 `main` 后生产部署。数据通过 [Vercel Deploy Hook](https://vercel.com/docs/deploy-hooks) 部署：数据 Action 更新 R2 后，请求绑定 `main` 的 Hook，让同一份代码重新读取最新数据并构建。无需为了触发部署创建 commit。

Hook 地址只保存在 Repository Secret `VERCEL_DEPLOY_HOOK` 中，不放入源码或日志。Vercel 构建只读取 R2 公开清单，不接收 Stryd 会话。同步任务每次比较生产站的数据 revision、总索引、分析索引、基准与 R2 清单；不一致时触发部署并等待更新，超时会使 Action 失败，下次同步继续重试。定时和手动同步都在数据已是最新时跳过 Hook，没有强制重建选项。验证同步时无需再请求部署，避免 GitHub 合入 `main` 自动部署之后重复构建相同数据；需要排查构建故障时，在 Vercel 中手动 Redeploy。

### 部署保留

维护者的 Footpath Studio 项目采用 Vercel Hobby 和所在团队的默认期限，已取消、失败、预发布和生产部署均保留 **30 天**。可以在项目的 **Settings → Build and Deployment → Deployment Retention Policy** 查看或调整。

保留期限不是部署数量上限。Vercel 对最近的部署、当前生产域名和活跃分支等存在[保留例外](https://vercel.com/docs/deployment-retention#exceptions-to-the-retention-policy)，自动回收也存在延迟。启用 R2 后，新历史站部署仅包含应用和版本指针。大型旧部署按平台保留规则轮换。

## 还原指定版本

```sh
# 当前版本的摘要可对 current.json 原始字节计算 SHA-256 获得
node scripts/fetch-public-history.mjs --snapshot <快照SHA-256> --target public-history
pnpm exec vite build --mode public-history
node scripts/check-public-release.mjs --history
```

以上构建使用完整本地数据时，请在未设置 `FOOTPATH_R2_ORIGIN` 的维护者仓库运行。CLI 会校验总索引、各次跑步内容及引用关系。`--catalog-only` 仅还原索引。
