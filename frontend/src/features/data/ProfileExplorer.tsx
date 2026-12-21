import { useMutation } from "@tanstack/react-query";
import { BarChart3, Download, Pin, X } from "lucide-react";
import { useRef, useState } from "react";
import { apiClient } from "../../api/client";
import type { ChartQuery, ChartResult, DatasetSchema } from "../../api/contracts";
import { Button } from "../../components/ui/Button";
import { formatNumber } from "../../lib/format";
import { chartFields, operations, parseQuestion } from "./chartQuery";
import "./profile.css";

type Props = {
  projectId: string;
  schema: DatasetSchema;
  versionNumber: number;
  onRefresh: () => void;
};

const demo = (import.meta.env.VITE_API_MODE ?? "mock") === "mock";
const formatValue = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 8 });

function downloadChart(result: ChartResult) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ demo, ...result }, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `datatrace-${result.dataset_version_id}-${result.query.aggregation}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ChartCard({ result, pinned, toggle }: { result: ChartResult; pinned: boolean; toggle: () => void }) {
  const { query, points, total_rows, valid_rows, total_groups } = result;
  const values = points.map(p => p.value);
  // Scale first to keep offsets finite even if the span exceeds Number.MAX_VALUE.
  const scale = Math.max(...values.map(Math.abs)) || 1;
  const low = Math.min(0, ...values) / scale;
  const span = Math.max(0, ...values) / scale - low || 1;
  const zero = -low / span * 100;
  return (
    <section className="profile-chart" aria-label={pinned ? "固定图表" : "当前图表"}>
      <header>
        <h3>{pinned ? "已固定 · " : ""}{query.dimension} · {query.measure} {operations[query.aggregation]}</h3>
        <div>
          <Button size="sm" icon={pinned ? <X size={14} /> : <Pin size={14} />} onClick={toggle}>
            {pinned ? "取消固定" : "固定对比"}
          </Button>
          <Button size="sm" icon={<Download size={14} />} onClick={() => downloadChart(result)}>导出 JSON</Button>
        </div>
      </header>
      <p>{formatNumber(valid_rows)} / {formatNumber(total_rows)} 行有效 · 跳过 {formatNumber(total_rows - valid_rows)} 行缺失或非有限值
        {total_groups > points.length ? ` · 仅列出 ${total_groups} 组中数值最高的 ${points.length} 组` : null}</p>
      {points.length ? points.map(point => {
        const percent = point.value / scale / span * 100;
        return <div className="profile-bar" key={point.label}>
          <span title={point.label}>{point.label}</span>
          <div aria-hidden="true">
            <i style={{ left: `${zero}%` }} />
            <b className={percent < 0 ? "negative" : ""} style={{
              left: `${zero + Math.min(percent, 0)}%`, width: `${Math.abs(percent)}%`,
            }} />
          </div>
          <strong title={String(point.value)}>{formatValue.format(point.value)}</strong>
          {query.measure && <small>{formatNumber(point.rows)} 行</small>}
        </div>;
      }) : <p>没有有效数据，请检查所选字段。</p>}
    </section>
  );
}

export function ProfileExplorer({ projectId, schema, versionNumber, onRefresh }: Props) {
  const { columns, revision, dataset_version_id: versionId } = schema;
  const { groups, numbers } = chartFields(columns);
  const resultAnchor = useRef<HTMLDivElement>(null);
  const numericNames = new Set(numbers.map(c => c.name));
  const groupNames = new Set(groups.map(c => c.name));
  const [group, setGroup] = useState(groups[0]?.name ?? "");
  const [metric, setMetric] = useState(numbers[0]?.name ?? "");
  const [op, setOp] = useState<ChartQuery["aggregation"]>(group ? "count" : "histogram");
  const [question, setQuestion] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [missingOnly, setMissingOnly] = useState(false);
  const [fixed, setFixed] = useState<ChartResult | null>(null);
  const [current, setCurrent] = useState<ChartResult | null>(null);
  const chart = useMutation({
    mutationFn: (query: ChartQuery) => apiClient.previewDatasetChart(projectId, versionId, query),
    onSuccess: result => {
      if (result.dataset_version_id === versionId && result.query.revision === revision) setCurrent(result);
    },
    retry: false,
  });
  function draw(query: ChartQuery) {
    setInvalid(false);
    setOp(query.aggregation);
    if (query.aggregation === "histogram") setMetric(query.dimension);
    else setGroup(query.dimension);
    if (query.measure) setMetric(query.measure);
    setCurrent(null);
    chart.mutate(query);
  }
  const missing = columns.filter(c => !c.sensitive && c.analysis_role !== "excluded" && c.counts && c.counts.null_count > 0);
  const visible = missingOnly ? missing : columns;
  const example = groups.length && numbers.length ? `按${groups[0]!.name}统计${numbers[0]!.name}平均值`
    : groups.length ? `按${groups[0]!.name}计数` : `${numbers[0]?.name}分布`;
  const histogram = op === "histogram";
  const examples = [
    ...(groups[0] ? [`按${groups[0].name}计数`] : []),
    ...(numbers[0] ? [`${numbers[0].name}分布`] : []),
    ...(numbers[0] && groups[0] ? [example] : []),
  ];
  return (
    <div className="profile-explorer">
      <header>
        <h2>快速探索</h2>
        <p>v{versionNumber} · 字段修订 {revision} · {demo ? "演示模式，仅统计 12 行样例" : "按完整版本统计"} · 无需调用模型</p>
      </header>
      {groups.length || numbers.length ? <>
        <form className="profile-question" onSubmit={event => {
          event.preventDefault();
          if (chart.isPending) return;
          const query = parseQuestion(question, schema);
          if (query) draw(query);
          else setInvalid(true);
        }}>
          <label className="field">
            <span>用一句话作图</span>
            <input placeholder={example} value={question} maxLength={600}
              onChange={e => { setQuestion(e.target.value); setInvalid(false); }} />
          </label>
          <Button type="submit" disabled={chart.isPending || !question.trim()}>按问题作图</Button>
        </form>
        <div className="profile-examples">
          {examples.map(item => <button key={item} onClick={() => {
            setQuestion(item);
            setInvalid(false);
          }}>{item}</button>)}
        </div>
        {invalid && <p role="alert" className="form-error">无法唯一匹配问题。请使用示例句式和完整字段名，或在下方选择字段。</p>}
        <form className="profile-selects" onSubmit={event => {
          event.preventDefault();
          if (chart.isPending) return;
          setQuestion("");
          draw({ revision, dimension: histogram ? metric : group, aggregation: op,
            ...(histogram || op === "count" ? {} : { measure: metric }) });
        }}>
          <label className="field"><span>统计方式</span>
            <select value={op} onChange={e => setOp(e.target.value as ChartQuery["aggregation"])}>
              {Object.entries(operations).map(([key, label]) => <option key={key} value={key}
                disabled={(key !== "histogram" && !groups.length) || (key !== "count" && !numbers.length)}>{label}</option>)}
            </select>
          </label>
          {!histogram && <label className="field"><span>分组字段</span>
            <select value={group} onChange={e => setGroup(e.target.value)}>{groups.map(c => <option key={c.name}>{c.name}</option>)}</select>
          </label>}
          {op !== "count" && <label className="field"><span>数值字段</span>
            <select value={metric} onChange={e => setMetric(e.target.value)}>{numbers.map(c => <option key={c.name}>{c.name}</option>)}</select>
          </label>}
          <Button disabled={chart.isPending} variant="primary" icon={<BarChart3 size={16} />} type="submit">生成图表</Button>
        </form>
        <div ref={resultAnchor} className="profile-anchor" />
        {chart.isPending && <p role="status">正在计算…</p>}
        {chart.error && <div role="alert" className="form-error">{chart.error.message} <Button onClick={onRefresh} size="sm">刷新字段</Button></div>}
        {(fixed || current) && <div className="profile-results">
          {fixed && <ChartCard result={fixed} pinned toggle={() => setFixed(null)} />}
          {current && <ChartCard result={current} pinned={false} toggle={() => {
            setFixed(current); setCurrent(null);
          }} />}
        </div>}
        {fixed && <p>再生成一张图即可对照。两图刻度独立，重新固定会替换原图。离开此页后清空。</p>}
      </> : <p>暂无可用的分类或数值字段，请先在「字段 Schema」核对类型和角色。</p>}
      <header>
        <h2>字段画像</h2>
        <label><input type="checkbox" checked={missingOnly} onChange={event => setMissingOnly(event.target.checked)} />
          仅看有缺失的字段（{missing.length}）</label>
      </header>
      <p>去重数不含空值。敏感或排除的字段隐藏统计，历史字段缺少统计时显示「暂无」。</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>字段</th><th>语义类型</th><th>非空行</th><th>去重数</th><th>缺失数 / 比例</th><th>快速查看</th></tr></thead>
          <tbody>{visible.map(({ name, semantic_type, sensitive, analysis_role, counts }) => {
            const hidden = sensitive || analysis_role === "excluded";
            const quick = numericNames.has(name) ? "histogram" : groupNames.has(name) ? "count" : null;
            const ratio = counts?.row_count ? counts.null_count / counts.row_count : 0;
            return <tr key={name}>
              <td>{name}</td><td>{semantic_type}</td>
              {!counts || hidden ? <td colSpan={3}>{hidden ? "已隐藏" : "暂无"}</td> : <>
                <td>{formatNumber(counts.row_count - counts.null_count)}</td>
                <td>{formatNumber(counts.unique_count)}</td>
                <td>{formatNumber(counts.null_count)} · {(ratio * 100).toFixed(2)}%
                  <progress aria-label={`${name} 缺失比例`} max={1} value={ratio} /></td>
              </>}
              <td>{quick && <Button size="sm" variant="ghost" disabled={chart.isPending}
                aria-label={`查看${name}${operations[quick]}`}
                onClick={() => {
                  setQuestion("");
                  draw({ revision, dimension: name, aggregation: quick });
                  resultAnchor.current?.scrollIntoView?.({ block: "start" });
                }}>{operations[quick]}</Button>}</td>
            </tr>;
          })}</tbody>
        </table>
        {!visible.length && <p>没有匹配的字段。</p>}
      </div>
    </div>
  );
}
