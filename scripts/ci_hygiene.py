#!/usr/bin/env python3
"""Repository hygiene checks for the learn-mcp fork CI.

Checks run against the staged/index blobs (which equal HEAD in CI), so local
CRLF checkout settings do not hide or create failures. The script never prints
matched secret values; it only reports file paths and rule names.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
STEP_NUMBERS = range(1, 22)
SQL_MIGRATION_RE = re.compile(r"^(\d{4})_[a-z0-9_]+\.sql$")

BINARY_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".ico",
    ".webp",
    ".pdf",
    ".zip",
    ".gz",
    ".mp4",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
}

REQUIRED_FILES = [
    "README.md",
    "AGENTS.md",
    "SUBMITTING.md",
    "RANKING.md",
    "LICENSE",
    "PORTFOLIO.md",
    ".gitignore",
    ".gitattributes",
    ".github/workflows/ci.yml",
    "scripts/ci_hygiene.py",
    "step-01-hello-world/package.json",
    "step-21-capstone-mcp-app/package.json",
    "step-21-capstone-mcp-app/package-lock.json",
    "step-21-capstone-mcp-app/cloudflare.config.ts",
    "step-21-capstone-mcp-app/src/index.ts",
    "step-21-capstone-mcp-app/src/server.ts",
    "step-21-capstone-mcp-app/scripts/check-architecture.sh",
    "step-24-timed-practice/mock/answers.md",
    "skills/work-checker/scripts/check.py",
    "skills/practice-questions/scripts/practice.py",
]

SECRET_PATTERNS = [
    ("anthropic-api-key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}")),
    ("openrouter-api-key", re.compile(r"\bsk-or-v1-[A-Za-z0-9]{20,}")),
    ("openai-api-key", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}")),
    ("groq-api-key", re.compile(r"\bgsk_[A-Za-z0-9]{20,}")),
    (
        "github-token",
        re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})"),
    ),
    ("aws-access-key-id", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("slack-token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}")),
    ("stripe-key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}")),
    ("stripe-webhook-secret", re.compile(r"\bwhsec_[A-Za-z0-9]{16,}")),
    (
        "private-key",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"),
    ),
    ("bearer-token", re.compile(r"\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*")),
    (
        "postgres-connection-string",
        re.compile(r"postgres(?:ql)?://[^\s:@/]+:([^\s@/]+)@([^\s/]+)"),
    ),
    ("plaintext-demo-password", re.compile(r"Demo" + r"Pass", re.IGNORECASE)),
]

PLACEHOLDER_PASSWORDS = {
    "password",
    "pass",
    "placeholder",
    "replace-me",
    "replace-with-a-long-random-secret",
    "replace-with-a-random-32-char-secret",
}
PLACEHOLDER_HOSTS = {"host", "localhost", "127.0.0.1", "example", "example.com"}


def git(*args: str) -> bytes:
    return subprocess.run(
        ["git", *args],
        cwd=REPO,
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    ).stdout


def load_index_blobs() -> dict[str, bytes]:
    listing = git("ls-files", "--stage", "-z").split(b"\0")
    entries: list[tuple[str, str]] = []
    for item in listing:
        if not item:
            continue
        meta, raw_path = item.split(b"\t", 1)
        _mode, sha, _stage = meta.split(b" ")
        entries.append((raw_path.decode("utf-8"), sha.decode("ascii")))

    batch = subprocess.Popen(
        ["git", "cat-file", "--batch"],
        cwd=REPO,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    payload = ("\n".join(sha for _path, sha in entries) + "\n").encode("ascii")
    stdout, stderr = batch.communicate(payload)
    if batch.returncode != 0:
        raise RuntimeError(f"git cat-file --batch failed: {stderr.decode('utf-8', 'replace')}")

    blobs: dict[str, bytes] = {}
    offset = 0
    for path, _sha in entries:
        newline = stdout.index(b"\n", offset)
        header = stdout[offset:newline].split()
        size = int(header[2])
        offset = newline + 1
        blobs[path] = stdout[offset : offset + size]
        offset += size + 1
    return blobs


def is_binary_path(path: str) -> bool:
    return Path(path).suffix.lower() in BINARY_EXTENSIONS


def is_placeholder_postgres(match: re.Match[str]) -> bool:
    password = match.group(1).lower()
    host = match.group(2).lower()
    if password in PLACEHOLDER_PASSWORDS or password.startswith("replace-with"):
        return True
    if password.startswith("your-") or password.startswith("<") or "${" in password:
        return True
    if host in PLACEHOLDER_HOSTS or "example" in host:
        return True
    return False


def step_directory(blobs: dict[str, bytes], number: int) -> str | None:
    prefix = f"step-{number:02d}-"
    matches = sorted({path.split("/", 1)[0] for path in blobs if path.startswith(prefix)})
    return matches[0] if len(matches) == 1 else None


def check_step_configs_and_migrations(
    blobs: dict[str, bytes],
) -> tuple[list[str], int, int]:
    """Validate step config type and SQL migration naming/sequencing."""
    errors: list[str] = []
    migration_dirs = 0
    migration_files = 0

    for number in STEP_NUMBERS:
        step = step_directory(blobs, number)
        if step is None:
            errors.append(f"missing or ambiguous step directory: step-{number:02d}-*")
            continue

        has_wrangler = f"{step}/wrangler.jsonc" in blobs
        has_cloudflare = f"{step}/cloudflare.config.ts" in blobs
        if number <= 2:
            if not has_wrangler:
                errors.append(
                    f"missing legacy Wrangler config: {step}/wrangler.jsonc"
                )
            if has_cloudflare:
                errors.append(
                    f"unexpected Cloudflare CLI config for step {number:02d}: "
                    f"{step}/cloudflare.config.ts"
                )
        else:
            if not has_cloudflare:
                errors.append(
                    f"missing Cloudflare CLI config for step {number:02d}: "
                    f"{step}/cloudflare.config.ts"
                )
            if has_wrangler:
                errors.append(
                    f"legacy wrangler.jsonc must not remain for step {number:02d}: "
                    f"{step}/wrangler.jsonc"
                )

    for number in range(4, 22):
        step = step_directory(blobs, number)
        if step is None:
            continue
        for relative_dir in ("migrations", "db/migrations" if number >= 5 else None):
            if relative_dir is None:
                continue
            migration_dirs += 1
            dir_prefix = f"{step}/{relative_dir}/"
            sql_paths = sorted(
                path
                for path in blobs
                if path.startswith(dir_prefix)
                and "/" not in path[len(dir_prefix) :]
                and path.endswith(".sql")
            )
            if not sql_paths:
                errors.append(f"missing SQL migrations: {dir_prefix}")
                continue

            numbered: list[tuple[int, str]] = []
            for path in sql_paths:
                filename = path[len(dir_prefix) :]
                match = SQL_MIGRATION_RE.match(filename)
                if not match:
                    errors.append(f"invalid SQL migration filename: {path}")
                    continue
                if not blobs[path].strip():
                    errors.append(f"empty SQL migration: {path}")
                numbered.append((int(match.group(1)), filename))

            numbered.sort()
            actual = [number for number, _ in numbered]
            expected = list(range(1, len(numbered) + 1))
            if actual != expected:
                errors.append(
                    f"non-sequential SQL migrations in {dir_prefix}: "
                    f"found {actual}, expected {expected}"
                )
            migration_files += len(sql_paths)

    return errors, migration_dirs, migration_files


def main() -> int:
    errors: list[str] = []
    blobs = load_index_blobs()

    missing = [path for path in REQUIRED_FILES if path not in blobs]
    for path in missing:
        errors.append(f"missing required file: {path}")

    config_errors, migration_dirs, migration_files = (
        check_step_configs_and_migrations(blobs)
    )
    errors.extend(config_errors)

    text_files = 0
    for path, data in blobs.items():
        name = path.rsplit("/", 1)[-1]

        if name in (".env", ".dev.vars", ".envrc") or name.endswith((".vars.tmp", ".pem", ".key", ".p12")) or (
            name.startswith(".env.") and name != ".env.example"
        ) or (name.startswith(".dev.vars.") and name != ".dev.vars.example"):
            errors.append(f"tracked secret env file: {path}")
            continue

        if is_binary_path(path):
            continue
        text_files += 1

        if data.startswith(b"\xef\xbb\xbf"):
            errors.append(f"UTF-8 BOM: {path}")
        if b"\x00" in data:
            errors.append(f"NUL byte: {path}")
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            errors.append(f"invalid UTF-8: {path}")
            continue
        if "\ufeff" in text:
            errors.append(f"BOM character: {path}")
        if "\ufffd" in text:
            errors.append(f"U+FFFD replacement character: {path}")
        if "\r" in text:
            errors.append(f"non-LF line ending: {path}")
        if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", text):
            errors.append(f"control character: {path}")

        for lineno, line in enumerate(text.split("\n"), start=1):
            # package-lock.json integrity hashes can contain an "AIza" substring.
            if path.endswith("package-lock.json") and '"integrity": "sha512-' in line:
                continue
            for rule, pattern in SECRET_PATTERNS:
                for match in pattern.finditer(line):
                    if rule == "postgres-connection-string" and is_placeholder_postgres(
                        match
                    ):
                        continue
                    errors.append(f"secret pattern ({rule}): {path}:{lineno}")

    print(f"Checked {len(blobs)} tracked files ({text_files} text files).")
    if errors:
        print(f"FAILED: {len(errors)} issue(s):")
        for error in errors[:200]:
            print(f"  - {error}")
        if len(errors) > 200:
            print(f"  ... and {len(errors) - 200} more")
        return 1

    print(
        f"PASS: required files, encoding, LF endings, secret scan, "
        f"{len(list(STEP_NUMBERS))} step configs and {migration_files} SQL migrations "
        f"across {migration_dirs} directories are clean."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
