"""Capture the closing source state and check audit-document consistency.

Does not run or modify the application. Hashes are captured after the test runs;
they do not assert that every earlier test ran against exactly this snapshot.
"""
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import json
import re
import subprocess

here = Path(__file__).resolve().parent
root = here.parents[1]

def git(*args):
    return subprocess.run(
        ["git", "-C", str(root), *args], check=True,
        capture_output=True, encoding="utf-8"
    ).stdout.strip()

sources = set()
for folder in ("frontend/src", "frontend/tests", "frontend/scripts"):
    sources.update(p for p in (root / folder).rglob("*") if p.is_file())
sources.update((root / "backend").glob("*.py"))
for name in ("README.md", "frontend/README.md", "frontend/package.json",
             "frontend/package-lock.json", "backend/requirements.txt"):
    if (root / name).is_file():
        sources.add(root / name)

snapshot = {
    "captured_at_utc": datetime.now(timezone.utc).isoformat(),
    "meaning": "Closing source snapshot, after test execution; working tree was changing during audit.",
    "base_commit": git("rev-parse", "HEAD"),
    "working_tree_status": git("status", "--short").splitlines(),
    "files": [
        {"path": str(p.relative_to(root)).replace("\\", "/"),
         "sha256": sha256(p.read_bytes()).hexdigest()}
        for p in sorted(sources)
    ],
}
(here / "source-snapshot.json").write_text(
    json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")

bugs = (here / "hata-kaydi.md").read_text(encoding="utf-8")
rows = re.findall(r"^\| (QA-\d+) \| (P[12]) \|", bugs, re.M)
assert len(rows) == 26, rows
assert len({x[0] for x in rows}) == 26
assert sum(priority == "P1" for _, priority in rows) == 19
assert sum(priority == "P2" for _, priority in rows) == 7
assert "QA-05" not in dict(rows)

executed = set()
for name in ("workspace-checks.json", "component-checks.json", "demand-check.json",
             "backend-validation-check.json", "closure-check.json"):
    value = json.loads((here / name).read_text(encoding="utf-8-sig"))
    for check in value if isinstance(value, list) else [value]:
        if check.get("reproduced"):
            executed.add(check["id"])
executed.add("QA-21")  # Real-data graph comparison in simulation-smoke.json.
assert len(executed) == 15, executed
assert executed <= set(dict(rows))

broken = []
for doc in here.glob("*.md"):
    for target in re.findall(r"\]\(([^)]+)\)", doc.read_text(encoding="utf-8")):
        if "://" in target or target.startswith("#"):
            continue
        if not (doc.parent / target.split("#")[0]).is_file():
            broken.append({"document": doc.name, "target": target})
assert not broken, broken

plan = (here / "6-haftalik-yol-haritasi.md").read_text(encoding="utf-8")
assert len(re.findall(r"^## Hafta [1-6]", plan, re.M)) == 6
assert all(bug in plan for bug in ("QA-01", "QA-10", "QA-12", "QA-17"))
summary = {
    "checked_at_utc": datetime.now(timezone.utc).isoformat(),
    "open_findings": len(rows), "p1": 19, "p2": 7,
    "executed_findings": sorted(executed), "source_review_findings": 11,
    "rejected_hypothesis": "QA-05",
    "reported_existing_test_results": {"frontend_passed": 61, "backend_passed": 51,
                                       "build": "passed", "lint_errors": 0, "lint_warnings": 6},
    "test_result_note": "Existing suite results recorded from this audit's earlier tool runs; not rerun by this script.",
    "real_browser_acceptance": "blocked, not completed",
    "source_files_hashed": len(snapshot["files"]),
    "broken_document_links": broken,
    "weekly_plan_sections": 6,
}
(here / "report-validation.json").write_text(
    json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=2))
