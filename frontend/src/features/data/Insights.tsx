import { lazy, Suspense, useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import type { DatasetSchema, ProfileReport, SeriesInput } from "../../api/contracts";
import { Button } from "../../components/ui/Button";
import { LoadingBlock } from "../../components/ui/LoadingBlock";
import { chartFields } from "./chartQuery";

const Plot = lazy(() => import("./Plot"));
const charts = { heatmap: "相关热力图", boxplot: "箱线图", scatter: "散点图", line: "折线图" };
export type ChartKind = keyof typeof charts;
const fmt = (value: number | null) =>
  value == null ? "—" : Number(value.toPrecision(5)).toLocaleString("zh-CN", { maximumSignificantDigits: 5 });

function download(report: ProfileReport) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  link.download = `profile-${report.source.version_id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Insights({ projectId, schema }: { projectId: string; schema: DatasetSchema }) {
  const source = { version_id: schema.dataset_version_id, revision: schema.revision };
  const query = useQuery({
    queryKey: ["projects", projectId, "profile", source],
    queryFn: () => apiClient.getProfileReport(projectId, source),
    retry: false,
    staleTime: 60000,
  });
  if (query.isError)
    return (
      <p role="alert">
        {query.error.message} <Button onClick={() => query.refetch()}>重试</Button>
      </p>
    );
  if (!query.data) return <LoadingBlock rows={6} />;
  const data = query.data;
  const numbers = chartFields(schema.columns).numbers.map((c) => c.name);
  return (
    <>
      <header>
        <h2>智能画像报告</h2>
        <Button size="sm" onClick={() => download(data)}>
          导出报告 JSON
        </Button>
      </header>
      <p>
        字段修订 {source.revision} · 全量计算 · 已略去 {data.omitted} 个敏感、排除、标识或文本字段
      </p>
      <div className="studio-stats">
        {[
          ["记录数", data.rows],
          ["参与画像的字段", data.columns.length],
          ["有缺失的字段", data.columns.filter((c) => c.missing).length],
          ["重复行", data.duplicates],
        ].map(([label, count]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{count?.toLocaleString()}</strong>
          </div>
        ))}
      </div>
      <section className="insight-notes">
        <h3>优先核对</h3>
        {data.advice.length ? (
          <ul>
            {data.advice.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        ) : (
          <p>未触发重点提示。请继续核对字段含义和统计口径。</p>
        )}
        <p>重复按参与画像的列计算。异常值仅供复核，相关性不代表因果关系。</p>
      </section>
      {numbers.length ? (
        <ChartLab projectId={projectId} data={data} numbers={numbers} />
      ) : (
        <p>没有可绘图的数值字段。</p>
      )}
      <h3>字段明细</h3>
      <p>异常候选落在四分位距 1.5 倍围栏以外。数值统计忽略缺失和非有限值。</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {["字段", "缺失", "去重", "非有限", "均值", "中位数", "偏度", "异常候选", "提示"].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.columns.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td>{c.missing}</td>
                <td>{c.distinct}</td>
                <td>{c.nonfinite}</td>
                <td>{fmt(c.mean)}</td>
                <td>{fmt(c.box?.[2] ?? null)}</td>
                <td>{fmt(c.skew)}</td>
                <td>{c.outliers ?? "—"}</td>
                <td>{c.flags.join(" · ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ChartLab({
  projectId,
  data,
  numbers,
}: {
  projectId: string;
  data: ProfileReport;
  numbers: string[];
}) {
  const [kind, setKind] = useState<ChartKind>(
    data.associations.some((p) => p.r != null) ? "heatmap" : "boxplot",
  );
  const [x, setX] = useState(numbers[0]!);
  const [y, setY] = useState(numbers[1] ?? "");
  const pair = kind === "line" || kind === "scatter";
  const input: SeriesInput = { source: data.source, kind: kind === "line" ? "line" : "scatter", x, y };
  const series = useQuery({
    queryKey: ["projects", projectId, "series", input],
    queryFn: () => apiClient.getChartSeries(projectId, input),
    enabled: pair && Boolean(x && y && x !== y),
    retry: false,
    staleTime: 60000,
    gcTime: 0,
  });
  const [target, setTarget] = useState(data.numeric[0] ?? "");
  const ranking = data.associations
    .filter((pair) => (pair.x === target || pair.y === target) && pair.r != null)
    .sort((a, b) => Math.abs(b.r!) - Math.abs(a.r!));
  const drill = useCallback((a: string, b: string) => {
    setX(a);
    setY(b);
    setKind("scatter");
  }, []);
  const [boxField, setBoxField] = useState("");
  const usable = data.columns.filter((c) => c.box);
  const nothing = pair
    ? !series.data?.points.length
    : kind === "heatmap"
      ? !data.associations.some((p) => p.r != null)
      : !usable.length;
  return (
    <section>
      <header>
        <h3>交互式图表</h3>
      </header>
      <div className="chart-switch">
        {(Object.keys(charts) as ChartKind[]).map((k) => (
          <button
            key={k}
            aria-pressed={kind === k}
            disabled={k !== "boxplot" && numbers.length < 2}
            onClick={() => setKind(k)}
          >
            {charts[k]}
          </button>
        ))}
      </div>
      {pair && (
        <div className="studio-row">
          {[x, y].map((axis, i) => (
            <label className="field" key={i}>
              <span>{i ? "纵轴" : "横轴"}</span>
              <select
                value={axis}
                onChange={(e) => {
                  const next = e.target.value;
                  if (i) {
                    if (next === x) setX(y);
                    setY(next);
                  } else {
                    if (next === y) setY(x);
                    setX(next);
                  }
                }}
              >
                {numbers.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {kind === "boxplot" && (
        <label className="field">
          <span>查看分布</span>
          <select value={boxField} onChange={(e) => setBoxField(e.target.value)}>
            <option value="">前 12 个有效数值字段</option>
            {usable.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === "heatmap" && (
        <p>前 16 个数值字段的 Pearson 相关系数。少于 3 对或零方差时留空，点击色块可查看散点。</p>
      )}
      {kind === "boxplot" && (
        <p>箱体表示上下四分位数，中线为中位数，两端为围栏内的最小值与最大值。请留意字段单位。</p>
      )}
      {pair && series.data && (
        <p>
          {kind === "line" ? "按横轴升序，同一横轴取纵轴均值" : "每个点来自一行"} · 有效{" "}
          {series.data.valid_rows} / {series.data.total_rows} 行
          {series.data.total_points > series.data.points.length &&
            ` · ${series.data.total_points} 点中${kind === "line" ? "等间隔选取" : "固定种子抽取"} 2,000 点`}
        </p>
      )}
      {pair && series.error ? (
        <p role="alert">
          {series.error.message} <Button onClick={() => series.refetch()}>重试</Button>
        </p>
      ) : pair && series.isLoading ? (
        <LoadingBlock rows={4} />
      ) : nothing ? (
        <p>没有足够的有效数据，请调整字段或图表类型。</p>
      ) : (
        <Suspense fallback={<LoadingBlock rows={5} />}>
          <Plot
            kind={kind}
            report={data}
            boxField={boxField}
            series={pair ? series.data : undefined}
            onPair={drill}
          />
        </Suspense>
      )}
      {kind === "heatmap" && data.numeric.length > 1 && (
        <>
          <label className="field">
            <span>选择关注字段，按相关强度查看关联</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {data.numeric.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <p>按相关系数绝对值降序排列。这里只看单个字段间的关系，不能据此判断模型特征重要性。</p>
          {ranking.map((pair) => {
            const other = pair.x === target ? pair.y : pair.x;
            return (
              <button key={other} className="rank-row" onClick={() => drill(other, target)}>
                <span>{other}</span>
                <b>{pair.r!.toFixed(3)}</b>
                <span>{pair.pairs} 对</span>
                <span>看散点 →</span>
              </button>
            );
          })}
          {!ranking.length && <p>没有可计算相关系数的字段对。</p>}
        </>
      )}
    </section>
  );
}
