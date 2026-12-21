import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiClient, idempotencyKey } from "../../api/client";
import type { Dataset, DatasetSchema, MergePlan } from "../../api/contracts";
import { Button } from "../../components/ui/Button";
import { useAppContext } from "../../context/AppContext";
import { queryKeys } from "../../lib/queryKeys";
import { shortId } from "../../lib/format";

type Props = { projectId: string; left: DatasetSchema; datasets: Dataset[]; onDone: () => void };

export function MergePanel({ projectId, left, datasets, onDone }: Props) {
  const [rightId, setRightId] = useState("");
  const [selected, setSelected] = useState("");
  const versions = useQuery({
    queryKey: queryKeys.versions(projectId, rightId),
    queryFn: () => apiClient.listDatasetVersions(projectId, rightId),
    enabled: Boolean(rightId),
  });
  const options = versions.data?.items.filter(
    (v) => v.status === "ready" && v.version_id !== left.dataset_version_id,
  );
  const versionId =
    options?.find((v) => v.version_id === selected)?.version_id ?? options?.[0]?.version_id ?? "";
  const right = useQuery({
    queryKey: queryKeys.schema(projectId, versionId),
    queryFn: () => apiClient.getDatasetSchema(projectId, versionId),
    enabled: Boolean(versionId),
  });
  return (
    <>
      <h2>合并数据</h2>
      <p>当前版本作为左表。预览后可生成独立的 Parquet 数据集，原表保持不变。</p>
      <div className="studio-row">
        <label className="field">
          <span>右表</span>
          <select
            value={rightId}
            onChange={(e) => {
              setRightId(e.target.value);
              setSelected("");
            }}
          >
            <option value="">选择数据集</option>
            {datasets.map((d) => (
              <option value={d.dataset_id} key={d.dataset_id}>
                {d.name} · {shortId(d.dataset_id)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>右表版本</span>
          <select value={versionId} disabled={!versionId} onChange={(e) => setSelected(e.target.value)}>
            {!versionId && <option value="">请选择其他已就绪版本</option>}
            {options?.map((v) => (
              <option key={v.version_id} value={v.version_id}>
                v{v.version_number} · {v.row_count} 行
              </option>
            ))}
          </select>
        </label>
      </div>
      {(versions.error || right.error) && (
        <p role="alert">{versions.error?.message ?? right.error?.message}</p>
      )}
      {right.data && right.data.dataset_version_id === versionId && (
        <MergeForm
          key={versionId + "/" + right.data.revision}
          {...{ projectId, left, onDone }}
          right={right.data}
        />
      )}
    </>
  );
}

function keys(schema: DatasetSchema) {
  return schema.columns.filter(
    (c) => !c.sensitive && c.analysis_role !== "excluded" && ["integer", "string"].includes(c.physical_type),
  );
}

function MergeForm({ projectId, left, right, onDone }: Omit<Props, "datasets"> & { right: DatasetSchema }) {
  const { setDataset, setVersion } = useAppContext();
  const cache = useQueryClient();
  const [mode, setMode] = useState<MergePlan["mode"]>("left");
  const [name, setName] = useState("合并结果");
  const a = keys(left),
    b = keys(right);
  const common = a.find((k) => b.some((c) => c.name === k.name && c.physical_type === k.physical_type));
  const [lk, setLk] = useState(common?.name ?? a[0]?.name ?? "");
  const [rk, setRk] = useState(common?.name ?? b[0]?.name ?? "");
  const append = mode === "append";
  const plan: MergePlan = {
    left: { version_id: left.dataset_version_id, revision: left.revision },
    right: { version_id: right.dataset_version_id, revision: right.revision },
    mode,
    ...(!append && { left_key: lk, right_key: rk }),
  };
  const preview = useMutation({
    mutationFn: async () => ({ info: await apiClient.previewMerge(projectId, plan), key: idempotencyKey() }),
  });
  const info = preview.data?.info;
  const save = useMutation({
    mutationFn: () =>
      apiClient.saveMerge(projectId, { name: name.trim(), plan, token: info!.token }, preview.data!.key),
  });
  const pending = preview.isPending || save.isPending;
  const reset = () => {
    preview.reset();
    save.reset();
  };
  return (
    <>
      <div className="studio-row">
        <label className="field">
          <span>合并方式</span>
          <select
            disabled={pending}
            value={mode}
            onChange={(e) => {
              reset();
              setMode(e.target.value as MergePlan["mode"]);
            }}
          >
            <option value="left">左连接 · 保留左表</option>
            <option value="inner">内连接 · 仅匹配行</option>
            <option value="append">纵向追加 · 同结构</option>
          </select>
        </label>
        {!append &&
          [a, b].map((cols, i) => (
            <label className="field" key={i}>
              <span>{i ? "右表键" : "左表键"}</span>
              <select
                disabled={pending}
                value={i ? rk : lk}
                onChange={(e) => {
                  reset();
                  (i ? setRk : setLk)(e.target.value);
                }}
              >
                {cols.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} · {c.physical_type}
                  </option>
                ))}
              </select>
            </label>
          ))}
      </div>
      <p>
        {append
          ? "列名与类型必须一致，含敏感或排除字段时无法追加。"
          : "右表非空键必须唯一。空键互不匹配，敏感及排除字段不参与连接。重名列会自动加后缀。"}
      </p>
      <Button
        disabled={pending || (!append && (!lk || !rk))}
        onClick={() => {
          save.reset();
          preview.mutate();
        }}
      >
        {preview.isPending ? "计算中…" : "预览影响"}
      </Button>
      {info && (
        <section>
          <h3>
            预计生成 {info.output_rows} 行 · {info.output_columns.length} 列
          </h3>
          <p>
            左表 {info.left_rows} 行 · 右表 {info.right_rows} 行 · 已略去 {info.omitted_columns} 列
          </p>
          {!append && (
            <p>
              左表匹配 {info.matched_left} 行，未匹配 {info.left_rows - (info.matched_left ?? 0)} 行。右表跳过{" "}
              {info.ignored_right_nulls} 个空键。
            </p>
          )}
          <p>{info.output_columns.join(" · ")}</p>
          <div className="studio-row">
            <label className="field">
              <span>新数据集名称</span>
              <input
                maxLength={120}
                disabled={pending}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (save.isError) reset();
                }}
              />
            </label>
            <Button
              variant="primary"
              disabled={pending || !name.trim() || !info.output_rows || save.isSuccess}
              onClick={() =>
                save.mutate(undefined, {
                  onSuccess: (result) => {
                    void cache.invalidateQueries({ queryKey: queryKeys.projects });
                    setDataset(result.dataset);
                    setVersion(result.version);
                    onDone();
                  },
                })
              }
            >
              {save.isPending ? "保存中…" : "确认并创建数据集"}
            </Button>
          </div>
        </section>
      )}
      {(preview.error || save.error) && <p role="alert">{preview.error?.message ?? save.error?.message}</p>}
    </>
  );
}
