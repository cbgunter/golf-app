@AGENTS.md

## Auto-updating docs
A Claude Code `PostToolUse` hook fires after every `Bash` or `PowerShell` `git commit` (`.claude/hooks/update-claude-md-reminder.{sh,ps1}`) and reminds Claude to update `docs/ARCHITECTURE.md` (and `AGENTS.md` if policy, commands or conventions changed). Commits whose message contains `[skip claude-md]` are ignored to prevent loops.
