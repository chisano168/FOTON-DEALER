# Acceptance Checklist

Status as of **2026-12-15**. ✅ = covered by an automated test (`npm test`, 63 tests against real PostgreSQL), 🔍 = verified manually in a running instance, ⚠️ = known limitation.

## Strict rules from the brief

| # | Rule | Evidence |
|---|---|---|
| 1–3 | No fake dashboard, no hard-coded KPIs, no mock data as real data | ✅ `reports.test.ts`: API snapshot equals the report dataset. 🔍 All KPIs come from `computeSnapshot()`. Training data is only loaded by `db:demo` and is labelled DEMO / ข้อมูลฝึกอบรม |
| 4–5 | No decorative buttons or placeholder workflows | 🔍 Every page and button was exercised in the browser (dealer, regional and admin roles, light and dark). No stub components remain |
| 6 | No cross-dealer exposure | ✅ `isolation.test.ts` (10 tests incl. RLS with app filters bypassed, attachments, reports, search) |
| 7 | No frontend-only authorization | ✅ `auth.test.ts`, `isolation.test.ts`, `workflow.test.ts`: technicians cannot cancel, viewers cannot write, injected `dealerId` is ignored |
| 8–9 | FOTON RO never invented; separate from Dealer PO | ✅ `parts.test.ts` |
| 10 | Aging never resets | ✅ `workflow.test.ts` "Vehicle aging clock" (status change, transfer, technician change, DB-level guard) |
| 11 | Reading/acknowledging ≠ resolving | ✅ `alerts.test.ts` |
| 12 | Historically accurate reports | ✅ `reports.test.ts` "historical reports use the state at that date" |
| 13 | No paid services | 🔍 Dependencies are open source; no external API keys |
| 14 | Dealers need only a browser | 🔍 |
| 15 | Nothing claimed without tests | This document |

## Authentication and security

| Item | Evidence |
|---|---|
| Dealer code + PIN + username + password; PIN alone never authenticates | ✅ `auth.test.ts` |
| No account enumeration in login errors | ✅ |
| Argon2id for PINs and passwords; lockout | ✅ |
| CSRF required; logout revokes session; suspension revokes access | ✅ |
| Temporary password blocks the API until changed | ✅ |
| Audit log append-only, without secrets | ✅ `ops-security.test.ts` |
| Upload content sniffing, dealer-isolated downloads | ✅ `ops-security.test.ts` |

## Workshop workflow

| Item | Evidence |
|---|---|
| Unique job number; one open job per vehicle; drafts | ✅ `workflow.test.ts` |
| Controlled transitions, QC gate, authorized override with justification | ✅ |
| Cancellation needs a reason | ✅ |
| Aging alert on day 7 (not 6 or 8), no duplicates, escalation at 14/30 | ✅ `alerts.test.ts` |
| Missing delay reason / ETA alerts clear when recorded | ✅ |
| Auto-resolve on delivery | ✅ |
| Multiple ROs, partial deliveries, lead time from actual dates, overdue alerts | ✅ `parts.test.ts` |
| Follow-ups day 3/6/9/12/15/30, no-answer retry, complaint escalation | ✅ `followup-repeat.test.ts` |
| Repeat-repair candidate requires human confirmation | ✅ |
| Management actions: comment required to complete | ✅ `ops-security.test.ts` |

## Reports and briefing

| Item | Evidence |
|---|---|
| PDF, XLSX (12 sheets), CSV generated from the same dataset | ✅ `reports.test.ts` |
| New / updated / completed / delivered / open / carried-forward separated | ✅ |
| Rule-based briefing with traceable job references | ✅ |

## Official FOTON Vehicle Model Master

| Item | Evidence |
|---|---|
| Same-origin links only; no invented values | ✅ `catalog.test.ts` |
| Structured product data parsed; placeholder text ignored | ✅ + 🔍 live run on 2026-12-15: 26 models from 8 official categories, ICE/EV detected, no placeholders |
| Preview → approval → apply; nothing changes before approval | ✅ |
| Renames kept as aliases; missing models deactivated, never deleted | ✅ |
| Re-sync of an unchanged site reports no changes | ✅ + 🔍 live: 26 unchanged |
| Site unavailable → run fails, catalog kept | ✅ |
| robots.txt respected | ✅ (the site currently has no robots.txt) |
| Manual transcription restricted to the official origin | ✅ |
| "Model not listed" → Pending review → map/promote; CUSTOM reported separately; aggregates after mapping | ✅ |
| Model analytics dealer-isolated | ✅ |

## Backup and restore

| Item | Evidence |
|---|---|
| Database backup includes every dealer's rows under forced RLS | ✅ `backup.test.ts` |
| Restore verified | 🔍 `scripts/restore-test.sh`: PASS on 2026-12-15 (45 tables, row counts equal, RLS intact) |

## Known limitations

- ⚠️ **Offline mode** is limited to the app shell. Operational data is never cached, by design, so a disconnected device shows no stale data and cannot record new data while offline.
- ⚠️ **Free remote access** (e.g. Cloudflare Quick Tunnel) has no uptime guarantee and a changing address. See DEPLOYMENT.md.
- ⚠️ The official website's markup may change. The sync then fails or previews fewer models, and the existing catalog stays in use until an admin reviews it.
- ⚠️ Production restore tests must be repeated by the operator on the production server. The result above is from the development environment.
