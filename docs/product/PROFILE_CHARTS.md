# 在建模前查看字段画像和分组图

连接后端并上传[示例订单](orders.csv)，从「数据 → 画像与图表」进入。示例是 70 行合成数据。打开「仅看有缺失的字段」，可见销售额缺失 3 行，占 4.29%。关闭筛选可以查看其他字段。此筛选只影响字段列表。

![按地区统计销售额总和，正负数在零线的两侧，下方列出各字段的缺失情况](profile-chart.png)

## 试着复核一次统计

| 输入或操作 | 预期结果 |
| --- | --- |
| 按地区计数 | 华东 50 行、华北 13 行、华南 7 行。只看地区字段是否有效 |
| 按地区统计销售额总和 | 华东 250、华北 110、华南 −70。华北 3 行销售额为空，有效行共 67 行 |
| 固定对比，再输入「按地区统计销售额平均值」 | 华北均值为 11，分母为有效的 10 行。两张图分别标定刻度，请按数值比较 |
| 销售额分布 | 在最小值至最大值间等宽分箱。也可点字段行末的「直方图」 |
| 导出 JSON | 保留版本 ID、字段修订号、查询参数、行数、总组数和图中各点。未展示的分组和原始明细不在文件内 |

输入框接受完整字段名和指定句式。分组统计可把「平均值」换为「总和」「最大值」「最小值」。匹配时忽略空白和英文大小写。遇到歧义或未支持的句式，请用下拉框精确选择。输入的句子留在浏览器，只向后端发送确定的字段名、操作和修订号。

## 统计范围与限制

- **数据来源**　字段画像读取导入或清洗时保存的统计，去重数排除空值。历史版本缺少统计时显示「暂无」。图表从单个已就绪版本读取所需列，与预览已加载的页数无关。演示模式仅使用内置 12 行样例。
- **字段选择**　一次可选一个分类字段和至多一个数值字段。分组适用分类、布尔、有序、地理编码。指标和直方图适用整型或浮点型的数值、货币、百分比。字段名最长 255 个字符。小样本中的分类可能被推断为文本，请先核对「字段 Schema」中的语义类型和分析角色。
- **权限与隐私**　必须有项目读取权限。敏感或排除字段隐藏画像统计，也不能作图。标识符、实体键和文本角色不参与作图。敏感性依赖现有字段标记，分组标签和小组统计仍可能包含可识别信息，分享 JSON 前请检查内容。修订号过期会拒绝查询，刷新字段后再试。
- **计算口径**　跳过所需字段为空或非有限值的行，不填零。数值采用浮点运算，页面展示最多 8 位有效数字，导出保留接口值。直方图至多 10 个区间，左闭右开，最后一段包含最大值。常量只列一组。无有效行时显示空结果。
- **规模**　单次作图最多 50 万行，所选 Parquet 列按元数据计的未压缩大小合计至多 64 MiB，最多 200 个有效分组。分组标签不可全为空白或超过 128 个字符。超限会提示，不抽样。按统计值降序取前 12 组，同值按标签排序。有效行数统计所有分组。
- **留存**　只保留一张固定图和一张当前图，离开标签页、刷新或更换版本时清空。不会新增数据版本、训练任务或报告证据。JSON 可供核对，目前没有导入恢复入口。
- **此标签页未覆盖**　多表关联另见[合并数据与智能画像报告](DATA_STUDIO.md)。此处不支持跨版本图表比较、自由对话、时间序列、任意公式、持久化仪表盘和自动写入报告。

## 实现与参考

接口定义见 [OpenAPI](../api/openapi.yaml)。`POST /projects/{project_id}/dataset-versions/{version_id}/chart` 为只读操作。参见[后端聚合](../../backend/app/services/charts.py)、[句式解析](../../frontend/src/features/data/chartQuery.ts)及[接口测试](../../backend/tests/contract/test_chart_contract.py)。

| 参考源码 | 在 DataTrace 中的取舍 |
| --- | --- |
| [Data Formulator · resolveChartFields](https://github.com/microsoft/data-formulator/blob/5477f0e236426dc8f74a498ec400414fba7fbc0f/src/app/chartRecommendation.ts#L82-L115) 和 [DataThread](https://github.com/microsoft/data-formulator/blob/5477f0e236426dc8f74a498ec400414fba7fbc0f/src/views/DataThread.tsx#L560-L648) | 将问题解析、字段匹配和图表显示分开。仅允许当前版本中明确匹配的字段，通过固定一张结果支持继续探索 |
| [AI Pipeline Studio · 会话历史](https://github.com/business-science/ai-data-science-team/blob/4ffeb7f38178aa250917f29b01355f8b89ba809e/apps/ai-pipeline-studio-app/app.py#L130-L154)、[数据集元信息](https://github.com/business-science/ai-data-science-team/blob/4ffeb7f38178aa250917f29b01355f8b89ba809e/apps/ai-pipeline-studio-app/app.py#L1765-L1810) 与 [快捷指令](https://github.com/business-science/ai-data-science-team/blob/4ffeb7f38178aa250917f29b01355f8b89ba809e/apps/ai-pipeline-studio-app/app.py#L3654-L3706) | 把输入解析成受限参数，用现有版本 ID 和修订号绑定结果。只在页面内保存聚合快照，避免复制原始表 |
| [DeepAnalyze · openPreview](https://github.com/ruc-datalab/DeepAnalyze/blob/afc697a11675c59683b9f6596c3ab3b3d661182a/demo/chat/frontend/components/three-panel-interface.tsx#L1468-L1495) | 将查看结果与下载放在一起。下载用户正在查看的统计和计算参数，无需重新运行 |
