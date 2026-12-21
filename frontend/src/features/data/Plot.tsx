import { useEffect, useRef } from "react";
import { init, use, type EChartsCoreOption } from "echarts/core";
import { ScatterChart, LineChart, HeatmapChart, BoxplotChart } from "echarts/charts";
import { DataZoomComponent, GridComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { ProfileReport, SeriesResult } from "../../api/contracts";
import type { ChartKind } from "./Insights";
import { Button } from "../../components/ui/Button";

use([
  CanvasRenderer,
  ScatterChart,
  LineChart,
  HeatmapChart,
  BoxplotChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  VisualMapComponent,
]);

type Props = {
  kind: ChartKind;
  report: ProfileReport;
  boxField: string;
  series?: SeriesResult;
  onPair: (x: string, y: string) => void;
};

function option({ kind, report, boxField, series }: Props): EChartsCoreOption {
  const common = {
    animation: false,
    tooltip: { renderMode: "richText", confine: true },
    color: ["#125df5"],
    grid: { left: 15, right: 26, top: 28, bottom: 75, containLabel: true },
  };
  const label = { width: 90, overflow: "truncate", rotate: 25 };
  if (kind === "heatmap") {
    const names = report.numeric;
    const cells = report.associations.flatMap(({ x, y, r, pairs }) => {
      if (r == null) return [];
      const a = names.indexOf(x),
        b = names.indexOf(y);
      return [
        [a, b, r, pairs],
        [b, a, r, pairs],
      ];
    });
    return {
      ...common,
      tooltip: {
        ...common.tooltip,
        formatter: ({ value: [a, b, r, n] }: { value: [number, number, number, number] }) =>
          `${names[a]} × ${names[b]}\nr = ${r.toFixed(4)} · ${n} 对`,
      },
      xAxis: { type: "category", data: names, axisLabel: label },
      yAxis: { type: "category", data: names, axisLabel: { width: 86, overflow: "truncate" }, inverse: true },
      visualMap: {
        min: -1,
        max: 1,
        dimension: 2,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        calculable: true,
        inRange: { color: ["#d97706", "#fff1dc", "#f1f5fb", "#84b0ff", "#1455cf"] },
      },
      series: [
        {
          type: "heatmap",
          data: cells,
          label: {
            show: names.length <= 5,
            formatter: ({ value }: { value: number[] }) => value[2]!.toFixed(2),
          },
          itemStyle: { borderColor: "white", borderWidth: 2 },
        },
      ],
    };
  }
  const dataZoom = [
    { type: "inside", xAxisIndex: 0 },
    { type: "slider", bottom: 6, height: 20, xAxisIndex: 0 },
  ];
  if (kind === "boxplot") {
    const columns = report.columns.filter((c) => c.box && (!boxField || c.name === boxField)).slice(0, 12);
    return {
      ...common,
      dataZoom,
      xAxis: { type: "category", data: columns.map((c) => c.name), axisLabel: label },
      yAxis: { type: "value", scale: true },
      series: [
        {
          type: "boxplot",
          data: columns.map((c) => c.box),
          itemStyle: { color: "#c6dcff", borderColor: "#125df5" },
        },
      ],
    };
  }
  return {
    ...common,
    dataZoom,
    xAxis: {
      type: "value",
      scale: true,
      name: series?.query.x,
      nameLocation: "middle",
      nameGap: 28,
      nameTruncate: { maxWidth: 160 },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: series?.query.y,
      nameTruncate: { maxWidth: 95 },
      nameLocation: "end",
      nameTextStyle: { align: "left" },
    },
    series: [
      { type: kind, data: series?.points, showSymbol: (series?.points.length ?? 0) < 100, symbolSize: 7 },
    ],
  };
}

export default function Plot(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof init> | null>(null);
  const { kind, report, boxField, series, onPair } = props;
  useEffect(() => {
    const chart = init(el.current!);
    instance.current = chart;
    chart.setOption(option({ kind, report, boxField, series, onPair }));
    if (kind === "heatmap")
      chart.on("click", (params) => {
        if (Array.isArray(params.value)) {
          const [i, j] = params.value;
          const a = report.numeric[Number(i)],
            b = report.numeric[Number(j)];
          if (a && b && a !== b) onPair(a, b);
        }
      });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el.current!);
    return () => {
      observer.disconnect();
      chart.dispose();
      instance.current = null;
    };
  }, [kind, report, boxField, series, onPair]);
  return (
    <>
      <div
        role="img"
        aria-label="交互统计图"
        ref={el}
        style={{ height: kind === "heatmap" ? Math.max(310, report.numeric.length * 32 + 120) : 330 }}
      />
      <div className="studio-row">
        <Button size="sm" onClick={() => instance.current?.setOption(option(props), { notMerge: true })}>
          重置视图
        </Button>
        <Button
          size="sm"
          onClick={() => {
            const chart = instance.current;
            if (!chart) return;
            const a = document.createElement("a");
            a.href = chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: "#fff" });
            a.download = `datatrace-${kind}-${report.source.version_id}.png`;
            a.click();
          }}
        >
          下载 PNG
        </Button>
      </div>
    </>
  );
}
