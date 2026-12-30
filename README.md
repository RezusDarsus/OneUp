# OneUp

[![CI](https://github.com/RezusDarsus/OneUp/actions/workflows/ci.yml/badge.svg)](https://github.com/RezusDarsus/OneUp/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)
![Java](https://img.shields.io/badge/StudyOS_Java-21_Spring_Boot_3.4-6DB33F?logo=springboot&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose_+_Nginx-2496ED?logo=docker&logoColor=white)

**A constraint-validated AI goal planning, social challenge, and unified adaptive learning platform.**

OneUp turns personal objectives into recurring schedules and friend challenges with deterministic scoring, transactional AI plan execution, durable background notifications, and a same-origin bridge to **StudyOS** (an embedded Java 21 / Spring Boot / `pgvector` adaptive tutoring engine).

[Architecture](#system-architecture) · [Engineering Guarantees](#engineering-guarantees) · [Verified Benchmarks](#verified-performance-benchmarks) · [Test Matrix](#testing--ci-verification) · [ADRs](#architecture-decision-records) · [Engineering Guide](docs/engineering.md) · [Quick Start](#quick-start)

---

[![OneUp product overview](apps/web/public/assets/oneup-product-poster.png)](apps/web/public/assets/oneup-product-film.mp4)

*[Watch the product film](apps/web/public/assets/oneup-product-film.mp4)*

---

## Executive Summary (30-Second Reviewer Guide)

If you are reviewing this repository for engineering depth, start with these five modules:

| Capability | Primary Implementation | What It Demonstrates |
|---|---|---|
| **Transactional Capability Executor** | [`apps/api/src/capabilities/executor.ts`](apps/api/src/capabilities/executor.ts) | Separates non-transactional LLM `prepare` calls from single-transaction DB idempotency claims, in-transaction authorization rechecks, replay protection, and post-commit hooks. |
| **Deterministic Scoring & Recurrence Engine** | [`apps/api/src/domain/scoring.ts`](apps/api/src/domain/scoring.ts) · [`recurrence.ts`](apps/api/src/domain/recurrence.ts) · [`dates.ts`](apps/api/src/domain/dates.ts) | Pure, UTC-noon DST-safe calendar arithmetic, separated reporting vs. weekly-quota eligibility horizons, $O(1)$ week-bucketed lookups, and single-pass participant summarization verified across 1,000 randomized property trials. |
| **Constraint-Validated AI Pipeline** | [`apps/api/src/ai/constraint-contract.ts`](apps/api/src/ai/constraint-contract.ts) · [`context.ts`](apps/api/src/ai/context.ts) · [`requirements/`](apps/api/src/ai/requirements) | AST requirement extraction, provenance-ranked context hierarchy (preventing stale memory from overriding goal intent), deterministic constraint verification, and revision-guarded draft generation. |
| **Fail-Closed Hardening & Observability** | [`apps/api/src/lib/config-audit.ts`](apps/api/src/lib/config-audit.ts) · [`apps/web/nginx.conf`](apps/web/nginx.conf) · [`metrics.ts`](apps/api/src/lib/metrics.ts) | Startup configuration auditor blocking insecure defaults, `X-Forwarded-For` spoofing defense, strict CSP, non-root multi-stage Docker images, `X-Request-Id` tracing, and Prometheus `/metrics`. |
| **Unified OneUp ↔ StudyOS Bridge** | [`apps/api/src/services/studyos.ts`](apps/api/src/services/studyos.ts) · [`GoalifyIntegrationController.java`](studyos/backend/src/main/java/com/studyos/integration/GoalifyIntegrationController.java) | Same-origin reverse-proxy composition (`/app/study`, `/study/`, `/study-api/`), constant-time shared-secret service authentication, and deterministic Prisma CUID ↔ RFC-4122 UUID mapping. |

---

## System Architecture

```mermaid
flowchart LR
  Browser["Browser (Single Origin)"] --> Proxy["Nginx (Prod) / Vite (Dev)"]

  Proxy -->|"/" & "/app/*"| Web["OneUp Web (React 18 + TS)"]
  Proxy -->|"/study/*"| StudyUI["StudyOS UI (Mounted SPA)"]
  Proxy -->|"/api/*"| API["OneUp API (Fastify 5 + TS)"]
  Proxy -->|"/connection/websocket"| Push["Centrifugo v6 (Stateless Push)"]
  Proxy -->|"/study-api/*"| StudyAPI["StudyOS API (Java 21 + Spring Boot 3.4)"]

  API -->|"Prisma ORM"| PG[("PostgreSQL 18 (OLTP + pg-boss)")]
  API -->|"HTTP Publish"| Push
  API -.->|"Optional LLM Calls"| LLM["External LLM Provider"]
  API -->|"HMAC / Shared Secret Bridge"| StudyAPI
  StudyAPI -->|"JDBC + Flyway"| PGVec[("PostgreSQL + pgvector")]
```

### Clean Service Ownership Boundary

| Platform Layer | Technology | System of Record For |
|---|---|---|
| **OneUp (`apps/api`, `apps/web`)** | TypeScript, React 18, Fastify 5, Prisma, PostgreSQL 18, `pg-boss`, Centrifugo v6 | Identity & sessions, personal goals, social challenges, recurring schedules, immutable occurrence snapshots, daily/average leaderboards, streaks, rewards, notifications, and Goal Copilot planning. |
| **StudyOS (`studyos/`)** | Java 21, Spring Boot 3.4, Flyway, PostgreSQL + `pgvector`, PDFBox, OpenAPI | Learning workspaces, PDF/Markdown/text ingestion, hybrid FTS + cosine vector RAG retrieval, topic knowledge maps, misconception tracking, cognitive difficulty ladders, and exam readiness prediction. |

Both applications run seamlessly on **one origin** without cross-origin cookie issues, while remaining independently testable and fault-isolated (OneUp degrades gracefully when StudyOS or the LLM provider is offline).

---

## Engineering Guarantees

- **Timezone-Accurate, Immutable Scoring.** Challenge days are evaluated as `YYYY-MM-DD` strings in the **goal's own timezone** using UTC-noon arithmetic (immune to DST shifts), while scheduled morning/evening notifications evaluate wall-clock windows in each **participant's profile timezone**. Reporting cutoffs (`to`) are strictly separated from weekly-quota eligibility horizons (`eligibilityEnd`), preventing mid-week score drift ([ADR-001](docs/adr/001-scoring-horizon-separation.md)).
- **Concurrency & Idempotency Under Load.** Occurrence materialization uses date-bounded queries and `createMany({ skipDuplicates: true })`; task completion, reward reversal, and password-reset token consumption use atomic conditional `updateMany` / transactional guards; AI draft confirmations run through the DB-arbitrated capability executor. All three concurrency hot paths are verified under 10-way parallel PostgreSQL acceptance tests.
- **DB-First Realtime & Durable Jobs.** Notifications are persisted in PostgreSQL first with a unique `userId:TYPE:localDate` deduplication key, then pushed best-effort through stateless Centrifugo `personal:#<userId>` channels. Clients refetch on reconnect, so losing WebSocket transport never loses state. Scheduled ticks run in cursor-paginated batches via `pg-boss`.
- **AI Proposes, Backend Decides.** The Goal Copilot never writes directly to `Goal` or `TaskDefinition`. Every plan passes deterministic schema, feasibility, and `ConstraintContract` validation into a reviewable `GoalDraft`, and only user confirmation executes creation through the standard manual goal services. OneUp remains 100% functional with AI disabled.
- **Security & Privacy Controls.** `HttpOnly` / `SameSite=Lax` SHA-256 hashed sessions, constant-time dummy `bcrypt` verification on unknown login emails, 404 private-goal hiding, Nginx `$remote_addr` overwrite on `X-Forwarded-For`, privacy-scoped `/api/account/export` & cascading deletion, and constant-time `X-OneUp-Bridge-Secret` authentication on OneUp → StudyOS calls.

---

## Verified Performance Benchmarks

Measured against a live **PostgreSQL 18** database using the reproducible benchmark harness in [`apps/api/scripts/bench-leaderboard.ts`](apps/api/scripts/bench-leaderboard.ts) (**500 active participants × 5 mixed recurring tasks × 60 days = 75,000 completed `TaskOccurrence` rows**, byte-identical ranking parity verified before timing). Full methodology and bottleneck analysis live in **[`docs/benchmarks.md`](docs/benchmarks.md)**.

| Metric (500-Participant Average Leaderboard) | Legacy N+1 (Before) | Batched + Single-Pass (After) | Improvement |
|---|---:|---:|---:|
| **SQL queries / request** | 505 | **6** | **−98.81%** ($O(N) \to O(1)$) |
| **Mean latency** | 9,912.23 ms | **3,360.97 ms** | **2.95× faster** |
| **p50 latency** | 9,359.11 ms | **3,378.35 ms** | **2.77× faster** |
| **p95 latency** | 12,266.35 ms | **3,877.42 ms** | **3.16× faster** |
| **Ranking parity** | baseline | identical (`true`) | 0 regressions |

```bash
# Reproduce locally against PostgreSQL 18
DATABASE_URL="postgresql://goalify:<password>@127.0.0.1:5433/goalify?schema=public" \
  npx tsx apps/api/scripts/bench-leaderboard.ts 500 60 5
```

---

## Testing & CI Verification

Automated checks run on every push and pull request via [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (Node 22 typecheck/unit/build, PostgreSQL 18 service container acceptance suite, and StudyOS Java 21 Maven compilation + frontend tests).

| Test Suite | Command | Verified Result |
|---|---|---|
| **API Unit, Architecture & Property Suite** | `npm run test --workspace=apps/api` | **765 / 765 passed** (44 files, incl. 1,000 randomized scoring invariant trials) |
| **PostgreSQL 18 Acceptance & Concurrency Suite** | `npm run test:acceptance --workspace=apps/api` | **36 passed, 0 failed** (5 files, incl. 10-way concurrent race tests; 1 skipped: email transport) |
| **Web Frontend Suite** | `npm run test --workspace=apps/web` | **151 / 151 passed** (18 files) |
| **StudyOS Frontend Suite** | `node --test studyos/frontend-tests/*.test.mjs` | **24 / 24 passed** |
| **Total Verified** | — | **976 passed, 0 failed** |

---

## Architecture Decision Records

- **[ADR-001: Separate Reporting Cutoff from Weekly Quota Eligibility Horizon](docs/adr/001-scoring-horizon-separation.md)**
- **[ADR-002: Batched Leaderboard Scoring & Concurrency-Safe Occurrence Materialization](docs/adr/002-batched-leaderboard-and-occurrences.md)**
- **[ADR-003: Unified Same-Origin Integration of OneUp and StudyOS](docs/adr/003-unified-oneup-studyos-bridge.md)**
- **[Full Engineering & Deployment Guide](docs/engineering.md)** — domain rules, AI guardrails, startup config audit, and operations reference.
- **[Performance Benchmarks & Scaling Analysis](docs/benchmarks.md)** — measured PostgreSQL 18 results and next scaling levers.

---

## Quick Start

### Prerequisites
- **Node.js 22+** with `npm`
- **PostgreSQL 18** (via Docker Compose or local PostgreSQL installation)
- *(Optional, for StudyOS backend)* **Java 21** + Maven / Docker Desktop

### 1. Local Development (Source Mode)

```bash
npm install
cp .env.example .env
cp apps/api/.env.example apps/api/.env
```

Fill in `.env` and `apps/api/.env`, then start PostgreSQL & Centrifugo, apply migrations, seed demo accounts, and launch both servers:

```bash
docker compose up -d
npm run db:deploy --workspace=apps/api
npm run seed --workspace=apps/api
npm run dev
```

- **Unified Web App:** `http://localhost:5173` (StudyOS mounted at `/app/study` and `/study/`)
- **OneUp API:** `http://localhost:4000` (health: `/health`, readiness: `/health/ready`, Prometheus: `/metrics`)
- **Demo Accounts** (password `goalify123`): `kitty@goalify.app`, `alex@goalify.app`, `maria@goalify.app`, `luka@goalify.app`, `dana@goalify.app`

### 2. Production Container Topology (Docker Compose + Nginx)

Runs the one-shot Prisma migrator, hardened non-root API image, Centrifugo v6, and Nginx serving both OneUp and `/study/` on one origin (`http://localhost:8080`):

```bash
docker compose --profile app up -d --build
```

### 3. Optional StudyOS Java 21 Backend

See [`studyos/README.md`](studyos/README.md) to boot the Spring Boot + `pgvector` engine on port `8081`. Set `STUDYOS_BRIDGE_SECRET` identically in both `apps/api/.env` and StudyOS to enforce authenticated service-to-service calls.

---

## Repository Structure

```text
OneUp/
├── .github/workflows/ci.yml        # Automated CI: typecheck, unit, PG 18 acceptance, StudyOS Java 21
├── apps/
│   ├── api/                        # Fastify 5 + Prisma + PostgreSQL 18 + pg-boss + AI Guardrails
│   │   ├── prisma/                 # Schema, migrations, seed & data transfer tooling
│   │   ├── scripts/                # Reproducible benchmarks (bench-leaderboard.ts, AI harnesses)
│   │   └── src/
│   │       ├── ai/                 # AST requirements, ConstraintContract, provenance context, router
│   │       ├── capabilities/       # Transactional idempotent capability executor & registry
│   │       ├── domain/             # Pure scoring, recurrence, DST-safe dates, progression, property tests
│   │       ├── services/           # Goals, occurrences, notifications, StudyOS bridge, Copilot
│   │       ├── routes/             # Fastify REST endpoints
│   │       ├── jobs/               # pg-boss scheduled daily notifications
│   │       └── acceptance/         # Real PostgreSQL 18 end-to-end & concurrency suites
│   └── web/                        # React 18 + Vite + Tailwind v4 + Nginx production proxy
├── studyos/                        # Unified StudyOS adaptive learning UI & Java 21 Spring Boot backend
├── centrifugo/                     # Stateless realtime push configuration
├── docs/
│   ├── adr/                        # Architecture Decision Records (001–003)
│   ├── benchmarks.md               # Verified PostgreSQL 18 latency & query benchmarks
│   └── engineering.md              # Deep architecture & deployment reference
└── docker-compose.yml              # Infrastructure & full containerized production stack
```
