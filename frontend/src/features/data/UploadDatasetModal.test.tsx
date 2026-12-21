import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import type { Job } from "../../api/contracts";
import { ToastProvider } from "../../components/ui/ToastProvider";
import { UploadDatasetModal } from "./UploadDatasetModal";

vi.mock("../../context/AppContext", () => ({ useAppContext: () => ({ project: { project_id: "p1" } }) }));

const job: Job = {
  job_id: "j1", kind: "dataset_ingestion", status: "queued", progress: 0, current_step: null,
  resource_type: null, resource_id: null, retry_after_ms: null, created_at: "", updated_at: "", error: null,
};
function setup() {
  const upload = vi.spyOn(apiClient, "uploadDataset").mockResolvedValue(job);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><ToastProvider>
    <UploadDatasetModal open onClose={() => {}} />
  </ToastProvider></QueryClientProvider>);
  return upload;
}
function drop(name: string) {
  const file = new File(["example"], name);
  fireEvent.drop(screen.getByText(/将文件拖到此处/), { dataTransfer: { files: [file] } });
  return file;
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
const submit = () => screen.getByRole("button", { name: "开始上传" });

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(apiClient, "getCapabilities").mockResolvedValue({ max_upload_bytes: 1024 } as Awaited<ReturnType<typeof apiClient.getCapabilities>>);
});
afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); });

it("keeps the workbook and name for an explicit sheet retry", async () => {
  vi.spyOn(apiClient, "getJob").mockResolvedValue({
    ...job, status: "failed",
    error: { code: "SHEET_REQUIRED", request_id: "r1", retryable: false, message: "请选择工作表", details: { sheets: ["订单", "客户"] } },
  });
  const upload = setup();
  const file = drop("input.XLSX");
  change("数据集名称", "一月");
  fireEvent.click(submit());
  fireEvent.click(await screen.findByText("调整后重试"));
  expect(submit()).toBeDisabled();
  change("工作表名称", "客户");
  change("表头行号（从 1 开始）", "3");
  fireEvent.click(submit());
  await waitFor(() => expect(upload).toHaveBeenLastCalledWith("p1", file, "一月", { sheet_name: "客户", header_row: 2 }));
});

it("validates CSV row numbers and prevents submitting again before first poll", async () => {
  vi.spyOn(apiClient, "getJob").mockImplementation(() => new Promise(() => {}));
  const upload = setup();
  const file = drop("data.csv");
  change("分隔符", "\t");
  change("CSV 编码", "gb18030");
  change("表头行号（从 1 开始）", "0");
  expect(submit()).toBeDisabled();
  change("表头行号（从 1 开始）", "2");
  fireEvent.click(submit());
  await screen.findByText(/已提交/);
  expect(upload).toHaveBeenCalledWith("p1", file, "data", { encoding: "gb18030", delimiter: "\t", header_row: 1 });
  expect(screen.queryByText("开始上传")).toBeNull();
  expect(sessionStorage.getItem("active-upload-job:p1")).toBe("j1");
});

it("clears format settings when replacing the file and ignores other projects' jobs", async () => {
  sessionStorage.setItem("active-upload-job:p2", "j2");
  vi.spyOn(apiClient, "getJob").mockRejectedValue(new Error("offline"));
  const upload = setup();
  drop("data.csv");
  change("分隔符", ";");
  const file = drop("sales.parquet");
  expect(screen.queryByText("分隔符")).toBeNull();
  fireEvent.click(submit());
  await screen.findByText("重新查询");
  expect(upload).toHaveBeenCalledWith("p1", file, "sales", {});
  fireEvent.click(screen.getByText("停止跟踪"));
  expect(sessionStorage.getItem("active-upload-job:p2")).toBe("j2");
  expect(submit()).toBeDisabled();
});
