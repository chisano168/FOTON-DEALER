# Administrator Guide

This guide is for **Super Admins** and **Regional Service Managers**. Everything described here is in the web application under **Admin** (ผู้ดูแลระบบ). The server enforces every permission; hiding a button is never the only protection.

## 1. Roles

| Role | Scope | Typical use |
|---|---|---|
| Super Admin | All dealers | System setup, users, permissions, backups |
| Regional Service Manager | Assigned dealers | Monitoring, actions, catalog review, reports |
| Regional Viewer | Assigned dealers | Read-only monitoring |
| Dealer Principal | Own dealer | Business overview, reports |
| Dealer Service Manager | Own dealer | Runs the workshop, approves overrides |
| Service Advisor | Own dealer | Reception, customer contact, delivery |
| Workshop Supervisor | Own dealer | Assigns technicians, QC |
| Technician | Own dealer | Updates assigned repair tasks |
| Parts Officer | Own dealer | FOTON RO, Dealer PO, deliveries |
| Warranty Officer | Own dealer | Warranty claims |

**Admin → Permissions** shows the full matrix (role × permission). Changes take effect immediately and are audited. Dealer users can never see another dealer's data, whatever the permissions say: the server derives the dealer from the logged-in session, and PostgreSQL Row-Level Security enforces it again at the database level.

## 2. Dealers and service centers

**Admin → Dealers**
- **Add dealer**: code (e.g. `CBR01`), Thai/English name and province. A **6-digit PIN** is set on creation.
- **Service centers**: each dealer has one or more centers with a bay count.
- **Reset PIN**: give the new PIN to the dealer principal privately, by phone or in person, not in a group chat.
- **Unlock PIN**: after repeated wrong PIN attempts the dealer login is locked temporarily; an admin can unlock it early.
- **Suspend**: all of the dealer's users are logged out immediately and cannot log in. Data is kept.

The PIN identifies the dealer. It never logs anyone in by itself: every user also needs their own username and password.

## 3. Users

**Admin → Users**
- New users get a temporary password and **must change it at first login**. Until they do, the server blocks every other function.
- Passwords need at least 10 characters with letters and digits. Accounts lock after 5 wrong passwords.
- **Regional managers/viewers**: tick the dealers they may see. Switching between dealers is audited.
- **Deactivate** instead of deleting, so history keeps the person's name.
- Login error messages never reveal whether a dealer or username exists. This is intentional.

## 4. Settings

**Admin → Settings**

| Setting | Default | Notes |
|---|---|---|
| Aging thresholds | Monitor 4 · Warning 7 · Escalation 14 · Critical 30 days | Calendar days (Asia/Bangkok) from the original reception. Never reset |
| Follow-up schedule | Days 3, 6, 9, 12, 15, 30 after delivery | Created automatically at delivery |
| Alert rules | Parts overdue, missing delay reason, missing ETA, QC failure, follow-up escalation… | Priority and on/off per rule |
| Delay categories | Parts, approval, diagnosis, capacity… | Used for root-cause analysis; deactivate instead of delete |
| Internal vehicle categories | — | Your own grouping. Kept separate from the official FOTON categories |
| QC templates | — | Checklist items for quality control |
| Backup schedule | Daily 02:15, keep 14 days | See BACKUP_RESTORE.md |
| Catalog sync schedule | Mondays 03:30 | Only creates a preview; never applies changes on its own |

**Run alert engine now** re-evaluates all alerts immediately. It normally runs every 15 minutes.

## 5. Official FOTON model catalog

**Model Catalog** (แคตตาล็อกรุ่นรถ)

The model master is a local snapshot of https://www.cpfoton.co.th/models. The system reads only public pages, follows the site's `robots.txt`, waits between requests and fetches at most 80 pages per run. It does not bypass logins or CAPTCHAs.

1. **Sync tab → Start sync.** The run fetches the official pages and builds a **preview**: added, changed and missing models. Nothing changes yet.
2. Review the preview. Names, categories, engine and specifications come directly from the official pages. Placeholder text on the site (e.g. "lorem ipsum") is ignored, and missing specifications are left blank, never guessed.
3. **Apply** to accept, or **Discard**. Tick "mark missing models inactive" only if you are sure they were withdrawn. Models are **never deleted**; renamed models keep their old name as an alias.
4. If the website is unreachable, the run fails and the current catalog stays in use.

**Manual transcription**: if the site cannot be read automatically, you can enter a model by hand. The product URL must be on the official site, as a source reference.

**Models tab**: set the internal category, the status (Active / Inactive / Pending review) and aliases for each model.

## 6. Unlisted models (Pending Model Review)

When a dealer registers a vehicle with **OTHER / MODEL NOT LISTED**, it becomes a *pending model request* and is reported under **CUSTOM / UNVERIFIED MODEL**, never merged automatically.

**Model Review** (ตรวจสอบรุ่นรถใหม่): for each request choose one of:
- **Map** to an existing official model. The vehicle's reports move to that model.
- **Approve & promote**: create a new catalog entry, e.g. a model not yet on the website.
- **Request info** from the dealer.
- **Reject**, with a reason.

## 7. Audit log

**Admin → Audit** lists who changed what and when, with before/after values. It is append-only: the database refuses edits and deletions. Passwords, PIN hashes and session tokens are never logged.

## 8. Backups

**Admin → Backups**: start a database or file backup and see the history. A backup marked *SUCCESS* has been written and its structure checked. It is **not proven restorable** until you run the restore test in BACKUP_RESTORE.md.

## 9. Personal data (PDPA)

- Customer records hold only what the workshop needs: name, contact person, phone, email, address and, for companies, the tax ID.
- Deleting a customer is a soft delete: the record is hidden but kept, so job history stays consistent. Handle erasure requests according to your company's PDPA policy and record them in the audit log.
- Encrypt backups before copying them off the server.
- Give each person their own account. Never share logins.

## 10. Monthly checklist

- [ ] Restore test passed on a recent backup
- [ ] Off-site backup copy updated
- [ ] Inactive staff accounts deactivated
- [ ] Pending model reviews cleared
- [ ] Catalog sync preview reviewed and applied or discarded
- [ ] Operating system, Node.js and PostgreSQL updates applied
