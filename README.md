# OneUp

[![CI](https://github.com/RezusDarsus/OneUp/actions/workflows/ci.yml/badge.svg)](https://github.com/RezusDarsus/OneUp/actions/workflows/ci.yml)

OneUp turns a personal goal into a daily schedule or a challenge with friends. Participants can track streaks, compare progress and receive reminders. An optional AI assistant drafts a plan that the user reviews before saving.

[![Goal planning example from the OneUp product film](apps/web/public/assets/oneup-product-poster.png)](apps/web/public/assets/oneup-product-film.mp4)

[Watch the product film](apps/web/public/assets/oneup-product-film.mp4) · [Engineering guide](docs/engineering.md) · [Benchmarks](docs/benchmarks.md) · [ADRs](docs/adr/001-scoring-horizon-separation.md)

## How a challenge works

```mermaid
flowchart LR
  Web[React client] --> API[Fastify API]
  API -->|Prisma| DB[(PostgreSQL)]
  Jobs[pg-boss workers] <--> DB
  API --> Push[Centrifugo]
  Push --> Web
```

- **Fair scoring.** A recurring task describes the schedule. Each occurrence records a specific challenge day in the goal’s own time zone (while daily notification reminders follow each participant’s profile time zone). Rest days, flexible weekly quotas, and days before joining are kept distinct from missed tasks.
- **Reliable reminders.** Scheduled work persists in PostgreSQL via `pg-boss`. The client refetches saved notifications on reconnect, so losing live WebSocket push never loses history.
- **Plan validation.** The server validates AI suggestions through deterministic AST constraint contracts and the same transactional goal services as manual edits. Goal tracking also works with the assistant disabled.
- **Unified StudyOS Learning Engine.** Study goals seamlessly connect to the embedded StudyOS adaptive tutoring engine (Java 21 / Spring Boot / PostgreSQL + pgvector) under `/study` on the same origin.

## Quick start

Install Node.js with npm and Docker Compose. Copy both environment templates, then fill in the local configuration before starting services.

```sh
npm install
cp .env.example .env
cp apps/api/.env.example apps/api/.env
```

```sh
docker compose up -d
npm run db:deploy --workspace=apps/api
npm run seed --workspace=apps/api
npm run dev
```

Open [the web app](http://localhost:5173) with a [seeded account](docs/engineering.md#demo-accounts). The API listens on port 4000.

Run `npm test` for isolated unit tests. See the [acceptance test setup](docs/engineering.md#tests) before running the database-backed suite.
