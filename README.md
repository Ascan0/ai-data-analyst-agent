---
domain:
  - AutoML
tags:
  - data-analysis
  - fastapi
  - react
  - evidence
datasets:
  evaluation:
  test:
  train:
models:
license: apache-2.0
---

# DataTrace · AI 数据分析工作台

上传 CSV、Excel 或 Parquet 文件，检查数据质量，训练并比较模型，再导出分析报告。你可以逐步核对每个结论用到的数据、指标和工具调用。

[本地启动](#开始开发) · [建模方法](#真实分析与建模) · [Agent 评测](docs/quality/AGENT_EVALUATION.md) · [项目状态](docs/development/PROJECT_STATUS.md)

![DataTrace 分层数据表与统计图](docs/design/cover.jpg)

## 一次分析能查到什么？

以「模型准确率是多少？」为例，DataTrace 会引用留出测试集上的结果。你可以回看候选模型的交叉验证分数、基线模型表现和混淆矩阵，判断这个数字意味着什么。

- **计算与解读分开**。scikit-learn 负责训练和计算指标，语言模型根据已验证的结果撰写解读。
- **执行前确认**。你可以先修改 Agent 提出的清洗或建模计划，再确认执行。回放历史记录不会重新运行任务。

核心分析无需模型密钥。要使用对话助手，请配置模型服务并开启 `LLM_ENABLED=true`。更多例子见 [50 个评测场景](backend/tests/fixtures/llm_eval/evidence_narrative_cases.json)。

## 导入数据

- 在上传窗口选择一个文件。CSV 默认自动识别编码和分隔符，也可指定 UTF-8、GB18030、逗号、分号、制表符或竖线。CSV 和 Excel 的表头行号从 1 开始，界面上限为 10000。
- Excel 每次读取一张工作表。可以预填准确名称。若任务返回候选表名，点击「调整后重试」选择工作表，再次提交。重试会创建新任务，保留之前的失败记录。
- Parquet 按原有结构读取。单文件大小受服务端配置限制。演示模式只模拟进度，实际导入需连接后端。
- 同一标签页按项目记住待查询任务。刷新后可继续查看进度，浏览器不会保留文件，重新提交需要再次选取。停止跟踪不会取消服务端任务。

## 关联两张表，看看销售额与什么有关

上传门店与销售样例，在「数据 → 合并数据」按门店编号关联两表。打开「智能画像报告」，从相关热力图进入散点图，核对客流量和销售额的关系。无需模型密钥，需要连接后端。

[样例、操作步骤与限制](docs/product/DATA_STUDIO.md) · [报告截图](docs/product/insights.png)

## 画像与图表

导入[示例订单](docs/product/orders.csv)后打开「数据 → 画像与图表」。先筛出有缺失的字段，再输入 `按地区统计销售额总和`，或从下拉框选择分组、指标与统计方式。结果应包含华东 250、华北 110、华南 −70，销售额缺失的 3 行不会计入总和。演示模式使用内置的 12 行样例，验证文件请连接后端。

[界面、句式和统计边界](docs/product/PROFILE_CHARTS.md)

## 开始开发

项目采用 React + FastAPI 前后端分离架构，以 OpenAPI 作为接口唯一事实源。先阅读[开发协作入口](docs/README.md)，再根据工作方向进入：

- [前端说明](frontend/README.md)
- [后端说明](backend/README.md)
- [当前项目状态与发布进程](docs/development/PROJECT_STATUS.md)
- [历史并行开发任务计划](docs/development/PARALLEL_DEVELOPMENT_PLAN.md)
- [OpenAPI 契约](docs/api/openapi.yaml)

安装后端依赖：

```bash
./scripts/install_deps.sh
```

启动后端：

```bash
cd backend
cp .env.example .env
.venv/bin/alembic upgrade head
.venv/bin/uvicorn app.main:app --reload --port 8000
```

启动前端：

```bash
cd frontend
cp .env.example .env.local
pnpm install
pnpm dev
```

## 目录导航

```text
.
├── backend/                 # FastAPI API、领域服务、持久化、Worker 和测试
├── frontend/                # React 页面、API Client、Mock 和组件测试
├── docs/
│   ├── api/                 # OpenAPI、对接规范和契约变更记录
│   ├── data/                # 数据持久化规范和数据库实现说明
│   ├── design/              # 产品界面概念图
│   ├── development/         # 技术决策、并行开发计划和会话指南
│   └── product/             # PRD/SRS 及最终渲染件
└── scripts/                 # 安装、契约校验和文档生成工具
```

第三方依赖和运行缓存不属于项目源码：

```text
backend/.venv/
frontend/node_modules/
backend/data/
frontend/dist/
```

## 质量检查

```bash
ruby scripts/validate_openapi.rb docs/api/openapi.yaml

cd backend
uv sync --frozen --extra dev
uv run ruff check app tests
uv run mypy app
uv run pytest --cov=app

cd ../frontend
pnpm typecheck
pnpm test
pnpm build
```

## 部署

项目提供生产 Compose 拓扑，迁移、FastAPI API、数据库队列 Worker 与 Nginx 前端
分别运行，并要求外部 PostgreSQL、私有 S3、HTTPS Cookie 和严格 Host 配置。

```bash
cp .env.deploy.example .env.deploy
docker compose --env-file .env.deploy up --build
ENV_FILE=.env.deploy ./scripts/production_gate.sh
```

详细步骤见 [部署指南](docs/deployment/DEPLOYMENT.md)；正式标签发布的摘要、SBOM、
provenance、签名和迁移/Smoke 记录要求见
[发布证据模板](docs/deployment/RELEASE_EVIDENCE.md)；可重复的上线小流量、真实工作流与恢复验收见
[小流量验收说明](docs/quality/SMALL_TRAFFIC_ACCEPTANCE.md)和
[历史本地候选验收报告（2026-09-09）](docs/quality/RELEASE_ACCEPTANCE_2026-09-09.md)。
阿里云轻量应用服务器的最低可运行单机方案见
[阿里云轻量部署说明](docs/deployment/ALIYUN_LIGHTWEIGHT.md)。

面向只能运行一个容器的平台仍可使用根目录 `Dockerfile`，但 API 与 Worker 无法独立
扩缩容和隔离故障，只建议用于受控试点。正式流量使用 Compose/编排平台的分离拓扑。

生产环境支持外部 PostgreSQL 与 S3 兼容对象存储。设置 PostgreSQL
`DATABASE_URL`、`STORAGE_BACKEND=s3` 和对应 `S3_*` 变量后，元数据、上传文件、
数据版本和导出产物不再依赖容器磁盘。`/api/v1/health/ready` 会同时检查两项依赖。
生产 Compose 中 Worker 与 API 使用独立进程、内存和 CPU 配额，长任务不会在 API
进程执行。数据库提交失败时，接入 Worker 会回滚已落到对象存储的最终对象。

上线前还必须完成环境侧 TLS/WAF、PITR、S3 版本控制、告警、负载测试、恢复演练与
隐私/法律签署；见 [生产就绪签署清单](docs/deployment/PRODUCTION_READINESS.md)。

## 真实分析与建模

建模运行不再只返回固定 Dummy 数值。分类任务会比较 Dummy、逻辑回归和
HistGradientBoosting；回归任务会比较 Dummy、Ridge 和
HistGradientBoostingRegressor。数值和类别预处理统一封装在 sklearn Pipeline
中，并且只在训练分区拟合。

模型选择仅使用训练分区交叉验证，随机、分层、时间和 Group 拆分均有独立实现；
保留集只进行最终一次评估。运行会保存目标驱动 EDA、统计检验及 BH 校正、候选
模型比较、Dummy 对照、混淆矩阵或残差摘要、置换重要性、限制说明和可下载的
joblib 模型包。核心计算完全不依赖大语言模型；已接入的 LLM 只允许根据现有
Artifact 组织叙述，不能生成或改写指标。

大模型扩展的 Gate L0～L4 已全部完成：后端提供可替换的 `LLMProvider`、无网络
`FakeLLMProvider`、OpenAI-compatible 适配器、严格结构化输出、Prompt 版本注册表和
安全故障映射。报告页可异步生成只读取已验证 Claim/Artifact 的 AI 证据解读；对话式
Assistant 支持项目内多轮问答、受约束分析规划、白名单工具、可编辑提案和显式确认后的真实
分析/清洗/报告执行。所有数字与引用均经过确定性校验，模型调用、工具调用、Token、确认和失败均可
审计，并支持不触发副作用的运行轨迹回放校验。该能力默认关闭；完成 Provider 配置并设置 `LLM_ENABLED=true` 后，报告解读和 Assistant
同时按系统能力开放。受控灰度已完成，但更广泛的生产放量仍受环境、合规和发布签署约束。
实施与验收记录见[大模型能力扩展计划](docs/development/LLM_EXTENSION_PLAN.md)和
[LLM 生产验收](docs/quality/LLM_PRODUCTION_ACCEPTANCE.md)。

## 历史上线记录与开发进度

**2026-10-10 开发复核**：已恢复 `master@191250b` 上下文，修复结构化记忆的版本与
到期边界；本地后端 205 项、前端 37 项测试及类型、契约、构建和离线 Agent 门禁通过。
以下 2026-09-17 上线信息为历史记录，线上当前状态本轮未核验。详见
[项目状态](docs/development/PROJECT_STATUS.md)。

历史网站地址：[DataTrace 在线分析工作台](https://8.222.221.236.sslip.io/)。打开后可注册自己的
账号；注册成功会自动登录，项目与数据按账号隔离。密码须为 12-128 个字符且不能包含用户名。

截至 **2026-09-17**，阿里云新加坡轻量服务器上的小规模版本已正式上线，公网就绪检查正常，
自助注册和真实 AI Agent 已开启。最新完整验收包括：

- 新账号完成注册、自动登录、账号隔离、退出重登，并完成上传、质量扫描、模型训练、报告下载。
- 真实 DeepSeek Agent 完成证据解读、只读工具调用、分析规划、确认前阻断及确认后的真实建模执行；
  3 个轮次、6 次工具调用全部成功。
- 真实模型 Agent 五类固定数据集、50 个场景全部通过：任务、任务规则与硬规则均为 100%，
  P95 延迟 29.960 秒，未授权写操作为 0；完整基线与两例范围化复测链路保留在评测报告中。
- Agent 运行可按项目查看并只读回放，校验状态迁移、工具终态与资源引用，不会重复执行写操作。
- 最新候选版增加数据版本感知的结构化记忆、安全语义指标层、候选 Prompt/
  模型对比重放、受控工具执行检查点和脱敏 Bad Case 导出。
- 最新候选版后端 201 项、前端 37 项测试通过，后端覆盖率 83.32%，类型检查、
  OpenAPI 与生产构建通过。
- 服务器侧 500 请求、并发 8：0 失败，P95 211.184 ms，吞吐 54.740 req/s；该指标为轻量读取探针，
  不代表 8 个并发分析任务或大文件容量。
- Playwright 完成桌面与 390px 移动端注册、建项目、上传和 Agent 问答验收，无页面异常或 5xx。

当前为单机小规模试点（`CONDITIONAL GO`），使用 SQLite 和本机文件持久化，已配置每日
本机备份、健康巡检与服务自启动。异机备份、外部告警、自有域名和续费安排仍待补齐；跨境
访问延迟会受线路影响。LLM 使用 DeepSeek OpenAI-compatible API 与 `deepseek-flash`；模型不可用时，
核心分析、建模和报告仍可独立运行，证据回答会按策略降级。
详见[项目状态](docs/development/PROJECT_STATUS.md)、[线上验收记录](docs/quality/SMALL_TRAFFIC_ACCEPTANCE.md)和
[Agent 评测方法](docs/quality/AGENT_EVALUATION.md)。

## 目录维护规则

- 业务代码只放在 `frontend/` 或 `backend/`。
- 共享契约只放在 `docs/api/`，变更必须同步更新契约变更记录。
- 产品文档和设计资源统一放在 `docs/product/`、`docs/design/`。
- 可重复执行的工具放在 `scripts/`，不要在根目录堆放临时脚本。
- 构建产物、虚拟环境、依赖目录和缓存不得提交。

## ModelScope Clone

```bash
git clone https://www.modelscope.cn/studios/Ascano/ai-data-analyst-agent.git
```
