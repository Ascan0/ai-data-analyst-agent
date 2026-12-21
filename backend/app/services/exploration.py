"""Bounded reads shared by profiling, charts and table preparation."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from sqlalchemy.orm import Session

from app.api.exploration import (
    Association,
    ColumnInsight,
    ProfileReport,
    SeriesInput,
    SeriesResult,
    VersionInput,
)
from app.api.schemas import ColumnSchema
from app.domain.errors import state_conflict, validation_error, version_conflict
from app.persistence.orm.models import DatasetVersionRow
from app.services.charts import _allowed
from app.services.schemas import SchemaService
from app.storage.files import get_file_storage


@dataclass
class Source:
    version: DatasetVersionRow
    columns: dict[str, ColumnSchema]
    omitted: int
    frame: pd.DataFrame


def read_source(
    session: Session,
    project: str,
    user: str,
    source: VersionInput,
    *,
    merge: bool = False,
    axes: tuple[str, str] | None = None,
) -> Source:
    schema = SchemaService(session).get(project, source.version_id, subject_id=user)
    if schema.revision != source.revision:
        raise version_conflict(schema.revision)
    version = session.get(DatasetVersionRow, source.version_id)
    if version is None or not version.data_storage_key or not version.data_checksum:
        raise state_conflict("数据尚未就绪")
    columns = {
        c.name: c
        for c in schema.columns
        if not c.sensitive
        and c.analysis_role != "excluded"
        and (
            merge
            or c.analysis_role not in {"entity_key", "identifier", "text"}
            and c.semantic_type not in {"identifier", "text"}
        )
    }
    if axes:
        if axes[0] == axes[1] or any(
            k not in columns or not _allowed(columns[k], numeric=True) for k in axes
        ):
            raise validation_error("请选择两个不同的可用数值字段")
        columns = {k: columns[k] for k in axes}
    if not columns:
        raise validation_error("没有可用字段，请先核对字段类型、角色及敏感标记")
    path = get_file_storage().resolve_key(version.data_storage_key)
    with pq.ParquetFile(path) as file:
        meta = file.metadata
        if (
            meta.num_rows > 100_000
            or meta.num_rows * len(columns) > 2_000_000
            or len(columns) > 200
        ):
            raise validation_error("单表上限为 10 万行、200 列和 200 万个单元格")
        indices = [file.schema_arrow.get_field_index(k) for k in columns]
        if min(indices) < 0 or meta.num_columns != len(file.schema_arrow):
            raise state_conflict("文件字段不匹配或包含嵌套数据")
        size = sum(
            meta.row_group(i).column(j).total_uncompressed_size
            for i in range(meta.num_row_groups)
            for j in indices
        )
        if size > 32 * 1024**2:
            raise validation_error("所选列未压缩大小超过 32 MiB")
        table = file.read(columns=list(columns), use_threads=False).select(list(columns))
        if table.nbytes > 64 * 1024**2:
            raise validation_error("展开后的数据超过 64 MiB")
        frame = table.to_pandas(ignore_metadata=True)
        if frame.columns.has_duplicates:
            raise validation_error("字段名重复，请先重命名")
        # Nullable integer keys must not pass through a float during a left join.
        for name, col in columns.items():
            if col.physical_type in {"integer", "boolean"}:
                typ = (
                    "boolean"
                    if col.physical_type == "boolean"
                    else ("UInt64" if str(table[name].type).startswith("uint") else "Int64")
                )
                frame[name] = pd.array(table[name].to_pylist(), dtype=typ)
    return Source(version, columns, len(schema.columns) - len(columns), frame)


def _finite(value: Any) -> float | None:
    return float(value) if pd.notna(value) and np.isfinite(value) else None


def _numeric(series: pd.Series[Any]) -> pd.Series[Any]:
    values = series.astype(float)
    if (values[np.isfinite(values)].abs() >= 2**53).any():
        raise validation_error("数值过大，请调整单位或将编号标为标识符")
    return values.replace([np.inf, -np.inf], np.nan)


def report(session: Session, project: str, user: str, source: VersionInput) -> ProfileReport:
    data = read_source(session, project, user, source)
    frame = data.frame
    insights = []
    numeric: dict[str, pd.Series[Any]] = {}
    advice = []
    for name, col in data.columns.items():
        raw = frame[name]
        missing = int(raw.isna().sum())
        distinct = int(raw.nunique())
        flags = []
        if missing:
            flags.append(
                "全空"
                if missing == len(frame)
                else "缺失较多"
                if missing >= len(frame) * 0.2
                else "有缺失"
            )
        if distinct == 1:
            flags.append("常量")
        nonfinite = 0
        mean = skew = box = outliers = None
        if _allowed(col, numeric=True):
            values = _numeric(raw)
            if len(numeric) < 16:
                numeric[name] = values
            clean = values.dropna()
            nonfinite = len(raw) - missing - len(clean)
            if nonfinite:
                flags.append("含非有限值")
            if len(clean):
                mean = _finite(clean.mean())
                q1, median, q3 = map(float, clean.quantile([0.25, 0.5, 0.75]))
                width = 1.5 * (q3 - q1)
                inside = clean[clean.between(q1 - width, q3 + width)]
                outliers = len(clean) - len(inside)
                box = [float(inside.min()), q1, median, q3, float(inside.max())]
                if outliers:
                    flags.append("有异常候选")
                if len(clean) >= 3 and clean.nunique() > 1:
                    skew = _finite(clean.skew())
                    if skew is not None and abs(skew) >= 1:
                        flags.append("强偏态")
        insights.append(
            ColumnInsight(
                name=name,
                missing=missing,
                distinct=distinct,
                nonfinite=nonfinite,
                mean=mean,
                skew=skew,
                outliers=outliers,
                box=box,
                flags=flags,
            )
        )
    pairs = []
    if numeric:
        matrix = pd.DataFrame(numeric)
        corr = matrix.corr(min_periods=3)
        for i, x in enumerate(numeric):
            for y in list(numeric)[i + 1 :]:
                valid = matrix[x].notna() & matrix[y].notna()
                pairs.append(
                    Association(x=x, y=y, pairs=int(valid.sum()), r=_finite(corr.loc[x, y]))
                )
    duplicates = int(frame.duplicated().sum())
    if duplicates:
        advice.append(f"参与画像的字段组合重复 {duplicates} 行，请结合业务主键复核。")
    for flag, action in [
        ("全空", "检查来源或排除字段"),
        ("常量", "核对是否需要参与训练"),
        ("缺失较多", "分组检查缺失原因"),
        ("有异常候选", "核对单位及录入范围"),
        ("强偏态", "比较中位数和均值"),
        ("含非有限值", "检查计算中的除零问题"),
    ]:
        names = [item.name for item in insights if flag in item.flags]
        if names:
            advice.append(f"{'、'.join(names[:3])}（共 {len(names)} 列）{flag}，建议{action}。")
    for pair in sorted(pairs, key=lambda p: abs(p.r or 0), reverse=True)[:3]:
        if pair.r is not None and abs(pair.r) >= 0.85:
            advice.append(
                f"{pair.x} 与 {pair.y} 的相关系数为 {pair.r:.3f}（{pair.pairs} 对），"
                "检查冗余或目标泄漏。"
            )
    return ProfileReport(
        source=source,
        rows=len(frame),
        omitted=data.omitted,
        duplicates=duplicates,
        columns=insights,
        numeric=list(numeric),
        associations=pairs,
        advice=advice,
    )


def series(session: Session, project: str, user: str, query: SeriesInput) -> SeriesResult:
    data = read_source(session, project, user, query.source, axes=(query.x, query.y))
    frame = data.frame.apply(_numeric).dropna()
    points = frame
    if query.kind == "line":
        points = frame.groupby(query.x, as_index=False, sort=True)[query.y].mean()
    if len(points) > 2000:
        if query.kind == "scatter":
            points = points.sample(2000, random_state=42)
        else:
            points = points.iloc[np.linspace(0, len(points) - 1, 2000, dtype=int)]
    return SeriesResult(
        query=query,
        total_rows=len(data.frame),
        valid_rows=len(frame),
        total_points=int(frame[query.x].nunique()) if query.kind == "line" else len(frame),
        points=points[[query.x, query.y]].values.tolist(),
    )
