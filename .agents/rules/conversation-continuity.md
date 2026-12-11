# Conversation Continuity and Handoffs

Use this rule when work resumes from an earlier chat, pauses before completion, or moves to another agent or conversation.

## Resume work

1. Find and read the matching note under `.agents/handoffs/`, if one exists.
2. Verify its branch, files, decisions, and test claims against the current Git state and source of truth. Treat handoff notes as navigation, not proof.
3. Preserve unrelated working-tree changes. Refresh the note when new findings change the next steps or status.

## Prepare a handoff

Create or update `.agents/handoffs/<workstream>.md` when work is unfinished, spans conversations, or contains decisions and verification that would be costly to rediscover. Skip handoffs for small, completed tasks.

Record only what the next agent needs:

- Goal and status: `in progress`, `blocked`, or `complete`.
- Decisions and constraints, with links to their canonical sources.
- Changed files and concise descriptions.
- Checks run and their exact outcomes; label unverified claims.
- Remaining actions, dependencies, and blockers.
- Git branch, commit, and any relevant uncommitted changes.

Keep stable project behavior in its authoritative specification or README; use a handoff for task state and navigation, not as a second source of truth. On completion, update canonical documentation and mark the handoff complete if it remains useful.

Never put credentials, cookies, session contents, customer contact details, or raw private logs in handoff notes. Link to safe repository paths instead of copying large content.

## Delegate between agents

Give the receiving agent a bounded objective, permitted scope, relevant decisions, and a checkable completion criterion. On return, verify the result, update canonical documentation when needed, and record only unresolved work in the handoff.
