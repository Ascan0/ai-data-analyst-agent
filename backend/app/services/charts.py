"""Read-only, version-bound chart queries. Only projected columns reach the aggregator."""

from __future__ import annotations

import math
from decimal import Decimal

import numpy as np
import pyarrow.parquet as pq
from sqlalchemy.orm import Session

from app.api.schemas import ChartPoint, ChartQuery, ChartResult, ColumnSchema
from app.domain.errors import state_conflict, validation_error, version_conflict
from app.persistence.orm.models import DatasetVersionRow
from app.services.schemas import SchemaService
from app.storage.files import get_file_storage

MAX_ROWS = 500_000
MAX_BYTES = 64 * 1024 * 1024
MAX_GROUPS = 200


def _allowed(column: ColumnSchema, *, numeric: bool) -> bool:
    if column.sensitive or column.analysis_role in {"excluded", "identifier", "entity_key", "text"}:
        return False
    if numeric:
        return column.physical_type in {"integer", "float"} and column.semantic_type in {
            "numeric",
            "currency",
            "percentage",
        }
    return column.physical_type in {"integer", "float", "boolean", "string"} and (
        column.semantic_type in {"categorical", "boolean", "ordinal", "geographic_code"}
    )


def _histogram(values: list[float]) -> list[ChartPoint]:
    if not values:
        return []
    low, high = min(values), max(values)
    if low == high:
        return [ChartPoint(label=str(low), value=len(values), rows=len(values))]
    if not math.isfinite(high - low):
        raise validation_error("数值跨度过大，无法可靠分箱")
    # Compute decimal boundaries once so a value such as 4.7 lands in the
    # interval beginning at 4.7, even if repeated binary steps drift above it.
    start, end = Decimal(str(low)), Decimal(str(high))
    step = (end - start) / 10
    edges = np.unique([low, *(float(start + step * i) for i in range(1, 10)), high])
    counts, _ = np.histogram(values, bins=edges)
    return [
        ChartPoint(
            label=f"[{float(edges[i])}, {float(edges[i + 1])}"
            + ("]" if i == len(counts) - 1 else ")"),
            value=int(count),
            rows=int(count),
        )
        for i, count in enumerate(counts)
    ]


def _aggregate(values: list[float], operation: str) -> float:
    if operation == "count":
        return float(len(values))
    if operation == "maximum":
        return max(values)
    if operation == "minimum":
        return min(values)
    try:
        total = math.fsum(values)
    except OverflowError as exc:
        raise validation_error("聚合结果超出数值范围") from exc
    return total / len(values) if operation == "average" else total


def preview_chart(
    session: Session, project_id: str, version_id: str, subject_id: str, query: ChartQuery
) -> ChartResult:
    schema = SchemaService(session).get(project_id, version_id, subject_id=subject_id)
    if schema.revision != query.revision:
        raise version_conflict(schema.revision)
    histogram = query.aggregation == "histogram"
    fields = {c.name: c for c in schema.columns}
    if query.measure == query.dimension:
        raise validation_error("分组和指标需使用不同字段")
    names = [query.dimension] + ([query.measure] if query.measure else [])
    for name in names:
        if name not in fields or not _allowed(
            fields[name], numeric=histogram or name == query.measure
        ):
            raise validation_error("该字段不适用于所选图表，请检查字段类型、角色和敏感标记")

    version = session.get(DatasetVersionRow, version_id)
    if version is None or not version.data_storage_key or not version.data_checksum:
        raise state_conflict("数据文件尚未准备完成")
    groups: dict[str, list[float]] = {}
    numbers: list[float] = []
    with pq.ParquetFile(get_file_storage().resolve_key(version.data_storage_key)) as file:
        metadata = file.metadata
        if metadata.num_rows > MAX_ROWS:
            raise validation_error("图表支持最多 50 万行，请先缩小数据范围")
        indexes = [file.schema_arrow.get_field_index(name) for name in names]
        if min(indexes) < 0 or metadata.num_columns != len(file.schema_arrow):
            raise state_conflict("数据文件与字段定义不匹配")
        size = sum(
            metadata.row_group(i).column(j).total_uncompressed_size
            for i in range(metadata.num_row_groups)
            for j in indexes
        )
        if size > MAX_BYTES:
            raise validation_error("所选列超过 64 MiB，请先缩小数据范围")
        for batch in file.iter_batches(columns=names, batch_size=4096):
            columns = batch.to_pydict()
            for i, key in enumerate(columns[query.dimension]):
                if key is None or (isinstance(key, float) and not math.isfinite(key)):
                    continue
                value = key if histogram else columns[query.measure][i] if query.measure else 1
                if value is None or not math.isfinite(value):
                    continue
                if isinstance(value, int) and abs(value) > 2**53 - 1:
                    raise validation_error("整数超出图表精确表示范围")
                if histogram:
                    numbers.append(float(value))
                    continue
                label = str(key)
                if not label.strip() or len(label) > 128:
                    raise validation_error("分组标签不能为空白或超过 128 个字符")
                groups.setdefault(label, []).append(float(value))
                if len(groups) > MAX_GROUPS:
                    raise validation_error("有效分组超过 200 个，请选择其他分类字段")

    if histogram:
        points = _histogram(numbers)
    else:
        points = [
            ChartPoint(label=label, value=_aggregate(values, query.aggregation), rows=len(values))
            for label, values in groups.items()
        ]
        points.sort(key=lambda point: (-point.value, point.label))
    return ChartResult(
        dataset_version_id=version_id,
        query=query,
        total_rows=metadata.num_rows,
        valid_rows=sum(point.rows for point in points),
        total_groups=len(points),
        points=points[:12],
    )
