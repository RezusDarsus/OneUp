# ADR-002: Batched Leaderboard Scoring & Concurrency-Safe Occurrence Materialization

## Status
Accepted (implemented)

## Context
1. `buildLeaderboard()` previously invoked `buildScoreInput()` per active participant inside `Promise.all()`, producing $1 + N$ unbounded completion queries plus 4 redundant `scoreRange()` traversals per participant.
2. `ensureOccurrences()` previously read every historical `TaskOccurrence` row for all participants without a `dueDate` filter and called `createMany()` without `skipDuplicates: true`, causing `P2002` unique-constraint failures under concurrent reads.

## Decision
- Bound `ensureOccurrences()` reads to `[minDue, maxDue]` and insert with `createMany({ data: missing, skipDuplicates: true })`.
- Fetch all completed occurrences for active participants in one batched query scoped to `[goal.startDate, today]` backed by `@@index([participantId, status, dueDate])`, then compute all four leaderboard metrics in one in-memory pass (`summarizeParticipant`).

## Consequences
- Leaderboard database queries drop from $O(N)$ to $O(1)$ independent of participant count.
- Concurrent reads on a new day or fresh challenge join are idempotent and race-free.
