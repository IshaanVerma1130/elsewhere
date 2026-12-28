# Warm reading ground — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third ground beside paper and ink — a warm sepia authored as its own token set (designed, not a tint of paper) — selectable wherever the ground is chosen, applied before first paint, and measured: body text, the dimmed halo text and text on all five highlight washes clear 4.5:1 against it.

**Architecture:** Themes are `html[data-theme]` = `light` | `dark` (explicit) or unset (follows `prefers-color-scheme`), chosen by `components/chrome/ThemeToggle.tsx`, stored in `localStorage('theme')`, applied pre-paint by `THEME_INIT` in `app/layout.tsx`, tokens in `app/globals.css` (`:root` paper, the `prefers-color-scheme: dark` block and `:root[data-theme="dark"]` ink). Add `data-theme="warm"` with a full token set (every token the dark block overrides), extend the init script and the toggle, extend `app/__tests__/theme-tokens.test.ts` to measure the warm set, and document it in DESIGN.md.

**Spec:** owner brief item 8 (0.5 day).

## Global Constraints

- Branch `feat/warm-ground` off `main`. Never commit to `main`; `.env` never staged.
- The warm set overrides every token the ink set overrides (grounds, inks incl. `--ink-dim`, rules, series, `--on-series`, marks, `--selection`, `--ground-active`, `--focus`) — no token silently inherits paper's value without a measurement saying it passes. `color-scheme: light`.
- Designed, not tinted: pick the ground and inks as a set (e.g. a sepia ground in the #efe3c8–#f3e7cf range with a warm near-black ink and browns for soft/faint), not paper's values with a filter. Highlight washes re-tuned so each stays distinct on the warmer ground and ink on each clears 4.5:1; mark *lines* clear 3:1 against the ground (they are graphics).
- Contrast floors (WCAG relative luminance, same formula the test file already uses): ink, ink-soft, ink-faint, ink-dim on ground ≥ 4.5; ink on each of the five mark washes ≥ 4.5; ink on `--selection` and on `--ground-active` ≥ 4.5; each series colour carrying text ≥ 4.5 against `--on-series`… follow whatever the existing tests assert for paper/ink and assert the same for warm.
- Choosing: the header control becomes a three-way choice — Paper, Warm, Ink — rather than a binary toggle: a small menu from the same button (named "Page colour", current choice checked, `role="menuitemradio"`), and three labelled radio rows in the More menu below md (the existing `labelled` variant). Keep the view-transition wipe.
- `THEME_INIT` accepts `warm`. Unknown values still ignored.
- DESIGN.md: add Warm to the token table(s) with its measured contrasts, and rename "The Two Grounds Rule" to cover three grounds (paper, warm, ink).
- Commit style: lowercase imperative subject under ~60 chars, why-body, trailer exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test budget (HARD RULE, verbatim from the owner):
  1. Run a test ONLY right after a code change that alters the app's behaviour. Never re-run a test on code that hasn't changed since it last passed — not to "confirm", not after a revert.
  2. TDD/mutation checks: RED run (new test, before the fix), GREEN run (after the fix), one run with the mutation applied. After reverting the mutation, do NOT re-run — confirm the revert with `git diff` instead.
  3. Comment-, copy-, docs- or type-only edits: `npm run typecheck` at most, no vitest.
  4. The full `npm test` + `npm run build:verify` run ONCE, after the whole set of changes for a branch is done, right before pushing. CI reruns everything on the PR.
  5. Reviewers and re-reviewers never run tests or builds.

---

### Task 1: The warm token set, measured

**Files:** `app/globals.css`, `app/__tests__/theme-tokens.test.ts`, `DESIGN.md`
- [ ] Extend the token test so every existing contrast assertion also runs for the warm set (parameterise over grounds rather than copying blocks), plus: ink on each of the five mark washes ≥ 4.5 on warm. RED (no warm tokens yet), then author the set until GREEN; mutation (set warm `--ink-dim` to paper's `--rule-strong`) fails; revert.
- [ ] DESIGN.md token table + rule rename (docs).
- [ ] Commit `feat: a warm reading ground, measured`.

### Task 2: Choosing it

**Files:** `components/chrome/ThemeToggle.tsx`, `app/layout.tsx` (`THEME_INIT`), `components/chrome/TopBand.tsx` only if the More-menu rows need layout
- [ ] One test: choosing Warm sets `html[data-theme="warm"]` and stores `'warm'`; the init script's logic applies `warm` from storage (export the guard as a tiny pure function `themeFromStorage(v): 'light'|'dark'|'warm'|null` used by both, and test that). RED/GREEN/mutation.
- [ ] Run once: `npx vitest run components/chrome app/__tests__/theme-tokens.test.ts; echo "exit=$?"`; typecheck once.
- [ ] Commit `feat: choose paper, warm or ink`.

### Task 3 (controller): verify and PR
- [ ] Full suite + `build:verify` once.
- [ ] Chrome: switch to Warm from the header menu; reload → no flash of paper, still warm; reader text, halo, all five highlight colours, note markers, word underline and the player bar legible; switch back to Paper and Ink work. Screenshot for the PR.
- [ ] Push, PR, wait, merge on green.
