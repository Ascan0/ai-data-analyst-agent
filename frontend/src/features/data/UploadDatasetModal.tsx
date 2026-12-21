import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, UploadCloud, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ParseOptions } from "../../api/contracts";
import { apiClient } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { useToast } from "../../components/ui/ToastProvider";
import { useAppContext } from "../../context/AppContext";
import { useJobPolling } from "../../hooks/useJobPolling";
import { fileSize } from "../../lib/format";
import { queryKeys } from "../../lib/queryKeys";

const acceptedExtensions = [".csv", ".xls", ".xlsx", ".parquet"];
function validateFile(file: File, maxBytes: number) {
  const extension = `.${file.name.split(".").pop()?.toLowerCase()}`;
  if (!acceptedExtensions.includes(extension)) return "仅支持 CSV、XLS、XLSX 和 Parquet";
  if (file.size > maxBytes) return `文件超过 ${fileSize(maxBytes)} 限制`;
  if (file.size === 0) return "文件为空，请重新选择";
  return null;
}

export function UploadDatasetModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [datasetName, setDatasetName] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [options, setOptions] = useState<ParseOptions>({});
  const [sheets, setSheets] = useState<string[]>([]);
  const [header, setHeader] = useState("1");
  const csv = file?.name.toLowerCase().endsWith(".csv");
  const excel = file && /\.xlsx?$/i.test(file.name);
  const validHeader = Number.isInteger(Number(header)) && Number(header) >= 1 && Number(header) <= 10000;
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { project, dataset } = useAppContext();
  const storageKey = `active-upload-job:${project?.project_id}`;
  const [jobId, setJobId] = useState<string | null>(() => sessionStorage.getItem(storageKey));
  const capabilitiesQuery = useQuery({
    queryKey: ["system", "capabilities"],
    queryFn: apiClient.getCapabilities,
    enabled: open,
  });
  const maxBytes = capabilitiesQuery.data?.max_upload_bytes ?? 104_857_600;

  const clearJob = () => {
    setJobId(null);
    sessionStorage.removeItem(storageKey);
  };

  const reset = () => {
    clearJob();
    setOptions({});
    setHeader("1");
    setSheets([]);
    mutation.reset();
    setFile(null);
    setDatasetName("");
    setValidationError(null);
  };

  const mutation = useMutation({
    mutationFn: () => apiClient.uploadDataset(project!.project_id, file!, datasetName.trim(), {
      ...options,
      ...(Number(header) > 1 ? { header_row: Number(header) - 1 } : {}),
    }),
    onSuccess: (job) => {
      setJobId(job.job_id);
      sessionStorage.setItem(storageKey, job.job_id);
    },
  });

  const polling = useJobPolling(jobId, () => {
    if (!project) return;
    queryClient.invalidateQueries({ queryKey: queryKeys.datasets(project.project_id) });
    if (dataset) {
      queryClient.invalidateQueries({ queryKey: queryKeys.versions(project.project_id, dataset.dataset_id) });
    }
    pushToast("数据上传与解析已完成");
  });

  useEffect(() => {
    if (!open && polling.job?.status === "succeeded") reset();
  }, [open, polling.job?.status]);

  const selectFile = (nextFile: File | null) => {
    if (mutation.isPending) return;
    reset();
    if (inputRef.current) inputRef.current.value = "";
    if (!nextFile) return;
    const error = validateFile(nextFile, maxBytes);
    setValidationError(error);
    if (error) return;
    setFile(nextFile);
    setDatasetName(nextFile.name.replace(/\.[^.]+$/, "").slice(0, 120));
  };

  const close = () => {
    if (mutation.isPending) return;
    if (jobId && !polling.isTerminal) {
      onClose();
      return;
    }
    reset();
    onClose();
  };

  const retryWithOptions = () => {
    const choices = polling.job?.error?.details.sheets;
    if (excel && Array.isArray(choices)) {
      setSheets(choices.filter((value): value is string => typeof value === "string"));
      setOptions({});
    }
    clearJob();
    mutation.reset();
  };

  return (
    <Modal
      footer={
        jobId ? (
          <>
            {polling.isError ? (
              <Button onClick={() => polling.refetch()}>重新查询</Button>
            ) : null}
            {file && polling.job?.status === "failed" ? (
              <Button onClick={retryWithOptions} variant="primary">调整后重试</Button>
            ) : null}
            {polling.job && !polling.isTerminal ? (
              <Button disabled={polling.isCancelling} onClick={() => polling.cancel()} variant="danger">
                {polling.isCancelling ? "正在取消…" : "取消任务"}
              </Button>
            ) : null}
            {polling.isError && !polling.job ? (
              <Button onClick={reset}>停止跟踪</Button>
            ) : null}
            <Button onClick={close}>
              {polling.isTerminal ? "关闭" : "后台运行"}
            </Button>
          </>
        ) : (
          <>
            <Button disabled={mutation.isPending} onClick={close}>取消</Button>
            <Button
              disabled={!file || !datasetName.trim() || mutation.isPending || !project ||
                !validHeader || file.size > maxBytes || (sheets.length > 0 && !options.sheet_name)}
              onClick={() => mutation.mutate()}
              variant="primary"
            >
              {mutation.isPending ? "正在提交…" : "开始上传"}
            </Button>
          </>
        )
      }
      onClose={close}
      open={open}
      title="上传数据"
    >
      {jobId && polling.isError ? (
        <p className="form-error" role="alert">查询失败，请重新查询。停止跟踪不会取消服务端任务。任务 ID：{jobId}</p>
      ) : null}
      {jobId && !polling.job ? (
        <p role="status">{polling.isError ? "任务状态未知" : "已提交，正在获取进度…"}</p>
      ) : polling.job ? (
        <div className="job-progress" role="status">
          <div className="job-progress__top">
            <span>
              <strong>{({
                succeeded: "上传与解析完成", cancelled: "任务已取消", failed: "解析失败",
                blocked: "任务已阻止", running: "正在创建数据版本", queued: "等待解析", cancelling: "正在取消",
              })[polling.job.status]}</strong>
              <small>{polling.job.current_step}</small>
            </span>
            <b>{polling.job.progress}%</b>
          </div>
          <div className="progress-track"><i style={{ width: `${polling.job.progress}%` }} /></div>
          <p>任务 ID：{polling.job.job_id}</p>
          {polling.job.status === "cancelled" ? <p className="form-error">任务已取消，不会生成可用版本。</p> : null}
          {polling.job.error ? <p className="form-error">{polling.job.error.message}</p> : null}
        </div>
      ) : (
        <div className="form-stack">
          <input
            accept={acceptedExtensions.join(",")}
            className="sr-only"
            onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
            ref={inputRef}
            type="file"
          />
          <button
            className="dropzone" disabled={mutation.isPending}
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              selectFile(event.dataTransfer.files[0] ?? null);
            }}
          >
            <UploadCloud aria-hidden="true" size={34} />
            <strong>将文件拖到此处，或点击选择文件</strong>
            <span>支持 CSV、XLS、XLSX、Parquet，最大 {fileSize(maxBytes)}</span>
          </button>
          <label className="field">
            <span>数据集名称</span>
            <input
              disabled={!file || mutation.isPending}
              maxLength={120}
              onChange={(event) => setDatasetName(event.target.value)}
              placeholder="选择文件后自动填写"
              value={datasetName}
            />
          </label>
          {file ? (
            <div className="selected-file">
              <FileSpreadsheet aria-hidden="true" size={22} />
              <span><strong>{file.name}</strong><small>{fileSize(file.size)}</small></span>
              <button disabled={mutation.isPending} aria-label="移除文件" className="icon-button" onClick={() => selectFile(null)}>
                <X size={16} />
              </button>
            </div>
          ) : null}
          {file && (excel || csv) ? (
            <div className="form-stack">
              {apiClient.mode === "mock" ? <small>演示模式仅模拟进度，不解析实际文件。</small> : null}
              {excel ? (
                <label className="field">
                  <span>工作表名称</span>
                  {sheets.length ? (
                    <select disabled={mutation.isPending} value={options.sheet_name ?? ""}
                      onChange={e => setOptions({ sheet_name: e.target.value })}>
                      <option value="">请选择要导入的工作表</option>
                      {sheets.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                  ) : (
                    <input disabled={mutation.isPending} placeholder="单表可留空，多表请填写准确名称"
                      value={options.sheet_name ?? ""}
                      onChange={e => setOptions(e.target.value ? { sheet_name: e.target.value } : {})} />
                  )}
                </label>
              ) : (
                <>
                  <label className="field">
                    <span>CSV 编码</span>
                    <select disabled={mutation.isPending} value={options.encoding ?? ""}
                      onChange={e => setOptions({ ...options, encoding: e.target.value || undefined })}>
                      <option value="">自动识别</option>
                      <option value="utf-8-sig">UTF-8（含 BOM）</option>
                      <option value="gb18030">GB18030 / GBK</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>分隔符</span>
                    <select disabled={mutation.isPending} value={options.delimiter ?? ""}
                      onChange={e => setOptions({ ...options, delimiter: e.target.value || undefined })}>
                      <option value="">自动识别</option>
                      <option value=",">逗号</option><option value=";">分号</option>
                      <option value={"\t"}>制表符</option><option value="|">竖线</option>
                    </select>
                  </label>
                </>
              )}
              <label className="field">
                <span>表头行号（从 1 开始）</span>
                <input type="number" min={1} max={10000} disabled={mutation.isPending}
                  value={header} onChange={e => setHeader(e.target.value)} />
              </label>
              {!validHeader ? <p role="alert">表头行号须为 1 到 10000 的整数</p> : null}
            </div>
          ) : null}
          {file && file.size > maxBytes ? <p role="alert">文件超过 {fileSize(maxBytes)} 限制</p> : null}
          {validationError || mutation.error ? (
            <p className="form-error">{validationError ?? mutation.error?.message}</p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
