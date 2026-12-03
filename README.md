# Footpath Studio

用于对比 Stryd Duo 三维足部轨迹、分析左右脚指标及长期跑姿趋势的独立网页工具。不是 GPS 路线查看器，也不是 Stryd 官方产品。

## 功能

- 单页深色分析工作区：三维轨迹与本次指标并排，长期趋势位于下方，左脚橙色、右脚蓝色。
- 三维图叠加本次与历史基准的平均轨迹，实线表示本次，虚线表示基准；公里范围条同时更新轨迹和指标。
- 默认最近一次跑步，以截至最新一次跑步的最近 90 天为基准，范围内包含所选跑步；全局可选 30、60、90、180、365 天，统一更新三维轨迹、指标与左右差异的基准，以及历史趋势和变化摘要。切换活动不改变基准和趋势。逐指标剔除极端离群值后取平均，各次跑步等权。
- 同时查看各脚相对基准的变化、左右差异的方向及大小，以及所选时间范围内从期初到期末的变化。
- 手动拖动范围条两端选择起止公里，默认全程；公里位置由片段速度累计并按总里程校准，以“≈”标注估算，基准和历史趋势保持独立。
- 趋势与顶部共用所选天数，始终展示截至最近一次跑步的范围，切换活动不会移动趋势图；每次跑步一个点，悬停时两张图同步突出对应记录，叠加最近 5 次有效跑步的平均值。摘要使用范围内期初和期末各最多 5 次跑步均值，不引入更早周期的数据。
- 包含所有配速、路面和跑鞋。页面直接加载同步历史，无导入、导出或重新开始入口。
- 可选 GitHub Actions 每日抓取，将新轨迹写入 R2，自动更新网页，不产生数据 commit 或 PR。

三维轨迹位于页面主区域，支持旋转、侧面、后方、俯视及左右脚镜像。坐标刻度和幅度以厘米（cm）显示，不等同于人体步幅或身体振幅。缺失值不补零，每侧每项至少需要 3 个有效片段。计算方法见 [分析口径](docs/analysis.md)。

## 快速开始

需要 Node.js 24 和 pnpm 11.19.0。

```sh
npm install -g pnpm@11.19.0
pnpm install --frozen-lockfile
pnpm dev
```

全新 clone 默认展示 24 次数学合成的演示跑步，不需要账号或密钥；页头明确标注“合成演示”。历史站直接加载已发布的数据集。具备本地归档时可运行 `pnpm dev:archive`。

```sh
pnpm test
pnpm build
pnpm preview
```

## 公开历史数据

维护者 deanxizian 已同意公开自己的历史 Footpath。数据包括足部坐标、时间、活动名称、距离及速度。当前记录数见 [R2 历史清单](https://footpath-data.deanxi.xyz/history/current.json)。

历史数据保存在 Cloudflare R2。浏览器按需读取总索引、所选跑步的完整轨迹和预先计算的三维基准。Vercel 部署只携带应用和版本文件。早期月份包、历次修订和原发布说明可以从 [旧 Release 归档](https://footpath-data.deanxi.xyz/archive/github-releases/index.json) 获取。每个附件的 `url` 指向 R2，`sha256` 可校验下载内容。

```sh
# 从维护者仓库构建自包含的历史站
pnpm build:history
pnpm preview
```

`Daily Stryd Footpath` 按北京时间 **03:30** 每日检查新数据。发生新增或修订时，工作流先发布并校验 R2 对象，最后切换历史清单，通过 Vercel Deploy Hook 刷新网页。GitHub Actions 只需仓库读取权限。应用代码通过 PR、CI 和代码审查合并。配置见 [每日自动抓取](docs/stryd-sync.md)。

## 项目目录

```text
src/                   网页、三维渲染、数据模型和合成示例
tests/                 数据完整性和分析行为测试
scripts/               历史快照打包、校验与构建检查
scripts/stryd/          可选的账号登录、抓取与进度缓存
docs/                  分析方法、格式和部署文档
.github/               PR 模板、无密钥 CI 和仅从 main 执行的每日抓取
```

`private-data/`、`public-history/`、`.cache/`、`dist/` 都是本地生成目录，不进入 Git。软件采用 [MIT](LICENSE) 许可证；依赖及参考来源见 [第三方说明](docs/attribution.md)。

所有应用更改通过 PR，经 CI 与审阅后合入 `main`。参见 [贡献指南](CONTRIBUTING.md)。
