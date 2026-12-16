# APEX Aftersales Platform

**Regional Aftersales Intelligence & Workshop Management for the FOTON dealer network**

A self-hosted web platform that gives a regional aftersales team one live, accurate view of every dealer workshop, and gives each dealer a simple workspace for running its own. It covers vehicle reception, repair, parts and FOTON RO tracking, quality control, delivery and customer follow-up.

Everything runs on free, open-source software, on one server you control. There are no paid services, no paid APIs and no subscriptions. Dealers only need a web browser.

---

## What it does

| Area | Highlights |
|---|---|
| **Regional Overview** | Live KPIs with drill-down, vehicle aging bands, delay root causes, a rule-based Daily Management Briefing with traceable references, a Management Action Center, and customizable dashboard widgets |
| **Dealer Workspace** | 4-step vehicle reception, job detail, a Kanban board, diagnosis, repair tasks, delay reasons, QC and road test, delivery |
| **Vehicle aging** | Counted in calendar days (Asia/Bangkok) from the original reception date; never reset. Configurable bands, alert on day 7 |
| **Parts** | FOTON RO numbers come only from FOTON and are never generated. They are kept separate from the Dealer PO. Multiple ROs per job, partial deliveries, lead time from actual dates |
| **Alerts** | Deduplicated and escalated; acknowledging is separate from resolving; auto-resolve when the cause clears |
| **Customer care** | Follow-ups scheduled automatically on days 3/6/9/12/15/30 after delivery; repeat-repair candidates confirmed by a person |
| **Reports** | Daily, weekly and monthly reports in PDF, XLSX (12 sheets) and CSV, in Thai and English. Historical reports use the data as it was on that date |
| **Official model master** | Synchronized from cpfoton.co.th with preview and admin approval; "model not listed" goes to a review queue; reporting is standardized by model ID |
| **Security** | 10 roles with a configurable permission matrix, enforced on the server. Dealer PIN plus personal login, Argon2id hashing, HttpOnly session cookies, CSRF protection, rate limiting, PostgreSQL Row-Level Security, and an append-only audit log |
| **Operations** | Scheduled backups with a tested restore procedure, admin panel, PWA shell, light/dark mode, English (default) and Thai |

## Technology

React 19 + TypeScript + Vite + Tailwind · Node.js + Express 5 + TypeScript · PostgreSQL 16 + Prisma · Argon2id · Recharts · PDFKit · ExcelJS · Vitest

## Quick start (development)

```bash
npm install
cp server/.env.example server/.env        # set DATABASE_URL and SEED_ADMIN_PASSWORD
npm run db:migrate && npm run db:seed
npm run build && npm start                # http://localhost:8080
```

For a full installation, see **[docs/INSTALL.md](docs/INSTALL.md)**.

## Documentation

| Document | Audience |
|---|---|
| [INSTALL.md](docs/INSTALL.md) | IT / installer |
| [DEPLOY_ORACLE_FREE.md](docs/DEPLOY_ORACLE_FREE.md) | **Recommended:** free 24/7 cloud server, one-command install |
| [DEPLOY_ORACLE_FREE.th.md](docs/DEPLOY_ORACLE_FREE.th.md) | Same guide in Thai (คู่มือติดตั้งภาษาไทย) |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | IT: LAN, remote access, HTTPS, service startup |
| [BACKUP_RESTORE.md](docs/BACKUP_RESTORE.md) | IT / administrator |
| [ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) | System and regional administrators |
| [DEALER_USER_GUIDE.md](docs/DEALER_USER_GUIDE.md) | Dealer staff |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Developers |
| [ACCEPTANCE_CHECKLIST.md](docs/ACCEPTANCE_CHECKLIST.md) | Project owner: what is tested and how |

## Tests

```bash
npm test        # server test suite against a dedicated PostgreSQL test database
```

## Data notice

`npm run db:demo` loads **training data** for three clearly labelled DEMO dealers. It is for training only and must never be loaded into a production database. KPIs are always computed from the database; there are no hard-coded figures.
