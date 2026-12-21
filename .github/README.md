# DataTrace · AI 数据分析工作台

把 CSV、Excel 或 Parquet 表格变成一份可以核对的分析报告。先检查数据质量，再比较候选模型，最后回看每个数字来自哪次计算。

[画像与图表](../docs/product/PROFILE_CHARTS.md) · [导入设置](../README.md#导入数据) · [本地启动](../README.md#开始开发) · [评测方法](../docs/quality/AGENT_EVALUATION.md) · [完整开发文档](../README.md)

![DataTrace 分层数据表与统计图](../docs/design/cover.jpg)

## 关联两张表，看看销售额与什么有关

上传门店与销售样例，在「数据 → 合并数据」按门店编号关联两表。打开「智能画像报告」，从相关热力图进入散点图，核对客流量和销售额的关系。无需模型密钥，需要连接后端。

[样例、操作步骤与限制](../docs/product/DATA_STUDIO.md) · [报告截图](../docs/product/insights.png)

## 先看看数据

在「数据 → 画像与图表」输入 `按地区统计销售额总和`，再固定结果，换成 `销售额分布` 对照查看。界面会列出有效行数和缺失比例。两步都无需训练模型。

[下载示例 CSV](../docs/product/orders.csv) · [查看实测截图和统计口径](../docs/product/PROFILE_CHARTS.md)

## 如何核对一条结论？

假设你问「这个分类模型的准确率是多少？」你可以沿着回答追到原始结果。

1. **看指标来源**。报告引用留出测试集上的分数。训练过程中的交叉验证分数单独保留，用于比较候选模型。
2. **看模型错在哪**。打开混淆矩阵，找出最容易被误判的类别，再与基线模型比较。
3. **看执行记录**。回放 Agent 调用过的工具和引用的结果，无需重新训练。

[查看 50 个评测场景](../backend/tests/fixtures/llm_eval/evidence_narrative_cases.json) · [了解建模方法](../README.md#真实分析与建模)

## 开始使用

基础分析和建模无需模型密钥。要让助手解释结果、提出清洗方案，请配置模型服务并开启 `LLM_ENABLED=true`。你可以修改方案，确认后再执行。

[React 前端](../frontend/README.md) · [FastAPI 后端](../backend/README.md) · [部署指南](../docs/deployment/DEPLOYMENT.md) · [项目进度](../docs/development/PROJECT_STATUS.md)
