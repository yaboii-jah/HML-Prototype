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

- [x] **6.4 Source stock from another project** — Procurement → requesting and source Site Personnel. **Check site stock** (`/requests/[id]/procurement?step=stock`) → **Stock transfers** (`/stock-transfers`) → **Transfer detail** (`/stock-transfers/[id]`). The user signed off on matching, suitability, and release on 2026-12-03. See the [progress tracker](progress-tracker.md#step-64-manual-sign-off).
- [x] **6.5 Transfer and receive stock** — Logistics → Procurement for warehouse stops → destination Site Personnel → Accounting. **Transfer detail**. The user approved the Step 6.5 walkthrough on 2026-12-04. See the [progress tracker](progress-tracker.md#step-65-manual-sign-off).

## Purchasing branch

Walk through Steps 6.6 and 6.7 together as Procurement. Open an approved MRF with a completed archive, then choose **Check site stock** from its **Procurement** section. Stay in the request’s workspace (`/requests/[id]/procurement`) through PO submission.

- [ ] **6.6 Maintain suppliers and capture quotes** — Start with **Check site stock** to review available stock and remaining demand. In **Upload & review**, add two groups under **Add supplier quotations**. Choose or drop each offer’s files into its group, arrange them in page order, then use **Extract all ready groups**. Open **Review quotation** for each result, verify the originals and financial reviews, then finalize both. Wait for both archives before comparing. Use **Suppliers** for directory changes. If extraction is disabled, use **Enter manually** and record extraction as skipped.
- [ ] **6.7 Compare offers, award quantities, and prepare POs** — In **Compare & award**, open **Split quantity** on the shared material. Save part of its demand against each supplier and verify the updated unassigned quantity. Save and open both comparison exports. In **PO preparation**, create and open a PO from one award, save and confirm preparation, preview the PDF, then **Submit to Accounting**. Refresh and verify the submitted status and remaining demand.

For the Step 02 layout review, compare the selected group, drop zone, pagination, and extraction footer with the prototype. On a phone, open a group and return to the list. Filter the list before extracting and check that the footer still counts every eligible group. With multiple groups, check that extraction begins while another group is uploading. If an extraction fails, check **Retry extraction** and continue through **Review quotation** when the result is ready. Select **Save draft and link MRF** and verify the populated source and Financial Review while the originals are still processing.

In **Quotation review**, use **Find quotation** and switch between **One quotation** and **All quotations**. Open a draft, edit a source field, and verify that declining the discard prompt keeps the draft open. In **View documents**, use **Open** to view an original in a separate tab or **Download** to keep a copy. Use **Add files** for additional originals or **Replace** beside the specific file you want to swap. Check both filenames before selecting **Save replacement**. Verify that the other originals stay attached, then update any source links flagged for relinking. Return to the quotation and verify the unsaved edit and offered material search. Link an extracted quotation that states its VAT treatment, such as 12% VAT-inclusive pricing. Verify the offered lines, printed amounts and prefilled Financial Review immediately after linking.

Edit a source field and a financial setting. Select **Save draft**, then reopen the quotation and verify that both edits persisted. For a second edit, wait for the originals to verify, check the MRF links and financial totals, and select **Confirm and finalize** directly. In the review dialog, check the supplier, linked line count and PHP total, then select **Confirm and archive**. Reopen and verify the saved revision. Check the documents links, offered materials table and financial panels on a phone.

For a quotation with delivery or installation, check that **Services** shows the charges and **Goods** shows the items that can be matched to the MRF. In **Line details**, try **Move to services**, then use **Move to goods** and check that the MRF link can be selected again. Review the radio cards under **VAT treatment** and use **Printed totals** when reconciling a supplier subtotal or total.

In **Quotation summary**, check the quoted total, any supplier-stated charges, and estimated payable. Use **Calculation details** to trace amounts. **Quote adjustments** holds separately printed discounts, taxes, and charges. A printed-total mismatch shows both amounts and opens the relevant field. Check that a reference price without quantity adds nothing to the total, that a printed percentage discount applies once, and that a missing VAT rate or amount stays blank.

For a quotation that lists an optional item in its printed total, check the total with and without that item. Make the purchasing decision in **Compare & award**. Award an optional item only if it is linked to an approved MRF line. For a separate supplier-stated tax, keep the exact quoted amount. On a partial order, record the supplier-confirmed tax amount and reason. At PO approval, Accounting records additional withholding or an explicit zero with a reason. The approved PO freezes that decision and uses gross less confirmed withholding as the supplier payable.

Open **Line details** for a standard good and check the supplier’s quoted unit price. Separately stated discounts, zero-price goods, and printed line totals that need reconciliation reveal the relevant review controls. Use **Mark as reference only** for an alternative or duplicate that should be excluded from the calculation.

Match a good to the MRF and check that **MRF units per quoted unit** defaults to **1**. **PCS** and **PIECES** are equivalent. For **BOX** quoted against **PCS** requested, enter the actual pieces per box and explain the conversion before finalizing.

Repeat the navigation on a phone. Check that the active step and selected record survive refresh, and that switching steps preserves unsaved input. Open a PO through the Purchase orders register and verify its link to the source quotation opens the selected offer in the workspace.

For `TGC-MRF-0014`, open the old `/requests/[id]/quotes` and `/requests/[id]/quotes/[quoteId]` links. Both open **Upload & review**, and the second selects that quotation. A quotation ID that is invalid, missing from the saved offers, or linked to another MRF shows an unavailable message. Open `/requests/[id]/purchasing`, its `#po-preparation` bookmark, and `/stock-transfers/source/[id]`. Check that they open **Compare & award**, **PO preparation**, and **Check site stock**, respectively. Follow the MRF shortcuts and the source references in newly saved PDF and XLSX comparisons and check that they use the unified URL directly.

As an authorized non-Procurement user, verify quotation and purchase data in the same workspace with read-only access. The stock planner and sourcing actions are exclusive to Procurement. As Accounting, confirm that PO decisions are available from the Accounting record. As Site Personnel, verify that direct Procurement links are unavailable.

- [  ] **6.8 Review and issue POs** — Accounting → Procurement. **Accounting** (`/accounting`, `/accounting/[poId]`) → **Purchase order detail**. Review budget and terms, approval decisions, approved PDF, supplier sending, and issuance.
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
