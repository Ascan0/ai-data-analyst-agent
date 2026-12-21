import pytest

from app.analysis.modeling import _selection_score
from tests.contract.test_openapi_alignment import assert_matches_schema, load_contract


@pytest.fixture()
def studio(app_client, auth_headers, create_project):
    prefix = "/api/v1/projects/" + create_project(key="explorer-data")["project_id"]

    def upload(name, contents):
        r = app_client.post(
            prefix + "/datasets",
            headers={**auth_headers, "Idempotency-Key": "upload-test-" + name},
            files={"file": (name + ".csv", contents.encode(), "text/csv")},
        )
        job = app_client.get("/api/v1/jobs/" + r.json()["job_id"], headers=auth_headers).json()
        assert job["status"] == "succeeded", job
        return {"version_id": job["resource_id"], "revision": 1}

    def post(path, body):
        return app_client.post(
            prefix + "/" + path,
            json=body,
            headers={**auth_headers, "Idempotency-Key": "merge-key-test"},
        )

    return upload, post, prefix


def test_merge(studio, app_client, auth_headers):
    upload, post, prefix = studio
    a = upload("orders", "code,amount,email\nA,5,a@a.com\nA,6,b@b.com\nC,1,c@c.com\n,5,d@d.com\n")
    b = upload("prices", "sku,amount,amount_right\nA,7,1\nB,8,2\n,9,3\n")
    plan = dict(left=a, right=b, mode="left", left_key="code", right_key="sku")
    preview = post("merge/preview", plan).json()
    assert_matches_schema(load_contract(), "MergePreview", preview)
    assert preview["output_rows"] == 4 and preview["matched_left"] == 2
    assert preview["omitted_columns"] == 1 and preview["ignored_right_nulls"] == 1
    assert len(set(preview["output_columns"])) == 4
    assert post("merge/preview", {**plan, "mode": "inner"}).json()["output_rows"] == 2
    assert post("merge/preview", {**plan, "left_key": "email"}).status_code == 422
    assert (
        post(
            "merge/preview", dict(left=b, right=a, mode="left", left_key="sku", right_key="code")
        ).status_code
        == 422
    )
    payload = dict(name="result", plan=plan, token=preview["token"])
    assert post("merge/save", {**payload, "token": "bad"}).status_code == 409
    result = post("merge/save", payload).json()
    assert_matches_schema(load_contract(), "MergeResult", result)
    assert post("merge/save", payload).json() == result
    assert post("merge/save", {**payload, "name": "changed"}).status_code == 409
    version = result["version"]
    assert version["status"] == "ready" and a["version_id"] in version["operation_summary"]
    url = f"{prefix}/datasets/{version['dataset_id']}/versions/{version['version_id']}/preview"
    rows = app_client.get(url, headers=auth_headers).json()["rows"]
    assert [r["amount_right"] for r in rows] == [7, 7, None, None]
    assert "email" not in rows[0]
    assert len(app_client.get(prefix + "/datasets", headers=auth_headers).json()["items"]) == 3


def test_append_and_guardrails(studio, app_client, auth_headers, create_project):
    upload, post, prefix = studio
    a = upload("a", "x,y\n1,3\n2,4\n")
    b = upload("b", "y,x\n5,3\n6,4\n")
    plan = dict(left=a, right=b, mode="append")
    info = post("merge/preview", plan).json()
    assert info["output_rows"] == 4
    assert post("merge/save", dict(name="both", plan=plan, token=info["token"])).status_code == 200
    assert post("merge/preview", {**plan, "right": a}).status_code == 422
    other = create_project(key="other-explorer")["project_id"]
    for path, payload in [
        ("merge/preview", plan),
        ("profile-report", a),
        ("chart-series", dict(source=a, x="x", y="y", kind="line")),
    ]:
        assert (
            app_client.post(
                f"/api/v1/projects/{other}/{path}", headers=auth_headers, json=payload
            ).status_code
            == 404
        )
    c = upload("c", "x,z\n1,2\n")
    assert post("merge/preview", {**plan, "right": c}).status_code == 422
    a["revision"] = 2
    assert post("merge/preview", plan).status_code == 412
    assert post("profile-report", a).status_code == 412


def test_insights_and_series(studio):
    upload, post, _ = studio
    a = upload(
        "analysis", "x,y,constant,email\n1,2,4,a\n1,2,4,b\n2,4,4,c\n3,6,4,d\n100,200,4,e\n,2,4,f\n"
    )
    res = post("profile-report", a).json()
    assert_matches_schema(load_contract(), "ProfileReport", res)
    assert res["omitted"] == 1 and res["duplicates"] == 1
    assert res["columns"][0]["outliers"] == 1 and res["columns"][0]["missing"] == 1
    assert res["associations"][0]["r"] == pytest.approx(1)
    assert res["associations"][0]["pairs"] == 5
    assert res["associations"][1]["r"] is None
    assert "常量" in res["columns"][2]["flags"]
    q = dict(source=a, x="x", y="y", kind="line")
    line = post("chart-series", q).json()
    assert_matches_schema(load_contract(), "SeriesResult", line)
    assert line["points"] == [[1, 2], [2, 4], [3, 6], [100, 200]]
    assert post("chart-series", {**q, "kind": "scatter"}).json()["total_points"] == 5
    assert post("chart-series", {**q, "x": "email"}).status_code == 422


def test_zero_cv_beats_negative_scores():
    assert (
        _selection_score({"cv_score_mean": 0})
        > _selection_score({"cv_score_mean": -1})
        > _selection_score({})
    )


def test_numeric_limits_and_sampling(studio):
    upload, post, _ = studio
    source = upload("large", "x,y\n" + "".join(f"{n},{n * 2}\n" for n in range(2100)))
    query = dict(source=source, x="x", y="y", kind="scatter")
    scatter = post("chart-series", query).json()
    assert scatter["valid_rows"] == 2100 and len(scatter["points"]) == 2000
    assert post("chart-series", query).json() == scatter
    line = post("chart-series", {**query, "kind": "line"}).json()
    assert len(line["points"]) == 2000 and line["points"][-1] == [2099, 4198]
    assert line["points"][0] == [0, 0]
    large = upload("too-large", "x,y\n1,2\n" + "3,4\n" * 100000)
    assert post("profile-report", large).status_code == 422
    assert post("chart-series", {**query, "source": large}).status_code == 422


def test_merge_rechecks_inputs_before_publishing(studio, app_client, auth_headers):
    upload, post, prefix = studio
    a = upload("first", "x,y\n1,10\n2,20\n")
    b = upload("second", "x,z\n1,0\n2,0\n")
    plan = dict(left=a, right=b, mode="left", left_key="x", right_key="x")
    result = post("merge/preview", plan).json()
    patch = app_client.patch(
        f"{prefix}/dataset-versions/{b['version_id']}/schema",
        headers={**auth_headers, "If-Match": '"1"'},
        json={"changes": [{"column": "z", "sensitive": True}]},
    )
    assert patch.status_code == 200
    assert (
        post("merge/save", dict(name="snapshot", plan=plan, token=result["token"])).status_code
        == 412
    )
    b["revision"] = 2
    after = post("merge/preview", plan).json()
    assert after["omitted_columns"] == 1 and "z" not in after["output_columns"]
    assert (
        post("merge/save", dict(name="snapshot", plan=plan, token=result["token"])).status_code
        == 409
    )
    assert len(app_client.get(prefix + "/datasets", headers=auth_headers).json()["items"]) == 2
