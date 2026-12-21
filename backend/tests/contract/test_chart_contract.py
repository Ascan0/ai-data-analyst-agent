from __future__ import annotations

import pytest

from app.services import charts
from tests.contract.test_openapi_alignment import assert_matches_schema, load_contract


@pytest.fixture
def dataset(app_client, auth_headers, create_project):
    project = create_project(key="chart-test")
    prefix = f"/api/v1/projects/{project['project_id']}"
    uploaded = app_client.post(
        f"{prefix}/datasets",
        headers={**auth_headers, "Idempotency-Key": "chart-test-upload"},
        files={
            "file": (
                "sales.csv",
                (
                    "region,amount,email,order_id,fixed\n"
                    "北,10,a@test.org,1,2\n北,20,b@test.org,2,2\n"
                    "南,-4,c@test.org,3,2\n南,,d@test.org,4,2\n"
                    ",8,e@test.org,5,2\n"
                ).encode(),
                "text/csv",
            )
        },
    )
    job = app_client.get(f"/api/v1/jobs/{uploaded.json()['job_id']}", headers=auth_headers).json()
    assert job["status"] == "succeeded"
    return f"{prefix}/dataset-versions/{job['resource_id']}"


def test_profile_and_versioned_chart(dataset, app_client, auth_headers, create_project):
    schema_url = f"{dataset}/schema"
    data = app_client.get(schema_url, headers=auth_headers).json()
    assert_matches_schema(load_contract(), "DatasetSchema", data)
    fields = {c["name"]: c for c in data["columns"]}
    assert fields["amount"]["counts"] == {"row_count": 5, "null_count": 1, "unique_count": 4}
    assert fields["email"]["counts"] is None
    payload = {"revision": 1, "dimension": "region", "aggregation": "average", "measure": "amount"}
    url = f"{dataset}/chart"
    response = app_client.post(url, headers=auth_headers, json=payload)
    assert response.status_code == 200, response.text
    result = response.json()
    assert_matches_schema(load_contract(), "ChartResult", result)
    assert result["query"] == payload
    assert result["total_rows"] == 5 and result["valid_rows"] == 3
    assert result["points"] == [
        {"label": "北", "value": 15, "rows": 2},
        {"label": "南", "value": -4, "rows": 1},
    ]
    other = create_project(key="chart-other")
    foreign = url.replace(url.split("/")[4], other["project_id"])
    assert app_client.post(foreign, headers=auth_headers, json=payload).status_code == 404
    assert app_client.post(url, json=payload).status_code in (401, 403)
    patch = app_client.patch(
        schema_url,
        headers={**auth_headers, "If-Match": '"1"'},
        json={"changes": [{"column": "amount", "analysis_role": "excluded"}]},
    )
    assert patch.json()["columns"][1]["counts"] is None
    assert app_client.post(url, headers=auth_headers, json=payload).status_code == 412
    payload["revision"] = 2
    assert app_client.post(url, headers=auth_headers, json=payload).status_code == 422


def test_aggregates_and_bins(dataset, app_client, auth_headers):
    def chart(op, dim, measure=None):
        response = app_client.post(
            f"{dataset}/chart",
            headers=auth_headers,
            json=dict(revision=1, dimension=dim, aggregation=op, measure=measure),
        )
        assert response.status_code == 200, response.text
        return response.json()

    for op, expected in [("count", 2), ("sum", 30), ("minimum", 10), ("maximum", 20)]:
        result = chart(op, "region", None if op == "count" else "amount")
        assert result["points"][0]["value"] == expected
        assert result["valid_rows"] == (4 if op == "count" else 3)
    bins = chart("histogram", "amount")
    assert len(bins["points"]) == 10
    assert bins["points"][0]["value"] == bins["points"][-1]["value"] == 1
    assert sum(item["value"] for item in bins["points"]) == 4
    assert chart("histogram", "fixed")["points"] == [{"label": "2.0", "rows": 5, "value": 5}]


def test_reject_invalid_or_oversized_charts(dataset, app_client, auth_headers, monkeypatch):
    for dim, op, measure in [
        ("email", "count", None),
        ("order_id", "histogram", None),
        ("missing", "count", None),
        ("amount", "count", None),
        ("region", "sum", "region"),
        ("region", "sum", "email"),
        ("region", "sum", None),
        ("region", "count", "amount"),
        ("region", "median", "amount"),
        ("amount", "sum", "amount"),
    ]:
        response = app_client.post(
            f"{dataset}/chart",
            headers=auth_headers,
            json=dict(revision=1, dimension=dim, aggregation=op, measure=measure),
        )
        assert response.status_code == 422, response.text
    for limit in ("MAX_GROUPS", "MAX_ROWS", "MAX_BYTES"):
        with monkeypatch.context() as m:
            m.setattr(charts, limit, 1)
            response = app_client.post(
                f"{dataset}/chart",
                headers=auth_headers,
                json=dict(revision=1, dimension="region", aggregation="count"),
            )
            assert response.status_code == 422


def test_chart_truncation_uses_all_groups(app_client, auth_headers, create_project):
    project = create_project(key="group-ranking")
    prefix = f"/api/v1/projects/{project['project_id']}"
    rows = "".join(f"tag{i},{i}\n" * 20 for i in range(14))
    uploaded = app_client.post(
        f"{prefix}/datasets",
        headers={**auth_headers, "Idempotency-Key": "group-rank-upload"},
        files={"file": ("all.csv", ("region,amount\n" + rows).encode(), "text/csv")},
    )
    job = app_client.get(f"/api/v1/jobs/{uploaded.json()['job_id']}", headers=auth_headers).json()
    url = f"{prefix}/dataset-versions/{job['resource_id']}/chart"
    result = app_client.post(
        url,
        headers=auth_headers,
        json=dict(revision=1, dimension="region", measure="amount", aggregation="sum"),
    ).json()
    assert result["valid_rows"] == 280
    assert result["total_groups"] == 14
    assert [p["value"] for p in result["points"]] == [i * 20 for i in range(13, 1, -1)]


def test_decimal_boundary_uses_displayed_bin():
    bins = charts._histogram([-10.0, 4.7, 11.0])
    assert bins[7].label == "[4.7, 6.8)"
    assert bins[7].rows == 1
    assert sum(item.rows for item in bins) == 3
