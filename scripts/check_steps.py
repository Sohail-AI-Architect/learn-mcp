"""Check the bootcamp inventory from the repo root without installing packages."""
from pathlib import Path
import os
import re
import subprocess
import sys

files = set(subprocess.check_output(["git", "ls-files", "-z"]).decode().strip("\0").split("\0"))
workflow = Path(".github/workflows/ci.yml").read_text()
errors = []
inventory = ["## Bootcamp inventory", "", "| Step | Files | Directories including root |", "| --- | ---: | --- |"]


def require(value, message):
    if not value:
        errors.append(message)


for n in range(22):
    prefix = f"step-{n:02}-"
    roots = {p.split("/")[0] for p in files if p.startswith(prefix)}
    if len(roots) != 1:
        errors.append(f"{prefix} expected one project, found {len(roots)}")
        continue
    root = roots.pop()
    paths = {p[len(root)+1:] for p in files if p.startswith(root + "/")}
    directories = sorted({str(parent) for p in paths for parent in Path(p).parents})
    print(root, len(paths), "files in", len(directories), "directories")
    labels = ", ".join(f"`{directory}`" for directory in directories)
    inventory.append(f"| `{root}` | {len(paths)} | {labels} |")
    require(root in workflow, f"{root} missing CI entry")
    required = ["README.md", "NOTES.md", "verification/README.md"]
    if n in (17, 18, 21):
        required += ["VERIFICATION.md", "verification/oracle.md"]
    if n in (2, 3):
        required += ["examples/bad-list-notes.ts", "examples/tool-design-comparison.md"]
    if n:
        for template in (".env.example", ".dev.vars.example"):
            required.append(template)
            if template in paths:
                for line in Path(root, template).read_text().splitlines():
                    if re.match(r"^[A-Z0-9_]*(SECRET|PASSWORD|TOKEN|KEY|DATABASE_URL)[A-Z0-9_]*=.+", line):
                        errors.append(f"{root}/{template} expected empty credential value")
        required += ["package.json", "package-lock.json", "tsconfig.json", ".dev.vars.example",
                     "src/index.ts", "src/server.ts", "wrangler.jsonc" if n < 3 else "cloudflare.config.ts"]
        require(any(p.startswith("tests/") and p.endswith(".test.ts") for p in paths), f"{root} missing tests")
        if n >= 5:
            require(any(p.startswith("tests-db/") for p in paths), f"{root} missing database tests")
        if n >= 7:
            required += ["test/tenancy/tenancy.test.ts"]
        if n >= 9:
            required += ["tsconfig.widgets.json", "scripts/build-widgets.mjs"]
        if n >= 17:
            required += ["scripts/check-architecture.sh", "ARCHITECTURE.md"]
    else:
        for i in range(1, 8):
            heading = re.search(rf"^### {i}\. (.+)$", Path(root, "README.md").read_text(), re.M)
            require(heading and re.search(rf"^\| {i}\. {re.escape(heading[1])} \| (Yes|No) \| [^|]+ \|$",
                                          Path(root, "NOTES.md").read_text(), re.M), f"{root} check {i} missing")
        notes = Path(root, "NOTES.md").read_text()
        for field in ("node:", "npm:", "git:", "Reflection", "What I learned", "What was hard", "What I will learn next"):
            require(field in notes, f"{root} missing {field}")
    for p in required:
        require(p in paths and Path(root, p).read_bytes().strip(), f"{root}/{p} missing or empty")
    for p in paths:
        if p.endswith(".md") and (p.startswith("verification/") or p == "VERIFICATION.md"):
            for target in re.findall(r"\]\(([^)]+)\)", Path(root, p).read_text()):
                if not target.startswith(("https://", "#")):
                    require((Path(root, p).parent / target.split("#")[0]).exists(), f"{root}/{p} broken link")
        if p.endswith((".ts", ".tsx", ".mjs", ".sql", ".py")) and not p.endswith(".d.ts"):
            code = Path(root, p).read_text()
            require(code.strip() and not re.search(r"\b(?:TODO|FIXME)\b|(?:it|test|describe)\.(?:skip|only|todo)\(", code),
                    f"{root}/{p} unfinished source or disabled suite")

if summary := os.getenv("GITHUB_STEP_SUMMARY"):
    with open(summary, "a", encoding="utf-8") as report:
        report.write("\n".join(inventory) + "\n")

if errors:
    sys.exit("\n".join(errors))
