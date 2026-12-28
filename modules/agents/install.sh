# Agent-agnostic global instructions: one AGENTS.md, linked wherever each agent looks for its global file.
link AGENTS.md "$HOME/.config/agents/AGENTS.md"     # neutral home for tools that take a path
# Claude Code. A machine may generate its own CLAUDE.md that imports this one plus files of its own (the Clarity host:
# the agent's soul); one that imports it is left alone.
if [[ -f "$HOME/.claude/CLAUDE.md" && ! -L "$HOME/.claude/CLAUDE.md" ]] && grep -qxF "@$MODULE_DIR/files/AGENTS.md" "$HOME/.claude/CLAUDE.md"; then
  ok "~/.claude/CLAUDE.md is this machine's own and imports AGENTS.md"
else
  link AGENTS.md "$HOME/.claude/CLAUDE.md"
fi
link AGENTS.md "$HOME/.codex/AGENTS.md"             # Codex
link AGENTS.md "$HOME/.config/opencode/AGENTS.md"   # opencode

# ~/CLAUDE.md was a mistaken earlier home for these; it only applied to sessions started under ~.
if [[ -f "$HOME/CLAUDE.md" && ! -L "$HOME/CLAUDE.md" ]]; then
  mv "$HOME/CLAUDE.md" "$HOME/CLAUDE.md.bak.$(date +%Y%m%d-%H%M%S)"
  fix "retired ~/CLAUDE.md (backed up)"
fi
ok "no stray ~/CLAUDE.md"
