# Architecture

## Overview

```
┌──────────────────────── Browser (React SPA, PWA shell) ────────────────────────┐
│ React 19 · React Router 7 · TanStack Query · Tailwind 4 · Recharts · Lucide     │
│ Thai/English i18n · light/dark · reduced motion · service worker (shell only)  │
└───────────────▲───────────────────────────────────────────────────────────────┘
                │ HTTPS (same origin) · HttpOnly session cookie · x-csrf-token
┌───────────────┴──────────── Node.js (Express 5, TypeScript) ───────────────────┐
│ helmet CSP · rate limits · zod validation · /api/v1 versioned REST             │
│ auth/context → session → user, role, permitted dealer scope                    │
│ routes → services (jobs, alerts, analytics, briefing, followups, repeat,       │
│          catalog, backup, settings) → reports (PDF / XLSX / CSV)               │
│ node-cron scheduler (Asia/Bangkok)                                             │
└───────────────┬───────────────────────────────────────────────────────────────┘
                │ Prisma 6 (one transaction per request scope)
┌───────────────┴─────────────────── PostgreSQL 16 ──────────────────────────────┐
│ FORCE ROW LEVEL SECURITY on all dealer-scoped tables · append-only audit_logs  │
│ immutable receivedAt (aging clock) · migrations in server/prisma/migrations    │
└────────────────────────────────────────────────────────────────────────────────┘
Local disk: STORAGE_DIR (attachments, reports) · BACKUP_DIR (pg_dump, tar.gz)
```

A single process serves the built SPA (`web/dist`) and the API on one port. There are no external runtime dependencies other than PostgreSQL.

## Repository layout

```
server/
  prisma/schema.prisma, migrations/   data model, RLS policies, triggers
  prisma/seed.ts, demo.ts             reference data, first admin · DEMO training data
  src/app.ts, index.ts, scheduler.ts  HTTP app, startup, scheduled jobs
  src/auth/                           sessions, Argon2id, permission matrix, request context
  src/routes/                         auth, admin, master, jobs, parts, operations,
                                      analytics, reports, catalog, system
  src/services/                       business logic (see below)
  src/reports/                        PDF/XLSX/CSV renderers and labels
  test/                               Vitest + Supertest integration tests (real PostgreSQL)
web/
  src/pages/                          screens (dealer, regional, admin)
  src/components/                     Shell, UI kit, charts, pickers, filters
  src/lib/                            API client, i18n, auth, formatting
scripts/restore-test.sh               backup restore verification
docs/                                 this documentation
```

## Security model

| Layer | Mechanism |
|---|---|
| Authentication | Dealer login = dealer code + 6-digit PIN + username + password. Regional login = username + password. Argon2id hashes for both. Lockout after repeated failures. One generic error message (no account enumeration) |
| Session | Random token in an HttpOnly, SameSite=Lax cookie (Secure over HTTPS); only a hash is stored server-side; revoked on logout, suspension or password change |
| CSRF | Per-session token required in `x-csrf-token` for every state-changing request |
| Authorization | Role → permission matrix (`role_permissions`, editable), checked by `requirePerm()` on every route. Temporary passwords block all routes until changed |
| Tenant isolation | The dealer scope is derived **only** from the session, never from the request body. Every query runs inside `db(ctx, …)`, which sets `app.dealer_ids` for the transaction. PostgreSQL RLS policies (`app_dealer_allowed`) filter every dealer-scoped table, so a missing application filter still cannot leak data. Cross-dealer IDs return 404 |
| System tasks | Scheduler, backups and catalog sync use `withSystem()`, which sets `app.bypass_rls=on` for that transaction only |
| Audit | `audit_logs` is append-only (a trigger rejects UPDATE/DELETE). Secrets are stripped before logging |
| Uploads | Size limit, content checked by magic bytes (not by extension), files stored outside the web root and served only through an authorized, dealer-scoped endpoint |
| HTTP | helmet with strict CSP (`script-src 'self'`), rate limits on the API and the login |

## Key domain rules and where they live

| Rule | Implementation |
|---|---|
| Aging never resets | `service_jobs.receivedAt` can be corrected only while the job is a DRAFT; after submission a DB trigger rejects any change. Aging = Bangkok calendar days from it (`lib/time.ts`) |
| Status workflow | Allowed transitions and per-role limits in `services/jobs.ts`; every change is written to `job_status_history` |
| QC gate | Delivery requires passed QC (and road test when required); an override needs a permission and a justification |
| FOTON RO ≠ Dealer PO | Separate tables (`foton_ro_references`, `dealer_purchase_orders`). RO numbers are validated and normalized, never generated |
| Lead time | Computed only from actual submitted/received dates |
| Alerts | `services/alerts.ts`: one open alert per `dedupeKey`; escalation raises `level`/priority instead of duplicating; auto-resolves when the condition clears; acknowledgement is a separate field from resolution |
| Follow-ups | Created at delivery from the configured day offsets (Asia/Bangkok); NO_ANSWER schedules a retry; unresolved complaints escalate |
| Repeat repairs | `services/repeat.ts` scores candidates (same vehicle, window, similar complaint/system); a person confirms or dismisses |
| KPIs and reports | `services/analytics.ts` `computeSnapshot()` is the single source for dashboards, the briefing and all report formats, so screen and report always agree. Historical dates are rebuilt from `job_status_history` and dated records, not from current values |
| Briefing | `services/briefing.ts`: deterministic rules over the snapshot. Each item carries `refs` (job numbers) so it can be traced. Says "insufficient information" when inputs are missing. No AI service |
| Model master | `services/catalog.ts`: crawl (robots.txt, 1.5 s delay, 80-page cap, same-origin only) → parse the embedded structured product record → diff → preview run → admin apply. Never deletes; renames become aliases; JSONB specs are compared key-order-independently. Custom models stay `CUSTOM / UNVERIFIED` until a reviewer maps or promotes them |

## Data flow: a typical request

1. `auth/context` resolves the session cookie → user, role, dealer scope (`activeDealerId`; `null` for "all assigned" regional users).
2. `requirePerm('jobs.update')` checks the matrix.
3. The route validates input with zod, then calls a service inside `db(ctx, fn)`. That opens one transaction, sets the RLS variables, and runs all queries.
4. The service writes the business change, its history row and an audit entry in the same transaction.

## Scheduler

`scheduler.ts` (node-cron, `Asia/Bangkok`): alert engine every 15 min and at 00:01; backups (default 02:15) with retention pruning; weekly catalog sync preview. Disable with `SCHEDULER_ENABLED=false` (e.g. on a second instance).

## Frontend notes

- Server state through TanStack Query; no business rules are trusted on the client. Buttons are hidden by permission only for convenience.
- i18n: `lib/i18n.tsx` holds `[th, en]` pairs; Thai is the default; the user's language is saved server-side.
- Charts: one sequential blue ramp for aging bands; status colors are reserved for state, always with an icon and label; every chart has a table view.
- PWA: `manifest.webmanifest` plus a network-first service worker that caches only the app shell. API responses are never cached, so offline mode shows no stale operational data.

## Testing

`npm test` runs Vitest integration tests against a dedicated PostgreSQL database (`TEST_DATABASE_URL`). Migrations and RLS are applied, so isolation tests exercise the real policies. See `docs/ACCEPTANCE_CHECKLIST.md` for coverage.
