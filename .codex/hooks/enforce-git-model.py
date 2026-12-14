"""Best-effort Codex PreToolUse check for Git and GitHub operations."""
import json
import os
import re
import shlex
import sys

MODEL = "gpt-6.1-terra"


def uses_git(command):
    # Inspect command positions, not ordinary arguments like "rg git README.md".
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    lexer.commenters = ""
    start = True
    shell = False
    try:
        for word in lexer:
            if re.fullmatch(r"[;&|()\n]+", word):
                start, shell = True, False
            elif shell and word.startswith("-") and "c" in word:
                if uses_git(lexer.get_token() or ""):
                    return True
                shell = False
            elif start:
                name = os.path.basename(word)
                if name in ("git", "gh"):
                    return True
                if name in ("env", "command", "sudo", "exec", "time", "!", "then", "do",
                            "if", "while", "else", "xargs") or re.match(r"\w+=", word) or word.startswith("-"):
                    continue
                shell = name in ("sh", "bash", "zsh", "dash")
                start = False
    except ValueError:
        return bool(re.search(r"\b(?:git|gh)\b", command))
    return bool(re.search(r"(?:\$\(|\x60)\s*(?:[\w./-]+/)?(?:git|gh)\b", command))


event = json.load(sys.stdin)
if event.get("model") != MODEL:
    command = event.get("tool_input", {}).get("command")
    if event.get("tool_name") != "Bash" or not isinstance(command, str) or uses_git(command):
        print(json.dumps({
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": "Delegate Git/GitHub to the designated gpt-6.1-terra medium agent.",
            }
        }))
