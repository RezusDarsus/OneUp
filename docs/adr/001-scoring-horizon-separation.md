# ADR-001: Separate Reporting Cutoff from Weekly Quota Eligibility Horizon

## Status
Accepted (implemented)

## Context
Flexible weekly tasks (`TIMES_PER_WEEK`, e.g., "gym 3x/week") must remain optional early in the week (Monday–Thursday) and become required only when `scorableDaysLeftInWeek <= remainingQuota`. Previously, `scoringWindow()` capped `to = today`, and `scoreRange()` reused `input.to` as `lastScorableDay`. On Monday, `scorableDaysLeftInWeek` evaluated to `1 <= 3`, marking Monday required (0%), breaking prior-week streaks on Tuesday, depressing Average scores on Tue–Wed, and triggering false 20:30 evening reminders before retroactively flipping Monday back to neutral on Thursday.

## Decision
Separate `ParticipantScoreInput.to` (reporting cutoff: `min(today, leftOn, deadline)`) from `ParticipantScoreInput.eligibilityEnd` (participant's true last eligible day: `min(leftOn, deadline)` or `null` for ongoing goals). Pre-bucket completions by ISO week start in `completionIndex()` for $O(1)$ per-day quota lookups and compute daily, average, streak, and overall progress in a single `summarizeParticipant()` pass.

## Consequences
- Historical day scores are immutable as `today` advances without new user actions.
- Streak and Average leaderboards stay monotonic and consistent with daily notifications.
- Legacy unit tests that omit `eligibilityEnd` remain backward-compatible.
