# 数据与部署

## 两种构建

| 命令 | 数据来源 | 使用场景 |
| --- | --- | --- |
| `pnpm build` | 源码中的合成示例 | CI、独立使用者、演示部署 |
| `pnpm build:history` | 最新月份 Release 的动态目录 | 维护者的公开历史站 |
| `pnpm dev:archive` | 本机 `private-data/data/` | 有本地历史快照的开发环境 |

## 通过 Cloudflare R2 分发历史

维护者的 Vercel 项目设置 `FOOTPATH_R2_ORIGIN=https://footpath-data.deanxi.xyz`。`pnpm build:history` 从本仓库最新 Release 读取目录，核对 R2 的目录摘要、数据版本、记录数和轨迹算法版本，只将 `data/version.json` 放入部署的数据目录。浏览器从该 R2 域名下载压缩索引、当前跑步和基准。旧的 `/data/<SHA-256>.bin` 链接重定向到同一对象。未配置该变量时，命令继续生成自包含的历史站。

R2 发布器用对象的 MD5、大小及单次上传的 ETag 进行核对，浏览器解压 `.bin` 前验证 SHA-256。所有数据与基准就绪后，发布器才写入与 Release 目录及算法版本绑定的快照记录。旧对象供已打开的页面及部署回滚使用。更换基准算法时递增 `TRAJECTORY_VERSION`，从 `main` 执行 [R2 完整核对](stryd-sync.md#r2-配置与完整核对)，随后重新部署。

## 每月一个 Release

Release 标签使用 `footpath-YYYY-MM`，标题列出月份和跑步数量。按 `Asia/Shanghai` 时区的跑步开始日期分月；跨月的一次跑步整体归入开始月份。新增或修订数据更新对应的月份 Release，只有出现新的月份才创建新的 Release。

- `footpath-YYYY-MM-<摘要>.tar`：当月独立的 `data/version.json`、压缩索引和被引用的三维轨迹。
- 最新月份的 `footpath-catalog-<摘要>.tar`：完整历史的总索引与版本文件。
- 最新月份的 `published-history.json`：网站当前目录，包含每月包的固定 URL、大小、SHA-256 与跑步数量。带摘要的同名 JSON 是发布及故障恢复时使用的不可变目录副本。

每个 Release 正文的“下载本月最新 Footpath 数据”指向当前月包；旧修订附件保留用于校验和回溯。新月包先上传并验证，网站目录最后切换，避免构建读取未完成的上传。小目录文件替换期间的短暂 404 会重试；下一次同步也能从不可变副本修复中断的目录替换。

构建和打包自动识别当前仓库：Vercel 使用 `VERCEL_GIT_REPO_OWNER` / `VERCEL_GIT_REPO_SLUG`，GitHub Actions 使用 `GITHUB_REPOSITORY`，本地使用 Git 的 `origin`（支持 GitHub HTTPS 和 SSH 地址）。Vercel 项目需开启 Automatically expose System Environment Variables；云端仓库信息缺失或无效时会报错，避免误用其他仓库的数据。无需维护来源配置文件。

默认构建从该仓库读取 `releases/latest/download/published-history.json`，不需要 GitHub API Token，也不依赖匿名 API 配额。最新月份必须保持 GitHub 的 Latest；以后发布软件版本时，应避免把软件 Release 设为 Latest。

自包含构建和 R2 初次回填最多同时流式下载 4 个包，验证大小和 SHA-256，再检查归档路径、文件类型、每个数据文件摘要、月份及索引引用。每月活动必须与总索引完全一致；汇总后再次校验全部记录。失败即停止构建，不回退到合成示例。已校验的包缓存在 `.cache/history-releases/<tag>/`，实际使用的清单写入 `.cache/published-history.json`，均不进入 Git。

## Vercel

导入 `deanxizian/footpath-studio`，根目录为仓库根，框架 Vite、Node.js 24、安装命令 `pnpm install --frozen-lockfile`、输出目录 `dist`。历史站构建命令为 `pnpm build:history`；其他使用者可以选 `pnpm build`。

代码通过 GitHub 集成部署：功能分支生成 Preview，PR 合入 `main` 后生产部署。数据通过 [Vercel Deploy Hook](https://vercel.com/docs/deploy-hooks) 部署：数据 Action 更新 Releases 后，请求绑定 `main` 的 Hook，让同一份代码重新读取最新数据并构建。无需为了触发部署创建 commit。

Hook 地址只保存在 Repository Secret `VERCEL_DEPLOY_HOOK` 中，不放入源码或日志。Vercel 构建只读取公开附件，不接收 Stryd 会话。同步任务每次比较生产站的数据 revision 与已发布目录；不一致时触发部署并等待更新，超时会使 Action 失败，下次同步继续重试。定时和手动同步都在数据已是最新时跳过 Hook，没有强制重建选项。验证同步时无需再请求部署，避免 GitHub 合入 `main` 自动部署之后重复构建相同数据；需要排查构建故障时，在 Vercel 中手动 Redeploy。

### 部署保留

维护者项目在 Vercel 的 **Settings → Build and Deployment → Deployment Retention Policy** 中设置：取消、失败和预览部署保留 **1 天**，生产部署保留 **1 天**。此设置保存在 Vercel 项目中，fork 本仓库不会继承。

保留期限不是部署数量上限。Vercel 对最近的部署、当前生产域名和活跃分支等存在[保留例外](https://vercel.com/docs/deployment-retention#exceptions-to-the-retention-policy)，自动回收也存在延迟。启用 R2 后，新历史站部署仅包含应用和版本指针。大型旧部署按平台保留规则轮换。

## 手动准备 / 重现数据

```sh
# 只在忽略的 .cache 目录内生成月份包与清单，不修改源码
pnpm pack:history --source private-data --output .cache/monthly-publication

# 重现保存过的具体目录版本（不依赖此刻的 Latest）
node scripts/fetch-public-history.mjs --manifest /path/to/published-history.json
pnpm exec vite build --mode public-history
node scripts/check-public-release.mjs --history
```

发布前应校验全部附件。日常发布使用 [每日自动抓取](stryd-sync.md) 中的流程；账号密码仅保存在 Actions Secrets 中。只分析某个月时，可以单独下载月包；不要将多个月包直接解压到同一目录覆盖各自的 `version.json`。页面直接读取已发布索引，不提供手动导入入口。历史构建另外生成 assets 下的逐次平均轨迹摘要，供浏览器计算所选天数的三维基准；本地派生缓存位于 `.cache/trajectory-references/`。
