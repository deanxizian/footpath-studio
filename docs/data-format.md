# 原始数据格式

解析器支持原始 Stryd JSON 的 `foot_data_list`，或以下紧凑格式。主页面直接读取同步历史，不提供手动导入入口。每个片段至少包含两个有限 XYZ 点和有限时间戳；`side: 1` 为左脚，`side: 2` 为右脚。

```json
{
  "format": "footpath-studio-v1",
  "title": "我的跑步",
  "segments": [
    {
      "side": 1,
      "timestamp": 1700000000,
      "timestamp_frac": 0.25,
      "speed": 3.4,
      "power": 220,
      "ground_contact_time": 230,
      "stride_time": 680,
      "points": [[0, 0, 0], [0.5, 0.1, 0.2], [0, 0, 0]]
    }
  ]
}
```

原始格式使用 `positions: [{"x":0,"y":0,"z":0}, ...]`，其余字段含义相同。原始和紧凑格式中的 XYZ 坐标及幅度均以米（m）保存；页面在显示时换算成厘米（cm）。缺失的速度、功率和时长指标保留为空；没有速度的片段仍可参与轨迹对比。

解析工具中的批量文件读取限制为单文件 128 MB、单批 256 MB。合成演示和独立解析工具按起止时间、片段数和点数去重；线上历史由同步脚本维护。

发布格式使用 `data/version.json` 指向 gzip 压缩的索引。所有 `.bin` 文件以压缩字节的 SHA-256 命名，索引包含逐次统计行与几何文件地址。浏览器校验摘要后才解压，几何文件按需加载，最多缓存 3 次网络加载的跑步。

R2 的 `history/current.json` 使用 `footpath-r2-history-v1` 格式，保存数据版本、记录数、索引名、基准文件名和轨迹算法版本。`history/snapshots/<SHA-256>.json` 保存该版本的相同字节，可用于重现。迁移前的月份清单使用 `footpath-studio-monthly-history-v2` 格式，旧月包按北京时间的跑步开始日期划分。月包与原始摘要可在 [历史归档](https://footpath-data.deanxi.xyz/archive/github-releases/index.json) 查询。
