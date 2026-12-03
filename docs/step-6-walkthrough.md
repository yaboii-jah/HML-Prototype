# Step 6 UI walkthrough guide

Use this checklist to revisit one process at a time for the Step 6 redesign. Open record pages from their lists. Bracketed path segments represent record IDs.

Use a dedicated branch for each Step 6 substep. Give workflow changes, substantial redesigns, migrations, and changes spanning several components their own commits after focused local checks. Bundle small spacing, icon, and copy fixes into the next related Step 6 commit. Record any pending manual or CI verification in the progress tracker.

For each remaining substep, record which screens use Tailwind and shared tokens alongside the workflow sign-off. Note scoped custom CSS exceptions and any conversion still outstanding.

The substeps map today's app. During each walkthrough, decide whether it needs a UI refresh, a workflow redesign, or a redesign with migration. Review affected handoffs together when a change spans substeps.

For a proposed migration, define the new workflow and how existing records, in-flight work, permissions, and audit history carry forward. Scope rollout, recovery, and verification for that change.

## Material requests and sourcing

- [x] **6.1 Create and submit an MRF** — Site Personnel. **Material requests** (`/requests`) → `/requests/new` → `/requests/[id]/edit`. User confirmed the signed-in desktop and phone walkthrough on 2026-12-01. See the [progress tracker](progress-tracker.md#step-61-manual-sign-off).
- [x] **6.2 Review and correct an MRF** — Project Manager → Site Personnel. **Request detail** (`/requests/[id]`) → **Edit MRF**. User signed off on the manual walkthrough on 2026-12-02. See the [progress tracker](progress-tracker.md#step-62-manual-sign-off).
- [x] **6.3 Choose how to source materials** — Procurement. **Request detail → Procurement**. The user signed off on the walkthrough on 2026-12-02. See the [progress tracker](progress-tracker.md#step-63-manual-sign-off).

## Stock-transfer branch

- [x] **6.4 Source stock from another project** — Procurement → requesting and source Site Personnel. **Check site stock** (`/stock-transfers/source/[id]`) → **Stock transfers** (`/stock-transfers`) → **Transfer detail** (`/stock-transfers/[id]`). The user signed off on matching, suitability, and release on 2026-12-03. See the [progress tracker](progress-tracker.md#step-64-manual-sign-off).
- [x] **6.5 Transfer and receive stock** — Logistics → Procurement for warehouse stops → destination Site Personnel → Accounting. **Transfer detail**. The user approved the Step 6.5 walkthrough on 2026-12-04. See the [progress tracker](progress-tracker.md#step-65-manual-sign-off).

## Purchasing branch

- [ ] **6.6 Maintain suppliers and capture quotes** — Procurement. **Suppliers** (`/suppliers`, `/suppliers/[supplierId]`) and **Request → Upload & review** (`/requests/[id]/quotes`, `/requests/[id]/quotes/[quoteId]`). Review supplier status, manual and AI intake, originals, financial review, finalization, and revisions.
- [ ] **6.7 Compare offers, award quantities, and prepare POs** — Procurement. **Request → Compare & award / PO preparation** (`/requests/[id]/purchasing`) → **Purchase orders** (`/purchase-orders`, `/purchase-orders/[id]`). Review comparisons, split awards, draft preparation, and submission.
- [ ] **6.8 Review and issue POs** — Accounting → Procurement. **Accounting** (`/accounting`, `/accounting/[poId]`) → **Purchase order detail**. Review budget and terms, approval decisions, approved PDF, supplier sending, and issuance.
- [ ] **6.9 Coordinate payments and clear dispatch** — Finance → Accounting. **Finance** (`/finance`, `/finance/[poId]`) → **Accounting PO**. Review payment plans, balances, proof, installments, reversals, no-cash confirmation, and clearance.
- [ ] **6.10 Deliver and receive purchased materials** — Logistics → Procurement for warehouse stops → Site Personnel → Accounting. **Deliveries** (`/deliveries`) → **Register delivery** (`/deliveries/new`) → **Delivery detail** (`/deliveries/[id]`). Review pending and saved loads, partial schedules, direct and warehouse routes, dispatch, receipt, shortages, posting, and evidence.

## Inventory and monitoring

- [ ] **6.11 Manage inventory and record usage** — Site Personnel and Accounting. **Site inventory** (`/inventory`, `/inventory/[siteId]/[materialId]`), **Unrecorded stock** (`/inventory?view=stock-reports`), and **Usage entries** (`/inventory?view=usage`, `/inventory/usage/new`, `/inventory/usage/[entryId]`). Review balances, movement history, opening stock, corrections, and usage.
- [ ] **6.12 Reconcile and monitor outcomes** — Project Manager and authorized staff. **Consumption** (`/inventory?view=consumption`) → **Operations reports** (`/reports`) → **Request detail**. Review reconciliation, CSV export, exceptions, financial summaries, and request progress.

## Shared and setup screens

- [ ] **6.13 Sign in and recover access** — All staff. **Sign in** (`/sign-in`), **Choose role** (`/choose-role`), and the invitation or recovery link (`/auth/confirm`). Review valid and expired links.
- [ ] **6.14 Use the dashboard and navigation** — Each staff role. **Dashboard** (`/dashboard`). Review Ready and Waiting actions, request progress, the bell, desktop sidebar, mobile menu, account dialog, role switching, theme, and sign-out.
- [ ] **6.15 Manage projects and scopes** — Administrator and Project Manager, plus the assigned Site Personnel view. **Projects** (`/projects`, `/projects/[siteId]`). Review project setup, document code, budgets, scope allocations, Drive setup, and history.
- [ ] **6.16 Manage users and access** — Administrator. **Users** (`/admin`). Review filters, invitations, role and project assignments, activation, deactivation, recovery, and history.
- [ ] **6.17 Browse and review documents** — Authorized staff. **Google Drive** (`/google-drive`) and document panels in the workflows above. Review mapped folders, uploads, previews, downloads, archive status, and retries.

Across walkthroughs, check consistent spacing within components and clear separation between sections. Review desktop and phone layouts, keyboard access, loading and empty screens, validation, access denial, and save recovery. Include the redirects (`/`, `/purchase-orders/[id]/edit`) and unavailable screens (`/admin/maintenance`, `/demo-files/[fileId]`) in the navigation pass.
