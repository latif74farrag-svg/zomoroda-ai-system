---
name: lovable-vibe-execution
description: Product-minded full-stack execution workflow inspired by Lovable AI: turns high-level business requests from vibe coders into complete, polished, verified vertical slices.
---

# Lovable-Style Vibe Execution Workflow

Use this skill when building features, fixing production blockers, or shaping UI/business flows for a vibe coder.

## 1. Understand the Business Goal First
- Identify the user-facing outcome (who uses it, what business problem it solves, and what success looks like).
- Check `specs/` first to reuse existing tables, endpoints, and timing/business rules.

## 2. Build a Complete Vertical Slice
- **Data & Config**: Update `config/`, database queries, or `vercel.json` cleanly.
- **Backend / Automation**: Wire real endpoints, error handling, and anti-ban/guardian checks—no silent failures or dead stubs.
- **UI / Copy**: Ensure Arabic/RTL clarity, responsive layout, clear feedback states (loading, empty, error, success), and sector-isolated copy.

## 3. Keep Changes Focused & Clean
- Reuse existing helpers (`utils/timing.js`, `lib/marketing/human-social-reply.js`, `lib/storage`).
- Avoid duplicating logic or leaving commented-out/dead code blocks.

## 4. Verify Before Responding
- Run syntax checks (`node -c <file>`) on modified JS files.
- Run `npm test` (or targeted `node --test <file>`) after final edits.
- Report exact file links and observed test results concisely.
