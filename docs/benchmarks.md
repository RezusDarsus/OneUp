# OneUp Performance Benchmarks

All measurements below were collected against a live local **PostgreSQL 18** instance using the reproducible harness in [bench-leaderboard.ts](../apps/api/scripts/bench-leaderboard.ts). Both code paths were verified to return **byte-identical ranked leaderboard output** (`parityVerified: true`) before timing.

## 1. Leaderboard Query Batching & Single-Pass Scoring

### Workload
- **Challenge size:** 500 active participants, 5 mixed recurring tasks (`EVERY_DAY`, `TIMES_PER_WEEK`, `SPECIFIC_WEEKDAYS`)
- **History depth:** 60 days (**75,000 completed `TaskOccurrence` rows**)
- **Methodology:** 1 warmup + parity check, followed by 5 timed iterations per strategy with Prisma query-event counting enabled.

### Measured Results (Before vs. After)

| Metric | Legacy N+1 (Before) | Batched + Single-Pass (After) | Improvement |
|---|---:|---:|---:|
| **SQL queries / request** | **505** | **6** | **−98.81%** ($O(N) \to O(1)$) |
| **Mean latency** | 9,912.23 ms | **3,360.97 ms** | **2.95× faster** |
| **p50 latency** | 9,359.11 ms | **3,378.35 ms** | **2.77× faster** |
| **p95 latency** | 12,266.35 ms | **3,877.42 ms** | **3.16× faster** |
| **Ranking parity** | baseline | identical (`true`) | 0 regressions |

### Honest Analysis of the Remaining 3.3s Tail
Eliminating the N+1 query pattern removed 499 database round-trips per leaderboard view and cut p95 latency by **3.16×**. The remaining ~3.3s at 500 participants × 60 days is dominated by:
1. Fetching and deserializing 75,000 historical `TaskOccurrence` rows from PostgreSQL over the wire.
2. Re-evaluating 500 × 60 × 5 = 150,000 day-task schedule checks in JavaScript on every request.

**Next scaling lever (for >1,000-participant public challenges):** Persist immutable `ParticipantDailyScore` summary rows once a calendar week closes, so leaderboard reads only compute the current open week (~7 days instead of 60–365 days).

### Reproduce Locally
```bash
DATABASE_URL="postgresql://goalify:<password>@127.0.0.1:5433/goalify?schema=public" \
  npx tsx apps/api/scripts/bench-leaderboard.ts 500 60 5
```

## 2. Verified Automated Test Coverage (Latest Run)

| Suite | Scope | Result |
|---|---|---|
| API Unit & Property Suite (`npm run test --workspace=apps/api`) | 44 files including 1,000 randomized scoring invariant trials ([scoring-properties.test.ts](../apps/api/src/domain/scoring-properties.test.ts)) | **765 / 765 passed** |
| PostgreSQL 18 Acceptance Suite (`npm run test:acceptance --workspace=apps/api`) | 5 files including 10-way concurrent `ensureOccurrences`, task completion, and password-reset tests ([concurrency.acceptance.ts](../apps/api/src/acceptance/concurrency.acceptance.ts)) | **36 passed, 0 failed** *(1 skipped: email transport out of scope)* |
| Web Frontend Suite (`npm run test --workspace=apps/web`) | 18 component & hook test files | **151 / 151 passed** |
| StudyOS Frontend Suite (`node --test studyos/frontend-tests/*.test.mjs`) | State, UI, and feature tests | **24 / 24 passed** |
| **Total Verified** | **67 test files** | **976 passed, 0 failed** |
