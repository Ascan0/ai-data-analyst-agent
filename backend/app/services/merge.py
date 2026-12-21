"""Two-source joins with a checked preview and a new independent output dataset."""

from __future__ import annotations

import shutil

import pandas as pd
from sqlalchemy.orm import Session

from app.api.exploration import MergePlan, MergePreview, MergeResult, MergeSave
from app.core.ids import new_id
from app.domain.errors import state_conflict, validation_error
from app.ingest.parser import DatasetParser
from app.ingest.profiler import profile_frame
from app.persistence.repositories.datasets import DatasetVersionDraft
from app.persistence.unit_of_work import UnitOfWork
from app.services.datasets import DatasetService, dataset_to_schema, version_to_schema
from app.services.exploration import read_source
from app.services.idempotency import IdempotencyService, canonical_request_hash
from app.storage.files import get_file_storage


def combine(
    session: Session, project: str, user: str, plan: MergePlan
) -> tuple[MergePreview, pd.DataFrame]:
    if plan.left.version_id == plan.right.version_id:
        raise validation_error("请选择两个不同的数据版本")
    a = read_source(session, project, user, plan.left, merge=True)
    b = read_source(session, project, user, plan.right, merge=True)
    left, right = a.frame, b.frame
    matched = None
    ignored = 0
    if plan.mode == "append":
        if plan.left_key is not None or plan.right_key is not None:
            raise validation_error("纵向追加不使用关联键")
        if a.omitted or b.omitted:
            raise validation_error("追加前请先移除两表中的敏感或排除字段")
        if set(a.columns) != set(b.columns) or any(
            a.columns[k].physical_type != b.columns[k].physical_type
            or left[k].dtype != right[k].dtype
            for k in a.columns
        ):
            raise validation_error("追加要求字段名和物理类型完全一致")
        if len(left) + len(right) > 100000 or (len(left) + len(right)) * len(a.columns) > 2000000:
            raise validation_error("追加结果超过 10 万行或 200 万单元格")
        result = pd.concat([left, right], ignore_index=True)
    else:
        lk, rk = plan.left_key, plan.right_key
        if not lk or not rk or lk not in a.columns or rk not in b.columns:
            raise validation_error("关联键不存在或不可用")
        if (
            a.columns[lk].physical_type not in {"integer", "string"}
            or a.columns[lk].physical_type != b.columns[rk].physical_type
            or left[lk].dtype != right[rk].dtype
        ):
            raise validation_error("关联键须为相同类型的整数或字符串")
        # Never match null keys, even though pandas.merge normally does.
        lookup = right[right[rk].notna()]
        ignored = len(right) - len(lookup)
        if lookup[rk].duplicated().any():
            raise validation_error("右表非空键有重复，请先去重或交换左右表，避免行数膨胀")
        matched = int(left[lk].isin(lookup[rk]).sum())
        renames = {rk: lk}
        used = set(left.columns)
        for name in right.columns:
            if name == rk:
                continue
            dest = name
            n = 0
            while dest in used:
                n += 1
                dest = f"{name}_right" if n == 1 else f"{name}_right{n}"
            if len(dest) > 255:
                raise validation_error("重命名后字段名过长")
            used.add(dest)
            renames[name] = dest
        if len(used) > 200 or len(left) * len(used) > 2000000:
            raise validation_error("关联结果上限为 200 列、200 万个单元格")
        result = left.merge(
            lookup.rename(columns=renames), how=plan.mode, on=lk, validate="many_to_one"
        )
    if result.memory_usage(deep=True).sum() > 128 * 1024**2:
        raise validation_error("合并结果超过 128 MiB")
    token = canonical_request_hash(
        {
            "plan": plan.model_dump(),
            "project": project,
            "checksums": [a.version.data_checksum, b.version.data_checksum],
            "columns": list(result),
        }
    )
    preview = MergePreview(
        left_rows=len(left),
        right_rows=len(right),
        matched_left=matched,
        ignored_right_nulls=ignored,
        output_rows=len(result),
        output_columns=list(result),
        omitted_columns=a.omitted + b.omitted,
        token=token,
    )
    return preview, result


def save_merge(
    session: Session, project: str, user: str, payload: MergeSave, key: str, request_id: str
) -> MergeResult:
    DatasetService(session).require_project_role(project, user, editable=True)
    name = payload.name.strip()
    if not name:
        raise validation_error("请填写结果数据集名称")
    path = f"/api/v1/projects/{project}/merge/save"
    digest = canonical_request_hash(payload.model_dump())
    work = UnitOfWork(session)
    idem = IdempotencyService(work.idempotency)
    replay = idem.replay_or_none(
        subject_id=user, method="POST", path=path, key=key, request_hash=digest
    )
    if replay is not None:
        return MergeResult.model_validate(replay)
    plan = payload.plan
    preview, frame = combine(session, project, user, plan)
    if preview.token != payload.token:
        raise state_conflict("来源或参数已改变，请重新预览")
    if not len(frame):
        raise validation_error("合并结果为空，无法保存")
    storage = get_file_storage()
    tmp = new_id("merge_")
    parquet = storage.temp_parquet_path(tmp)
    source = parquet.with_name("source.parquet")
    staged = source.relative_to(storage.data_root).as_posix()
    committed = None
    try:
        rows, cols = DatasetParser().write_verified_parquet(frame, parquet)
        checksum = storage.checksum_path(parquet)
        shutil.copyfile(parquet, source)
        with work:
            dataset = work.datasets.create_dataset(
                project_id=project, name=name, source_type="parquet", subject_id=user
            )
            summary = f"{plan.mode} · {plan.left.version_id} + {plan.right.version_id}"
            if plan.left_key:
                summary += f" · {plan.left_key} = {plan.right_key}"
            version = work.datasets.create_version(
                project_id=project,
                dataset_id=dataset.dataset_id,
                subject_id=user,
                draft=DatasetVersionDraft(
                    source_file_name=name + ".parquet",
                    source_type="parquet",
                    source_storage_key=staged,
                    file_hash=checksum,
                    file_size_bytes=parquet.stat().st_size,
                    operation_summary=summary,
                ),
            )
            committed = storage.commit_ingestion(
                project_id=project,
                dataset_id=dataset.dataset_id,
                version_id=version.version_id,
                source_path=source,
                parquet_path=parquet,
                source_type="parquet",
            )
            version.source_storage_key, data_key = committed
            work.schemas.replace_profiles(
                project_id=project,
                dataset_version_id=version.version_id,
                profiles=profile_frame(frame),
            )
            work.datasets.mark_version_ready(
                version,
                data_storage_key=data_key,
                data_checksum=checksum,
                row_count=rows,
                column_count=cols,
            )
            work.datasets.activate_version(
                project_id=project, dataset_id=dataset.dataset_id, version_id=version.version_id
            )
            work.audit.append(
                action="dataset.merged",
                result="success",
                project_id=project,
                subject_id=user,
                request_id=request_id,
                object_type="dataset_version",
                object_id=version.version_id,
                summary={"plan": plan.model_dump(), "rows": rows},
            )
            result = MergeResult(
                dataset=dataset_to_schema(dataset, 1), version=version_to_schema(version)
            )
            idem.record(
                subject_id=user,
                method="POST",
                path=path,
                key=key,
                request_hash=digest,
                resource_type="dataset_version",
                resource_id=version.version_id,
                response_status=200,
                response_json=result.model_dump(mode="json"),
            )
        return result
    except Exception:
        if committed:
            storage.rollback_ingestion(
                staged_key=staged, source_key=committed[0], data_key=committed[1]
            )
        raise
    finally:
        storage.remove_staged(tmp)
