from typing import Literal

from pydantic import BaseModel, Field

from app.api.schemas import Dataset, DatasetVersion, StrictModel


class VersionInput(StrictModel):
    version_id: str = Field(min_length=1, max_length=100)
    revision: int = Field(ge=1)


class MergePlan(StrictModel):
    left: VersionInput
    right: VersionInput
    mode: Literal["left", "inner", "append"]
    left_key: str | None = None
    right_key: str | None = None


class MergePreview(BaseModel):
    left_rows: int
    right_rows: int
    matched_left: int | None
    ignored_right_nulls: int
    output_rows: int
    output_columns: list[str]
    omitted_columns: int
    token: str


class MergeSave(StrictModel):
    plan: MergePlan
    token: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=120)


class MergeResult(BaseModel):
    dataset: Dataset
    version: DatasetVersion


class ColumnInsight(BaseModel):
    name: str
    missing: int
    distinct: int
    nonfinite: int
    mean: float | None
    skew: float | None
    outliers: int | None
    box: list[float] | None
    flags: list[str]


class Association(BaseModel):
    x: str
    y: str
    pairs: int
    r: float | None


class ProfileReport(BaseModel):
    source: VersionInput
    rows: int
    omitted: int
    duplicates: int
    columns: list[ColumnInsight]
    numeric: list[str]
    associations: list[Association]
    advice: list[str]


class SeriesInput(StrictModel):
    source: VersionInput
    x: str
    y: str
    kind: Literal["line", "scatter"]


class SeriesResult(BaseModel):
    query: SeriesInput
    total_rows: int
    valid_rows: int
    total_points: int
    points: list[list[float]]
