# Production Checklist

Use this companion to track the steps toward production. See the [progress tracker](progress-tracker.md) for current work, blockers and detailed verification history.

## Steps

- [x] **1. Save the current work in Git.**
  Done when the changes are reviewed and committed, with the commit reference recorded.
  Completed 2026-10-27: reviewed and committed as `a26983a`.

- [x] **2. Prepare Node, npm and CI for deployment.**
  Done when Node 26 development and Node 24 deployment use the declared npm version, deployment runtime checks pass, and local verification plus all four Linux/Windows CI combinations pass.
  Completed 2026-10-28: local verification and [all four CI jobs](https://github.com/yaboii-jah/HML-Prototype/actions/runs/40544882334) passed at `cc87c65`, with 365 tests per job and all 28 browser suites on both Windows runtimes. Hosted deployment remains part of step 7.

- [x] **3. Add secure accounts, permissions and shared project data.**
  Done when individual accounts, current role/project permissions, shared projects/scopes and protected realtime updates pass maintained foundation acceptance checks, including rejection of unauthorized or revoked access. CI captures invitation/recovery email; hosted synthetic checks use restricted generated links. Operational records move in step 4.
  Completed 2026-11-03: units 3.1-3.6 pass local checks, all four standard CI jobs, disposable foundation acceptance, staging parity and the user's targeted retry review at implementation `4a940cc`. See the [tracker](progress-tracker.md#completed) for evidence. Operational workflows and production release remain later milestones.

- [x] **4. Move operational records and business workflows to the server.**
  Done when each migrated workflow has shared authoritative records and realtime updates, with authorized, transactional, retry-safe and audited changes; prototype data authority/reset paths are retired and deferred operational browser coverage is restored.
  Completed 2026-11-24 at `4d51d1a`. All four 4.19 staff checks and matching combined acceptance passed. See the [final evidence](progress-tracker.md#completed).

- [ ] **5. Complete reliable document and AI integrations.**
  Done when authorized staff can open the current mapped project folder from the Google Drive sidebar and use optional Gemini autofill from verified MRF and quotation files. Verify protected file access, extraction failure recovery, editable autofill before save, and the user's normal-flow hands-on check. See the [planned units](progress-tracker.md#step-5-planned).

  Units 5.1 and 5.2 passed on 2026-11-25. The 5.3 follow-up passed automated and Staging verification on 2026-11-27 and awaits the user's hands-on review. See the [tracker for evidence](progress-tracker.md#in-progress).

- [ ] **6. Redesign the UI and agreed workflows.**
  Done when the agreed screens use Tailwind and shared tokens, pass responsive, accessibility and workflow checks, and any agreed workflow changes and associated migrations pass their scoped verification.
  During scope review, revisit the app's overall look and feel based on feedback from the 4.15 review.
  Use the [Step 6 walkthrough guide](step-6-walkthrough.md) to revisit each process.

- [ ] **7. Verify staging, backups, monitoring and staff acceptance.**
  Done when release blockers are resolved and staging, restore, monitoring and staff-acceptance evidence is recorded, including real invitation/recovery email delivery from a verified sender and company-owned production services.

## Keeping This Updated

- Read the relevant step before planning or completing foundation/migration work; follow task-specific reading in [AGENTS.md](../AGENTS.md).
- Use agreed milestone completion conditions and maintained verification tooling. Keep active units, blockers, next actions and detailed evidence in the tracker.
- Check an item only after its completion condition is verified. Add the completion date and a short evidence note under it; link to the tracker's detailed result when useful.
- Keep active work, blockers, open questions and detailed verification in the [progress tracker](progress-tracker.md). An unchecked item may be planned, active or blocked; the tracker explains which.
- Add future steps when their scope is agreed. Tailwind is a separate track after the foundations, not a prerequisite for authentication or shared data.

This checklist records progress; it does not authorize Git publication, migrations or deployment. Follow the [AI workflow rules](ai-workflow-rules.md) and [architecture](architecture.md) when carrying out a step.
