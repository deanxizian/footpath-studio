# 每日自动抓取

`Daily Stryd Footpath` 每天 **03:30 Asia/Shanghai**（UTC 19:30，`30 19 * * *`）运行一次。GitHub 的定时触发可能延迟；也可以在 Actions 页面手动运行。公共仓库长期没有活动时，GitHub 可能暂停定时工作流，需在 Actions 页面重新启用。

## 数据流程

1. 从已审阅的 `main` 执行代码，使用 Repository Secrets 中的邮箱和密码登录 Stryd，令牌只保存在本次进程内存中。
2. 从 R2 当前清单读取固定版本的总索引并校验 SHA-256，恢复可丢弃的抓取进度缓存。
3. 分页扫描全部 Stryd 日历，下载新记录，重查最近 14 天的活动。更早的活动如有名称、距离等信息变化，或缓存显示修订尚未发布，也会重查。默认最多检查 100 份，可手动设置 1–500 并启用 `recheck_all`。
4. 通过原始内容摘要识别新增或修订。只有数据或轨迹算法版本变化时才还原完整历史。还原固定使用步骤 2 读取的快照，合并新记录后校验全部引用，复用已有 R2 对象。
5. 新的轨迹、索引、基准及不可变版本清单核对通过后，重新确认 `main` 提交，再按旧清单的 ETag 切换 R2 当前版本。工作流中途失败时，下次从最后发布成功的版本继续。
6. 比较正式站和 R2 的数据版本、源站、索引及基准。版本文件缺失或内容落后时请求 Vercel Deploy Hook，等待网页更新。初次读取超时、服务器出错或响应无效时，任务报错并留待下次同步重试，避免重复构建。

运行摘要列出活动数、Footpath 数、新增与修订、待处理与失败数、R2 状态和网页更新结果。Stryd 拒绝访问或会话失效时停止并报错。

## 登录与缓存

- 每次运行用 `STRYD_EMAIL`、`STRYD_PASSWORD` 登录。密码只发送给 Stryd 的 HTTPS 邮箱登录接口；账号密码和令牌不写入日志、Git、Release、缓存或构建产物。
- 邮箱密码登录返回 `token`、`refresh_token`、`client_id`、`id`。运行中遇到 401 时，用内存中的刷新令牌续期，随后重试该读取请求一次。登录及刷新请求不自动重试；响应不确定或需要额外验证时停止本次运行，下次运行重新登录。
- 构建和打包子进程的环境会移除 Stryd 账号密码、GitHub Token 和 Vercel Hook。PR 的 CI 使用合成数据，不读取这些凭据。
- Actions Cache **仅缓存** `.cache/stryd-checks.json`：Footpath ID、检查/尝试时间、ETag、原始数据摘要。写入时按字段白名单重新构造 JSON，不保存任何会话字段。
- 缓存按运行 ID 和重试次数生成新 key；恢复最近的检查进度，以避免已检查项目或尚未处理好的旧记录占满下载额度。缓存缺失、过期或损坏时重建进度；不影响重新登录或 R2 中的历史数据。缓存读写失败不会阻止数据同步。
- Cache 可被有读取权限的工作流访问，不作为凭据存储。参见 [GitHub Cache 说明](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)。
- 工作流串行运行，仅从 `main` 执行同步。代码修改遵守分支保护与 PR 审查；普通 PR 的 CI 不引用任何账号或部署凭据。
- GitHub API 使用本次运行的短期 `GITHUB_TOKEN`，只授予 `contents: read` 用于核对主分支提交；不需要额外的 GitHub PAT，不授予 PR 或 Actions 写入权限。

## 配置

在 GitHub **Settings → Secrets and variables → Actions** 设置以下内容，凭据统一使用 **Repository Secrets**，无需创建 GitHub Environment。请仅向公开 R2 桶发布有权公开的数据。

| 配置 | 类型 | 用途 |
| --- | --- | --- |
| `STRYD_EMAIL` | Repository Secret | Stryd 账号邮箱 |
| `STRYD_PASSWORD` | Repository Secret | Stryd 账号密码 |
| `VERCEL_DEPLOY_HOOK` | Repository Secret | 触发 `main` 的 Vercel 构建 |
| `STRYD_SITE_URL` | 仓库 Variable | 公开生产站 HTTPS 根地址，用于核对数据版本 |

在 Vercel 项目的 **Settings → Git → Deploy Hooks** 创建绑定 `main` 的 Hook，将地址保存为上面的 Secret。Vercel 仍使用 `pnpm build:history` 构建，不接收 Stryd 账号密码。更新 R2 不会产生 Git push，因此保留 Hook 来触发数据更新后的构建；`STRYD_SITE_URL` 用于核对生产站数据版本，并在部署失败后重试。

在 Actions 手动运行 `Daily Stryd Footpath`，可设置 `max_downloads=1` 做小规模验证；`refresh_session=true` 同时验证本次内存会话续期。手动和定时运行都只在生产站的数据版本落后时请求部署，没有强制重建选项；数据已是最新时，摘要显示 `current`，不会重复触发 Hook。工作流默认按日运行，无需额外启用变量。需要暂停时，在 Actions 页面停用该工作流；恢复时重新启用。

抓取器仅使用 Python 标准库。开发验证：

```sh
python -m unittest discover -s tests/stryd -v
```

本地 `.env` 已被 Git 忽略，仅供本地测试；工作流直接读取 GitHub Secrets，不上传或读取 `.env`。密码变更后更新对应 Secret。直接 fork 本项目不会获得维护者账号或 Secret；启用 Actions 前需配置自己的凭据、初始 R2 快照、Vercel 部署及公开数据授权。构建和打包会自动使用 fork 的仓库，不会继续读取维护者仓库的数据。

## R2 配置与完整核对

给专用的 R2 Standard 桶绑定公共 HTTPS 域名，并为公开文件开启跨域 GET 和 HEAD。GitHub Actions 仓库变量 `FOOTPATH_R2_ORIGIN`、`R2_ACCOUNT_ID`、`R2_BUCKET` 分别填写公共源站、账户 ID 和桶名。维护者使用 `https://footpath.deanxi.xyz` 和 `footpath` 桶。仓库机密 `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` 使用仅具备该桶对象读写权限的 S3 访问密钥。Vercel 只使用公共变量 `FOOTPATH_R2_ORIGIN`。

在 `main` 手动运行 `Daily Stryd Footpath` 并勾选 `r2_only`，可只从 R2 重建完整历史、校验所有轨迹并重算基准。已有且匹配的对象会跳过上传。该模式使用仓库只读权限及桶专用凭据，无需 Stryd 凭据。正常同步仅在数据或算法变化时才写 R2。发布的轨迹、总索引、三维基准和版本清单均使用桶根目录。首次使用自己的空桶时，先准备已授权的完整 `data/` 目录，再运行以下命令。

```sh
node scripts/publish-r2.mjs stage /path/to/data /tmp/footpath-candidate.json
node scripts/publish-r2.mjs activate initialize /tmp/footpath-candidate.json
```

初始化仅可创建缺失的当前清单。日常切换使用先前快照的 SHA-256 作为预期版本。发布使用 GitHub 托管 Ubuntu runner 自带的 AWS CLI。
