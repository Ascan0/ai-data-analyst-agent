import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import { seedColumns, seedVersions, seedDataset } from "../../api/mockData";
import { AppProvider } from "../../context/AppContext";
import { MergePanel } from "./MergePanel";
import { Insights } from "./Insights";
import type { DatasetSchema } from "../../api/contracts";

vi.mock("./Plot", () => ({ default: ({ kind }: { kind: string }) => <div>{kind}</div> }));
const schema: DatasetSchema = {
  dataset_version_id: "v01",
  revision: 3,
  low_confidence_count: 0,
  columns: [...seedColumns, { ...seedColumns[2]!, name: "sales" }, { ...seedColumns[2]!, name: "profit" }],
};
const projectId = "test";
function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AppProvider>{children}</AppProvider>
    </QueryClientProvider>
  );
}
afterEach(() => vi.restoreAllMocks());

it("requires a fresh preview after changing the join plan and opens the result", async () => {
  const onDone = vi.fn();
  const version = seedVersions[0]!;
  vi.spyOn(apiClient, "listDatasetVersions").mockResolvedValue({
    items: [version],
    total: 1,
    page: 1,
    page_size: 20,
    has_more: false,
  });
  vi.spyOn(apiClient, "getDatasetSchema").mockResolvedValue({
    ...schema,
    dataset_version_id: version.version_id,
  });
  const preview = vi
    .spyOn(apiClient, "previewMerge")
    .mockResolvedValue({
      left_rows: 2,
      right_rows: 1,
      output_rows: 2,
      matched_left: 1,
      output_columns: ["one", "two"],
      omitted_columns: 2,
      token: "preview",
      ignored_right_nulls: 0,
    });
  const save = vi.spyOn(apiClient, "saveMerge").mockResolvedValue({ version, dataset: seedDataset });
  render(<MergePanel left={schema} projectId={projectId} datasets={[seedDataset]} onDone={onDone} />, {
    wrapper,
  });
  fireEvent.change(screen.getByRole("combobox", { name: "右表" }), {
    target: { value: seedDataset.dataset_id },
  });
  fireEvent.click(await screen.findByText("预览影响"));
  expect(await screen.findByText("确认并创建数据集")).toBeEnabled();
  expect(preview.mock.calls[0]?.[1].left_key).toBe("plan_type");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox", { name: "合并方式" }), { target: { value: "append" } });
  expect(screen.queryByText("确认并创建数据集")).toBeNull();
  fireEvent.click(screen.getByText("预览影响"));
  fireEvent.click(await screen.findByText("确认并创建数据集"));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[1].plan).toEqual({
    left: { version_id: "v01", revision: 3 },
    right: { version_id: version.version_id, revision: 3 },
    mode: "append",
  });
});

it("ranks associations by absolute value and uses the selected pair for scatter and line", async () => {
  const source = { version_id: "v01", revision: 3 };
  vi.spyOn(apiClient, "getProfileReport").mockResolvedValue({
    source,
    rows: 4,
    omitted: 1,
    duplicates: 0,
    columns: [],
    numeric: ["sales", "profit", "monthly_fee"],
    associations: [
      { x: "sales", y: "profit", pairs: 4, r: 0.45 },
      { x: "sales", y: "monthly_fee", pairs: 3, r: -0.91 },
    ],
    advice: ["检查缺失"],
  });
  const call = vi.spyOn(apiClient, "getChartSeries").mockImplementation(async (_, query) => ({
    query,
    total_rows: 4,
    valid_rows: 3,
    total_points: 3,
    points: [
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  }));
  render(<Insights projectId={projectId} schema={schema} />, { wrapper });
  expect(await screen.findByText("检查缺失")).toBeVisible();
  const links = screen.getAllByRole("button", { name: /看散点/ });
  expect(links[0]).toHaveTextContent("monthly_fee");
  fireEvent.click(links[0]!);
  expect(await screen.findByText("scatter")).toBeVisible();
  expect(call).toHaveBeenCalledWith(projectId, { source, x: "monthly_fee", y: "sales", kind: "scatter" });
  fireEvent.click(screen.getByText("折线图"));
  expect(await screen.findByText("line")).toBeVisible();
  expect(call).toHaveBeenLastCalledWith(projectId, { source, x: "monthly_fee", y: "sales", kind: "line" });
});
