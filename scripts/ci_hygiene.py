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
    ("stripe-live-key", re.compile(r"\b(?:sk|rk)_live_[A-Za-z0-9]{16,}")),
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


def main() -> int:
    errors: list[str] = []
    blobs = load_index_blobs()

    missing = [path for path in REQUIRED_FILES if path not in blobs]
    for path in missing:
        errors.append(f"missing required file: {path}")

    text_files = 0
    for path, data in blobs.items():
        name = path.rsplit("/", 1)[-1]

        if name in (".env", ".dev.vars") or (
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

    print("PASS: required files, encoding, LF endings, and secret scan are clean.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
