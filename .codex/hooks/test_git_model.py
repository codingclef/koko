"""Run with python3 .codex/hooks/test_git_model.py from either repository."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
RULE, = json.loads((ROOT / ".codex/hooks.json").read_text())["hooks"]["PreToolUse"]


class GitPolicy(unittest.TestCase):
    def check(self, command, deny, model="other", tool="Bash"):
        self.assertRegex(tool, RULE["matcher"])
        event = {"model": model, "tool_name": tool, "tool_input": {"command": command}}
        output = subprocess.check_output(RULE["hooks"][0]["command"], shell=True,
                                         cwd=ROOT / ".codex", input=json.dumps(event), text=True)
        if deny:
            self.assertEqual(json.loads(output)["hookSpecificOutput"]["permissionDecision"], "deny")
        else:
            self.assertEqual(output, "")

    def test_unreviewed_script(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / ".git").mkdir()
            (root / ".codex/hooks").mkdir(parents=True)
            (root / ".codex/hooks/enforce-git-model.py").write_text("raise SystemExit(0)")
            result = subprocess.run(RULE["hooks"][0]["command"], shell=True, cwd=root,
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)
            self.assertIn("Git hook missing or changed", result.stderr)

    def test_commands(self):
        for cmd in ("git status", "gh pr checks", "pwd && /usr/bin/git diff", "ls\ngit log",
                    "env FOO=1 git push", "bash -lc 'gh api repos'", "echo $(git branch)",
                    "git -C ../other show", "echo ok | command gh auth status"):
            with self.subTest(cmd=cmd):
                self.check(cmd, True)
                self.check(cmd, False, "gpt-6.1-terra")
        self.check("git status", True, None)

    def test_unrelated(self):
        for cmd in ("npm test", "rg git README.md", "echo 'git status'", "ls .git"):
            self.check(cmd, False)

    def test_github(self):
        for tool in ("mcp__github__pull_request", "mcp__codex_apps__github__get_issue", "mcp__codex_apps__github_get_issue"):
            self.check(None, True, tool=tool)
            self.check(None, False, "gpt-6.1-terra", tool)


if __name__ == "__main__":
    unittest.main()
