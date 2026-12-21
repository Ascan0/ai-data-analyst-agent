import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import type { DatasetSchema } from "../../api/contracts";
import { seedColumns } from "../../api/mockData";
import { chartFields, parseQuestion } from "./chartQuery";
import { ProfileExplorer } from "./ProfileExplorer";

const schema: DatasetSchema = {
  revision: 3, dataset_version_id: "v5", low_confidence_count: 0,
  columns: seedColumns.map(column => ({
    ...column,
    counts: { row_count: 8, unique_count: 3, null_count: column.name === "monthly_fee" || column.sensitive ? 2 : 0 },
  })),
};

function setup() {
  const refresh = vi.fn();
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <ProfileExplorer projectId="p" schema={schema} versionNumber={5} onRefresh={refresh} />
  </QueryClientProvider>);
  return refresh;
}

afterEach(() => vi.restoreAllMocks());

describe("bounded chart questions", () => {
  it.each([
    ["按 plan_type 统计 monthly_fee 平均值？", "average"],
    ["按PLAN_TYPE计算monthly_fee的总和", "sum"],
    ["按plan_type统计monthly_fee最大值", "maximum"],
    ["按plan_type统计monthly_fee最小值", "minimum"],
  ])("resolves %s", (text, aggregation) => {
    expect(parseQuestion(text, schema)).toEqual({
      dimension: "plan_type", measure: "monthly_fee", revision: 3, aggregation,
    });
  });

  it("rejects incomplete, ambiguous, restricted and unsupported requests", () => {
    const duplicate = { ...schema, columns: [...schema.columns, { ...seedColumns[1]!, name: "PLAN_Type" }] };
    expect(parseQuestion("按plan_type计数", duplicate)).toBeNull();
    for (const text of ["按plan_type统计income总和", "按plan_type计数并排序", "按customer_id计数", "统计", "income分布"]) {
      expect(parseQuestion(text, schema)).toBeNull();
    }
    const columns = schema.columns.map(c => ({ ...c, analysis_role: "excluded" as const }));
    expect(chartFields(columns)).toEqual({ groups: [], numbers: [] });
  });
});

describe("versioned exploration", () => {
  it("can find missing fields, draw a histogram and pin a comparison", async () => {
    setup();
    expect(screen.getAllByText("已隐藏")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText(/25.00%/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "查看monthly_fee直方图" }));
    fireEvent.click(await screen.findByText("固定对比"));
    fireEvent.change(screen.getByLabelText("用一句话作图"), { target: { value: "按plan_type统计monthly_fee总和" } });
    fireEvent.click(screen.getByText("按问题作图"));
    const current = await screen.findByRole("region", { name: "当前图表" });
    expect(within(current).getByText("356")).toBeVisible();
    expect(screen.getByRole("region", { name: "固定图表" })).toHaveTextContent("直方图");
    fireEvent.click(screen.getByText("取消固定"));
    expect(screen.queryByRole("region", { name: "固定图表" })).not.toBeInTheDocument();
  });

  it("does not guess unsupported questions and can refresh after a revision conflict", async () => {
    const call = vi.spyOn(apiClient, "previewDatasetChart").mockRejectedValue(new Error("字段已变化"));
    const refresh = setup();
    fireEvent.change(screen.getByLabelText("用一句话作图"), { target: { value: "income分布" } });
    fireEvent.click(screen.getByText("按问题作图"));
    expect(screen.getByRole("alert")).toHaveTextContent("无法唯一匹配");
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("生成图表"));
    fireEvent.click(await screen.findByText("刷新字段"));
    expect(call).toHaveBeenCalledWith("p", "v5", { revision: 3, dimension: "plan_type", aggregation: "count" });
    expect(refresh).toHaveBeenCalledOnce();
  });
});
