# ADR-003: Unified Same-Origin Integration of OneUp and StudyOS

## Status
Accepted (implemented)

## Context
OneUp (TypeScript / Fastify / Prisma / React) owns personal goals, social challenges, schedules, streaks, and notifications. StudyOS (Java 21 / Spring Boot 3.4 / PostgreSQL + pgvector) owns course material ingestion, hybrid FTS+vector RAG, mastery modeling, and adaptive tutoring. Previously, StudyOS lived in `studyos/` with zero wiring from OneUp and an incompatible `java.util.UUID` contract against OneUp's Prisma `cuid()` IDs.

## Decision
- Mount StudyOS on the same origin under `/study/` (UI) and `/study-api/` (proxied to Spring Boot `:8081`) in both Vite dev and Nginx production.
- Add a fault-tolerant OneUp API bridge (`GET /api/studyos/status`, `POST /api/studyos/goals/:goalId/activate`) that degrades gracefully when StudyOS is offline.
- Deterministically map OneUp CUID strings to canonical UUIDs on both ends (`toStudyOsUuid` in TypeScript and `GoalifyIntegrationController.parseExternalId` in Java) while keeping full backward compatibility with UUID callers.
- Surface StudyOS directly in OneUp's navigation (`/app/study`) so users manage study goals and launch their adaptive workspace in one website.

## Consequences
- Both systems operate seamlessly on one origin without CORS or third-party cookie issues.
- StudyOS remains independently deployable and testable as a Java 21 / Spring Boot service.
