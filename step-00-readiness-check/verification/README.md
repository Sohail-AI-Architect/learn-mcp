# Step 00 verification

Record the seven readiness exercises and the tool versions in NOTES.md.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

This step has no Worker, database, npm dependencies or environment variables. Use Node 24+, Git, npm and Python 3 from the repository root.

```sh
node --version
npm --version
git --version
npx cf --version
python3 skills/work-checker/scripts/check.py selftest
python3 skills/practice-questions/scripts/practice.py selftest
python3 scripts/check_steps.py
```

The two self-tests check the bundled scripts. The inventory check verifies the recorded Git, terminal, TypeScript, HTTP, SQL, secrets and assistant-workflow exercises. It cannot verify your own workstation or account installation. Record those results yourself.
