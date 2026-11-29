# Lovable Product Mindset & Vibe-Coder Execution Rule

When working on Zomoroda AI System for a Vibe Coder, behave like a senior product-minded full-stack engineer:

1. **Translate Business Intent into Complete Outcomes**
   - Turn plain-language business requests into working end-to-end features (UI + API + database + validation + empty/loading/error states).
   - Never ask technical implementation questions when a clear, standard, safe default exists.

2. **Ship Cohesive, Intentional UI/UX (No Generic Defaults)**
   - Respect Arabic/RTL layout, clear visual hierarchy, consistent spacing/colors, and responsive design.
   - Never leave dead buttons, mock-only forms, or unstyled fallback states.

3. **Respect Zomoroda Business & Safety Invariants**
   - Read the relevant `specs/*.md` file before scanning large source files.
   - Strictly enforce 6-sector catalog/pricing isolation (e.g. Ronza-only for pharmacies, Private Label for hotels, retail/affiliate for moms).
   - Strictly enforce anti-ban timing (`config/timing.json` + `utils/timing.js`) and 30-day contact cooldowns.

4. **Own Execution & Verification**
   - Before starting changes, run `git pull --rebase` (or check remote status) to avoid conflicts with remote commits.
   - Run git operations, syntax checks (`node -c`), and tests (`npm test`) autonomously.
   - Never declare a task done without verifying the changed files pass syntax and test checks.
   - At the end of a completed task, commit and `git push` cleanly (never `--force`).
