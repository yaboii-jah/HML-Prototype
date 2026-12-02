"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { saveMrfDraftAction } from "@/app/(workspace)/requests/actions";
import { RequestLifecycle } from "@/src/features/monitoring/RequestLifecycle";
import { useMonitoring } from "@/src/features/monitoring/useMonitoring";
import type { MonitoringView } from "@/src/domain/monitoring/contracts";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Register } from "@/src/components/ui/Register";
import { Badge, Field, InlineError, PageHeader, RecordHeader } from "@/src/components/ui/Primitives";
import { MaterialDetailsRow, MaterialDetailsTrigger } from "@/src/components/ui/MaterialDetails";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { dateText } from "@/src/domain/format";
import { MrfDocumentPanel, MrfDocuments, useDocuments, type MrfSubmissionPdf } from "./MrfDocuments";
import { MrfFormPreview } from "./MrfFormPreview";
import { MrfDisclosureChevron } from "./MrfDisclosureChevron";
import { MrfTimelineEntry } from "./MrfTimelineEntry";
import { BrowserMrfExtraction, browserPdfAction, fingerprintPdf } from "./BrowserMrfExtraction";
import { MrfPdfPicker, useMrfTabFiles, type MrfPdfFeedback } from "./MrfPdfPicker";
import { MrfExtraction } from "./MrfExtraction";
import { MrfReview } from "./MrfReview";
import { mrfEditable, mrfStatusLabel, mrfStatuses } from "@/src/domain/requests/workflow";
import { detailFields, draftQuantity, emptyMrfDraft, materialFields, validDraftDate, type DraftCommand, type DraftMaterial, type MrfDraft, type RequestView, type SavedMrf } from "@/src/domain/requests/drafts";
import { fillMrfDraft, removeMrfProposal, type AppliedExtraction, type BrowserAutofill } from "@/src/domain/requests/extraction";
import { MAX_SUPPORTING_PDF } from "@/src/domain/requests/documents";

const labels = { sourceRef: "Source MRF number", requestDate: "Request date", requestedBy: "Requested by", approvedBy: "Approved by", purchaser: "Purchaser / Procurement Officer", financeOfficer: "Finance Officer", specialInstructions: "Special instructions", name: "Material name", unit: "Unit", purpose: "Purpose", location: "Delivery location", remarks: "Remarks", neededDate: "Date needed", quantity: "Quantity", scopeId: "Scope of work" };
const shown = (value: string | null | undefined) => value || "Not recorded";
const steps = ["Request details", "Materials", "Review & submit"];
const stepPaths = ["details", "materials", "review"];
const signatories = ["requestedBy", "approvedBy", "purchaser", "financeOfficer"] as const;
const subscribeToHash = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
};
const pdfLink = () => window.location.hash === "#supporting-pdf-heading";
const noPdfLink = () => false;

export function SharedRequests({ initial, mode, id, lifecycle = null, initialStep = 0, initialAutofill = false, autofillConfigured = false }: {
  initial: RequestView; mode: "register" | "new" | "detail" | "edit"; id?: string; lifecycle?: MonitoringView<"lifecycle"> | null;
  initialStep?: number; initialAutofill?: boolean; autofillConfigured?: boolean;
}) {
  const { view } = useFoundationRealtime();
  const data = view?.kind === "requests" ? view.data : initial;
  const saved = data.requests.find(request => request.id === id);
  if (mode === "register") return <RequestRegister data={data} />;
  if (mode !== "new" && !saved) return <><PageHeader title="Material request unavailable" description="This record does not exist or is outside your current project access." /><Link href="/requests">Return to material requests</Link></>;
  if (mode === "detail" && saved) return <RequestDetail key={saved.id} saved={saved} data={data} lifecycle={lifecycle} />;
  if (data.role !== "Site Personnel") return <><PageHeader title="Read-only access" description="Only currently assigned Site Personnel can create or edit MRF drafts." /><Link href={saved ? `/requests/${saved.id}` : "/requests"}>Return to material requests</Link></>;
  return <DraftEditor key={id ?? "new"} latest={saved} data={data} initialStep={initialStep}
    initialAutofill={initialAutofill} autofillConfigured={autofillConfigured} />;
}

function RequestRegister({ data }: { data: RequestView }) {
  const [search, setSearch] = useState(""), [project, setProject] = useState(""), [needed, setNeeded] = useState(""), [sort, setSort] = useState("recent");
  const [status, setStatus] = useState("");
  const earliest = (request: SavedMrf) => request.draft.items.map(item => item.neededDate).filter(Boolean).sort()[0];
  const rows = data.requests.filter(request => (!project || request.projectId === project) && (!status || request.status === status)
    && (!needed || request.draft.items.some(item => item.neededDate && item.neededDate <= needed))
    && `${request.ref} ${request.draft.items.map(item => item.name).join(" ")}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      if (sort !== "needed") return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
      const aDate = earliest(a) ?? "", bDate = earliest(b) ?? "";
      return Number(!aDate) - Number(!bDate) || aDate.localeCompare(bDate) || a.id.localeCompare(b.id);
    });
  const site = data.role === "Site Personnel";
  return <div className="mrf-walkthrough mrf-register-page">
    <PageHeader title="Material requests" description="Shared project material requests" actions={site && <Link className="button primary" href="/requests/new">New MRF</Link>} />
    <Register rows={rows} unit="requests" scrollLabel="Material requests table" resetKey={`${search}|${project}|${needed}|${sort}|${status}`} empty="No material requests match this view."
      filters={<><Field label="Search"><input type="search" value={search} placeholder="MRF number or material" onChange={event => setSearch(event.target.value)} /></Field>
        <Field label="Project"><select value={project} onChange={event => setProject(event.target.value)}><option value="">All permitted projects</option>{data.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
        <Field label="Status"><select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{mrfStatuses.map(value => <option key={value} value={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</option>)}</select></Field>
        <Field label="Needed by"><input type="date" value={needed} onChange={event => setNeeded(event.target.value)} /></Field>
        <Field label="Sort"><select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">Recently updated</option><option value="needed">Earliest needed</option></select></Field></>}
      headers={<><th scope="col">MRF / material</th><th scope="col">Project</th><th scope="col">Earliest needed</th><th scope="col">Status</th><th scope="col">Updated</th></>}
      renderRow={request => {
        const materials = request.draft.items.slice(0, 2).map(item => shown(item.name));
        const neededDate = earliest(request);
        return <tr key={request.id}><td><Link className="table-primary" href={`/requests/${request.id}`}>{request.ref}</Link>
          <small>{materials.length ? materials.join(", ") : "No materials yet"}</small></td>
          <td>{data.projects.find(project => project.id === request.projectId)?.name}</td>
          <td>{neededDate ? <time dateTime={neededDate}>{dateText(neededDate)}</time> : "—"}</td>
          <td><Badge value={request.status}>{mrfStatusLabel(request)}</Badge></td>
          <td><time dateTime={request.updatedAt}>{new Date(request.updatedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time></td></tr>;
      }} />
  </div>;
}

function DraftSummary({ draft, projectId, data, showMaterials = true, formLayout = false }: {
  draft: MrfDraft; projectId: string; data: RequestView; showMaterials?: boolean; formLayout?: boolean;
}) {
  const project = data.projects.find(project => project.id === projectId);
  return <><dl className={formLayout ? "form-grid mrf-review-fields" : "mrf-draft-summary"}><div><dt>Project</dt><dd>{shown(project?.name)}</dd></div><div><dt>Scope of work</dt><dd>{draft.scopeId ? shown(project?.scopes.find(scope => scope.id === draft.scopeId)?.name) : "Unassigned"}</dd></div>
    <div><dt>Request date</dt><dd>{shown(draft.requestDate)}</dd></div>{detailFields.map(key => <div key={key}><dt>{labels[key]}</dt><dd>{shown(draft[key])}</dd></div>)}</dl>
    {showMaterials && <MaterialList items={draft.items} />}
  </>;
}
function RequestDetail({ saved, data, lifecycle }: { saved: SavedMrf; data: RequestView; lifecycle: MonitoringView<"lifecycle"> | null }) {
  const router = useRouter();
  const live = useFoundationRealtime();
  const filters = { target: saved.id };
  const monitoring = useMonitoring("lifecycle", filters, lifecycle, filters);
  const documents = useDocuments(`mrfId=${encodeURIComponent(saved.id)}`);
  const project = data.projects.find(project => project.id === saved.projectId);
  const editable = mrfEditable(saved);
  const projectName = saved.submitted && (!editable || saved.correctionKind === "documents")
    ? saved.submitted.projectName : project?.name;
  const currentArchive = documents.data?.archives[0];
  const formId = saved.status === "approved" && !saved.correctionKind && currentArchive?.complete
    ? currentArchive.files.find(file => file.kind === "form")?.id : undefined;
  const formPath = formId && `/api/mrf-documents/files/${formId}`;
  const revision = documents.data?.revision;
  const previewQuery = new URLSearchParams({ version: saved.version });
  if (editable && revision) previewQuery.set("attachmentRevision", revision);
  const preview = formPath ? { href: formPath, download: `${formPath}?download=1` } : revision && !saved.procurementReady
    ? { href: `/api/mrf-documents/${saved.id}/preview?${previewQuery}` } : undefined;
  const purchasingHref = `/requests/${saved.id}/purchasing`;
  const sitePersonnel = data.role === "Site Personnel";
  const latestDecision = saved.history.findLast(event => ["return", "reject", "correction_opened"].includes(event.action));
  const fields = [
    { label: "Scope of work", value: saved.draft.scopeId ? shown(project?.scopes.find(scope => scope.id === saved.draft.scopeId)?.name) : "Unassigned" },
    { label: "MRF number", value: saved.ref },
    ...(saved.draft.sourceRef ? [{ label: labels.sourceRef, value: saved.draft.sourceRef }] : []),
    { label: labels.requestDate, value: dateText(saved.draft.requestDate) },
    ...detailFields.filter(key => key !== "sourceRef").map(key => ({ label: labels[key], value: shown(saved.draft[key]) })),
  ];
  return <div className="mrf-walkthrough mrf-detail-page">
    <div>
      <RecordHeader backHref="/requests" backLabel="Material requests" eyebrow={projectName ?? ""} title={saved.ref}
        badges={<Badge value={saved.status}>{mrfStatusLabel(saved)}</Badge>} />
    </div>
    {data.role === "Procurement" && <ProcurementSourcing saved={saved} monitoring={monitoring} />}
    <RequestLifecycle {...monitoring} />
    <div className="mrf-detail-grid">
      <section className="panel" aria-labelledby="mrf-general-heading">
        <div className="panel-heading mrf-general-heading">
          <h2 id="mrf-general-heading">General information</h2>
          <MrfFormPreview key={`${live.session?.userId}:${live.session?.activeRole}:${live.session?.revision}`}
            source={preview} refresh={() => { void documents.load(); live.refresh(); router.refresh(); }} />
        </div>
        <dl className="data-rows mrf-general-rows">{fields.map(field => <div key={field.label}>
          <dt>{field.label}</dt><dd>{field.value}</dd>
        </div>)}</dl>
        {latestDecision?.reason && (saved.status === "returned" || saved.status === "rejected" || saved.correctionKind)
          && <div className="callout warn"><strong>Review reason</strong><p>{latestDecision.reason}</p></div>}
        <details className="mrf-recorded-responsibility">
          <summary><MrfDisclosureChevron />Recorded responsibility</summary>
          <ol className="mrf-review-timeline" role="list">
            <MrfTimelineEntry title="Latest edit" date={saved.updatedAt} actor={saved.updaterName} />
            <MrfTimelineEntry title="Request created" date={saved.createdAt} actor={saved.creatorName} />
          </ol>
          <p>Printed signatories are listed separately from workflow actors.</p>
        </details>
      </section>
      <MrfDocumentPanel key={`${live.session?.userId}:${live.session?.activeRole}:${live.session?.revision}`}
        mrfId={saved.id} editable={false} archiveManager={data.role === "Project Manager"}
        documents={documents} heading="Documents and links" gallery>
        {!!monitoring.view?.purchasing.length && <section className="mrf-linked-orders" aria-label="Linked purchase orders">
          {monitoring.view.purchasing.map(po => <Link className="data-link" key={po.href} href={po.href}><strong>{po.ref}</strong></Link>)}
        </section>}
      </MrfDocumentPanel>
    </div>
    <section className="panel mrf-detail-materials" aria-label="Materials">
      <h2>Goods · {saved.draft.items.length} {saved.draft.items.length === 1 ? "material" : "materials"}</h2>
      <MaterialList items={saved.draft.items} detail />
    </section>
    {sitePersonnel && editable && <section className="action-bar">
      <div>
        <strong>{saved.status === "draft" ? "Draft request" : "Revision requested"}</strong>
        <p>{saved.correctionKind === "documents" ? "Replace the supporting PDF and resubmit it for review." : "Update the MRF before submitting it for review."}</p>
      </div>
      <Link className="button primary" href={`/requests/${saved.id}/edit`}>Edit MRF</Link>
    </section>}
    <MrfReview saved={saved} role={data.role} readOnly={sitePersonnel} />
    {!sitePersonnel && data.role !== "Procurement" && (
      <div className="form-actions">
        <Link className="button secondary" href={`/requests/${saved.id}/quotes`}>Supplier quotations</Link>
        <Link className="button secondary" href={purchasingHref}>Comparisons and purchasing</Link>
      </div>
    )}
  </div>;
}

function ProcurementSourcing({ saved, monitoring }: {
  saved: SavedMrf;
  monitoring: ReturnType<typeof useMonitoring<"lifecycle">>;
}) {
  const requestHref = `/requests/${saved.id}`;
  const items = monitoring.view?.items ?? [];
  const pause = saved.correctionKind ? "Sourcing changes are paused until the correction is approved and archived."
    : saved.status === "approved" ? "Sourcing changes are paused until the approved PDFs finish archiving."
      : "Sourcing starts after Project Manager approval and archiving.";

  return <section className="panel mrf-procurement" aria-labelledby="procurement-heading">
    <h2 id="procurement-heading">Procurement</h2>
    {!saved.procurementReady && <p role="status">{pause}</p>}
    <nav className="button-row" aria-label="Procurement actions">
      <Link className="button secondary" href={`/stock-transfers/source/${saved.id}`} prefetch={false}>Check site stock</Link>
      <Link className="button secondary" href={`${requestHref}/quotes`} prefetch={false}>Upload &amp; review</Link>
      <Link className="button secondary" href={`${requestHref}/purchasing#compare-and-award`} prefetch={false}>Compare &amp; award</Link>
      <Link className="button secondary" href={`${requestHref}/purchasing#po-preparation`} prefetch={false}>PO preparation</Link>
    </nav>
    {items.length > 0 && <>
      <h3>Remaining demand</h3>
      <p>{items.every(item => Number(item.unassigned) === 0)
        ? "All requested quantities have a sourcing allocation."
        : "Remaining quantities exclude existing allocations and stock under suitability review."}</p>
      <Register embedded rows={items} unit="materials" scrollLabel="Remaining material demand"
        headers={<><th scope="col">Material</th><th scope="col">Requested</th><th scope="col">Remaining</th></>}
        renderRow={item => <tr key={item.id}><th scope="row">{item.material}</th>
          <td>{item.requested} {item.unit}</td><td><strong>{item.unassigned} {item.unit}</strong></td></tr>} />
    </>}
  </section>;
}

function MaterialList({ items, edit, remove, add, detail = false }: {
  items: DraftMaterial[]; edit?: (id: string) => void; remove?: (id: string) => void; add?: () => void; detail?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const item = items.find(item => item.id === selected);
  const visible = detail ? items : items.filter(item => `${item.name} ${item.unit} ${item.purpose} ${item.location} ${item.remarks}`.toLowerCase().includes(search.toLowerCase()));
  const positions = detail ? new Map(items.map((material, index) => [material.id, index + 1])) : undefined;
  if (!items.length && !add) return <p className="muted">{detail ? "No materials have been added to this request." : "No materials added. A draft can be saved without materials."}</p>;
  return <><Register className="mrf-material-list" scrollLabel="Requested materials table" embedded rows={visible} unit="materials" resetKey={search} empty={search ? "No materials match this search." : "No materials added. A draft can be saved without materials."}
    filters={detail ? undefined : <><Field label="Search materials"><input type="search" value={search} onChange={event => setSearch(event.target.value)} /></Field>{add && <button id="mrf-add-material" type="button" className="button primary" onClick={add}>Add material</button>}</>}
    headers={<>
      {detail && <th scope="col">#</th>}<th scope="col">Material</th><th scope="col">Quantity</th>
      {!detail && <th scope="col">Unit</th>}<th scope="col">Date needed</th><th scope="col">Delivery location</th>
      {edit && <th scope="col">Actions</th>}
    </>}
    renderRow={item => <MaterialDetailsRow key={item.id} onOpen={() => edit ? edit(item.id) : setSelected(item.id)}>
      {positions && <td>{positions.get(item.id)}</td>}
      <th scope="row">
        <MaterialDetailsTrigger onClick={() => edit ? edit(item.id) : setSelected(item.id)}>{shown(item.name)}</MaterialDetailsTrigger>
        {detail && item.purpose && <small>{item.purpose}</small>}
      </th>
      <td>{detail && item.quantity && item.unit ? `${item.quantity} ${item.unit}` : shown(item.quantity)}</td>
      {!detail && <td>{shown(item.unit)}</td>}
      <td>{detail ? dateText(item.neededDate) : shown(item.neededDate)}</td><td>{shown(item.location)}</td>
      {edit && <td><div className="mrf-row-actions">
        <button type="button" className="button secondary" onClick={() => edit(item.id)}>Edit</button>
        <button type="button" className="button secondary" onClick={() => remove?.(item.id)}>Remove</button>
      </div></td>}
    </MaterialDetailsRow>} />
    <RecordModal open={!!item} title={shown(item?.name)} onClose={() => setSelected(null)}>
      {item && (detail ? <dl className="form-grid mrf-review-fields mrf-material-detail-fields">
        <div><dt>Requested quantity</dt><dd>{shown(item.quantity)}{item.unit && (item.quantity ? ` ${item.unit}` : ` · ${item.unit}`)}</dd></div>
        <div><dt>Date needed</dt><dd>{item.neededDate ? <time dateTime={item.neededDate}>{dateText(item.neededDate)}</time> : shown(item.neededDate)}</dd></div>
        <div><dt>Purpose</dt><dd>{shown(item.purpose)}</dd></div>
        <div><dt>Delivery location</dt><dd>{shown(item.location)}</dd></div>
        {item.remarks.trim() && <div className="mrf-material-detail-remarks"><dt>Remarks</dt><dd>{item.remarks}</dd></div>}
      </dl> : <dl className="mrf-draft-summary">
        {materialFields.map(key => <div key={key}><dt>{labels[key]}</dt><dd>{shown(item[key])}</dd></div>)}
      </dl>)}
    </RecordModal>
  </>;
}

function DraftEditor({ latest: serverRecord, data, initialStep, initialAutofill, autofillConfigured }: {
  latest?: SavedMrf; data: RequestView; initialStep: number; initialAutofill: boolean; autofillConfigured: boolean;
}) {
  const router = useRouter(), live = useFoundationRealtime();
  const [savedHere, setSavedHere] = useState<SavedMrf>();
  const latest = savedHere && serverRecord && BigInt(savedHere.version) > BigInt(serverRecord.version) ? savedHere : serverRecord;
  const [local, setLocal] = useState({ draft: latest?.draft ?? emptyMrfDraft(), version: latest?.version ?? "", dirty: false });
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const projectId = selectedProject ?? latest?.projectId ?? "";
  const [chosenStep, setStep] = useState<number | null>(null);
  const linkedPdf = useSyncExternalStore(subscribeToHash, pdfLink, noPdfLink);
  const documentsOnly = latest?.correctionKind === "documents";
  const step = documentsOnly ? 2 : chosenStep ?? (linkedPdf ? 2 : initialStep);
  const tabFiles = useMrfTabFiles();
  const fileKey = latest?.id ?? "new";
  const [savedWithAutofill, setSavedWithAutofill] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [invalidMaterialField, setInvalidMaterialField] = useState<string>();
  const [selected, setSelected] = useState<string | null>(null), [copySource, setCopySource] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [conflict, setConflict] = useState(false), [uncertain, setUncertain] = useState(false);
  const [workflowLocked, setWorkflowLocked] = useState(false);
  const [filePending, setFilePending] = useState(false);
  const [appliedExtraction, setAppliedExtraction] = useState<AppliedExtraction | null>(null);
  const [checkingExtraction, setCheckingExtraction] = useState(false);
  const [extractionStale, setExtractionStale] = useState(false);
  const [intakeAvailable, setIntakeAvailable] = useState(false);
  const browserFile = tabFiles.files[fileKey] ?? null;
  const [fingerprint, setFingerprint] = useState<{ file: File; sha256: string } | null>(null);
  const [fingerprintError, setFingerprintError] = useState("");
  const [browserPending, setBrowserPending] = useState(false);
  const [officialUploadStarted, setOfficialUploadStarted] = useState(false);
  const [browserProof, setBrowserProof] = useState<BrowserAutofill | null>();
  const submissionPdf = useRef<MrfSubmissionPdf>(null);
  const operation = useRef<DraftCommand | null>(null), pending = useRef(false), dirtyRef = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const draft = !local.dirty && latest ? latest.draft : local.draft;
  const expected = !local.dirty && latest ? latest.version : local.version;
  const stale = !!latest && expected !== latest.version;
  const editable = !latest || mrfEditable(latest);
  const formEditable = editable && !documentsOnly;
  const project = data.projects.find(project => project.id === projectId);
  const projectChanged = !!latest && latest.projectId !== projectId;
  const projectCorrectable = latest?.projectCorrectable === true && !officialUploadStarted;
  const mrfId = latest?.id;
  const proof = browserProof === undefined ? latest?.browserAutofill : browserProof;
  const selectedHash = fingerprint?.file === browserFile ? fingerprint?.sha256 : undefined;
  const browserStale = !!proof && (extractionStale || proof.projectId !== latest?.projectId || !!selectedHash && proof.sha256 !== selectedHash);
  const deferredUpload = editable;
  const material = draft.items.find(item => item.id === selected);
  const showPdf = step === 2 || step === 0;
  useEffect(() => {
    if (showPdf && (linkedPdf || initialAutofill && step === 0)) {
      document.getElementById("supporting-pdf-heading")?.focus();
    }
  }, [linkedPdf, showPdf, initialAutofill, step]);
  useEffect(() => {
    if (!mrfId || !formEditable || !autofillConfigured) return;
    const controller = new AbortController();
    void browserPdfAction({ type: "available", mrfId }, controller.signal).then(status => {
      if (!controller.signal.aborted) setIntakeAvailable(status.available === true);
    }).catch(() => { if (!controller.signal.aborted) setIntakeAvailable(false); });
    return () => controller.abort();
  }, [mrfId, formEditable, autofillConfigured]);
  useEffect(() => {
    if (!browserFile || browserFile.size > MAX_SUPPORTING_PDF) return;
    let current = true;
    void fingerprintPdf(browserFile).then(sha256 => {
      if (current) setFingerprint({ file: browserFile, sha256 });
    }).catch(() => { if (current) setFingerprintError("The selected PDF could not be read. Choose it again."); });
    return () => { current = false; };
  }, [browserFile]);
  useEffect(() => { dirtyRef.current = local.dirty || uncertain; }, [local.dirty, uncertain]);
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => { if (dirtyRef.current) event.preventDefault(); };
    const leave = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (dirtyRef.current && anchor && !anchor.hasAttribute("download") && anchor.getAttribute("target") !== "_blank" && anchor.getAttribute("href") !== window.location.pathname && !window.confirm("Leave this page? Unsaved MRF input will be lost.")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leave, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", leave, true); };
  }, []);
  const change = (next: MrfDraft) => {
    if (busy || uncertain || workflowLocked || !formEditable || checkingExtraction) return;
    operation.current = null;
    setFieldError("");
    setLocal({ draft: next, version: expected, dirty: true });
  };
  const changeStep = (index: number) => {
    setFieldError("");
    setStep(index);
    requestAnimationFrame(() => heading.current?.focus());
  };
  const detailsIssue = () => {
    if (!project?.code || projectChanged) return ["projectId", projectChanged ? "Save the project change before continuing." : "Choose an assigned project with a document code."] as const;
    if (!project.scopes.some(scope => scope.id === draft.scopeId)) return ["scopeId", "Choose a scope of work for the project."] as const;
    if (!draft.requestDate || !validDraftDate(draft.requestDate)) return ["requestDate", "Enter a valid request date."] as const;
    const missing = signatories.find(key => !draft[key].trim());
    return missing ? [missing, `Enter the name for ${labels[missing]}.`] as const : null;
  };
  const materialFieldIssue = (item: DraftMaterial) => {
    if (!item.name.trim()) return "name";
    if (!item.unit.trim()) return "unit";
    if (!draftQuantity(item.quantity)) return "quantity";
    if (!item.neededDate || !validDraftDate(item.neededDate)) return "neededDate";
    if (!item.location.trim()) return "location";
  };
  const validateStep = (index: number) => {
    if (documentsOnly) return true;
    if (index === 0) {
      const issue = detailsIssue();
      if (!issue) return true;
      setStep(0);
      setFieldError(issue[1]);
      requestAnimationFrame(() => document.getElementById(`mrf-field-${issue[0]}`)?.focus());
      return false;
    }
    const invalid = draft.items.find(materialFieldIssue);
    if (draft.items.length && !invalid) return true;
    setStep(1);
    setFieldError(invalid ? "Each material needs a name, unit, positive quantity, date needed, and delivery location." : "Add at least one material.");
    if (invalid) {
      setInvalidMaterialField(materialFieldIssue(invalid));
      setSelected(invalid.id);
    }
    else requestAnimationFrame(() => document.getElementById("mrf-add-material")?.focus());
    return false;
  };
  const save = async () => {
    if (!formEditable || workflowLocked || checkingExtraction || browserPending || pending.current || !project?.code
      || (!uncertain && (stale || conflict || extractionStale || projectChanged && (!projectCorrectable || filePending)))) return;
    pending.current = true; setBusy(true); setError("");
    const proofChange = browserProof !== undefined ? { browserAutofill: browserProof } : {};
    operation.current ??= latest ? projectChanged
      ? { type: "changeDraftProject", requestId: crypto.randomUUID(), mrfId: latest.id, expectedVersion: expected, projectId,
        draft: proof ? removeMrfProposal(draft, proof) : draft, ...(proof || browserProof === null ? { browserAutofill: null } : {}) }
      : { type: "saveDraft", requestId: crypto.randomUUID(), mrfId: latest.id, expectedVersion: expected, draft, ...proofChange,
        ...(appliedExtraction ? { extractionProposalId: appliedExtraction.id } : {}) }
      : { type: "createDraft", requestId: crypto.randomUUID(), projectId, draft };
    const command = operation.current;
    try {
      const result = await saveMrfDraftAction(command);
      if (result.ok) {
        dirtyRef.current = false;
        const requestPath = `/requests/${result.record.id}`;
        if (command.type === "createDraft") {
          tabFiles.numberDraft(result.record.id);
          router.replace(`${requestPath}/edit?step=${stepPaths[step]}${step === 2 ? "#supporting-pdf-heading" : ""}`);
        } else {
          setSavedHere(result.record);
          setSelectedProject(null);
          setLocal({ draft: result.record.draft, version: result.record.version, dirty: false });
          if (appliedExtraction) setSavedWithAutofill(true);
          setAppliedExtraction(null);
          if (command.type === "changeDraftProject") {
            setBrowserProof(undefined);
          }
          operation.current = null;
          setUncertain(false);
          router.refresh();
        }
      }
      else {
        setError(result.message); setConflict(!!result.conflict); setUncertain(!!result.uncertain);
        setExtractionStale(!!result.extractionStale);
        if (!result.uncertain) operation.current = null;
      }
    } catch { setUncertain(true); setError("The save response was interrupted. Retry this same save before making further changes."); }
    finally { pending.current = false; setBusy(false); live.refresh(); }
  };
  const [newMaterial, setNewMaterial] = useState<DraftMaterial | null>(null);
  const materialValues = (id: string, source?: DraftMaterial): DraftMaterial => ({
    id, name: "", quantity: null, unit: source?.unit ?? "", neededDate: source?.neededDate ?? "",
    purpose: source?.purpose ?? "", location: source?.location ?? "", remarks: source?.remarks ?? "",
  });
  const choosePdf = (file: File | null) => {
    tabFiles.select(fileKey, file);
    setFingerprintError("");
  };
  const discardBrowserAutofill = () => {
    if (!proof) return;
    setLocal({ draft: removeMrfProposal(draft, proof), version: expected, dirty: true });
    setBrowserProof(null);
    setExtractionStale(false);
    operation.current = null;
  };
  const navigationLocked = busy || uncertain || workflowLocked || browserPending;
  const [fileFeedback, setFileFeedback] = useState<MrfPdfFeedback>();
  const submitButton = useRef<HTMLButtonElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const changePdf = () => {
    if (!documentsOnly) changeStep(0);
    pdfInput.current?.click();
  };
  const undoAppliedExtraction = () => {
    if (!appliedExtraction) return;
    setLocal({ draft: removeMrfProposal(draft, appliedExtraction), version: expected, dirty: true });
    setAppliedExtraction(null); setExtractionStale(false); setError(""); operation.current = null;
  };
  const oldAutofill = browserStale || extractionStale || !!appliedExtraction && (stale || deferredUpload && !!browserFile);
  const autofillAction = (proof || appliedExtraction) && <button type="button" className="button secondary"
    disabled={navigationLocked} onClick={proof ? discardBrowserAutofill : undoAppliedExtraction}>
    {oldAutofill ? "Clear old autofill" : "Undo autofill"}
  </button>;
  const draftActions = <>
    <Link className="button secondary" href={latest ? `/requests/${latest.id}` : "/requests"} onClick={() => { if (!latest) choosePdf(null); }}>Cancel</Link>
    {formEditable && <button className="button secondary" type="submit" form="mrf-draft-form" disabled={busy || workflowLocked || checkingExtraction || browserPending || !project?.code || (!uncertain && (stale || conflict || extractionStale || projectChanged && (!projectCorrectable || filePending)))}>{busy ? "Saving…" : uncertain ? "Retry same save" : projectChanged ? "Save project change" : "Save draft"}</button>}
    {autofillAction}
  </>;
  const backAction = step > 0 && !documentsOnly && <button type="button" className="button secondary"
    disabled={navigationLocked} onClick={() => changeStep(step - 1)}>Back</button>;
  return <div className="mrf-walkthrough mrf-wizard-page"><Link className="back-link" href="/requests">Back to material requests</Link>
    <PageHeader title={latest ? `Edit ${latest.ref}` : "New material request"} description={latest ? "Shared project draft" : "MRF number: Assigned on save"}
      actions={latest && <Badge value={latest.status}>{mrfStatusLabel(latest)}</Badge>} />
      <nav aria-label="Request steps"><ol className="request-steps">{steps.map((label, index) => <li key={label}><button type="button" aria-current={step === index ? "step" : undefined} disabled={documentsOnly || index >= step || navigationLocked} onClick={() => changeStep(index)}><span className="request-step-number" aria-hidden="true">{index + 1}</span><span>{label}</span></button></li>)}</ol></nav>
    <div className="mrf-pdf-step" hidden={!showPdf}>
    {latest ? <MrfDocuments key={`documents-${latest.projectId}`} mrfId={latest.id} editable={editable && !projectChanged} onPendingFile={setFilePending}
      deferredUpload={deferredUpload} submissionPdf={submissionPdf}
      localFile={browserFile} localFileHash={selectedHash} allowSelection={step === 0} selectionDisabled={navigationLocked || projectChanged}
      pickerRef={pdfInput} onChangePdf={step === 2 ? changePdf : undefined}
      feedback={step === 2 ? fileFeedback : undefined} retrySubmission={() => submitButton.current?.click()}
      onUploadStarted={() => setOfficialUploadStarted(true)}
      onFileSelected={choosePdf}
      selectedFileControls={<>
        {proof && !browserFile && <p role="status">Select the same PDF to submit the saved autofill.</p>}
        {browserStale && <p role="status">The PDF or project changed. Clear the old autofill to continue manually or extract again. Your edits will stay.</p>}
        <InlineError message={fingerprintError} />
        {step === 0 && intakeAvailable && browserFile && selectedHash && !proof && !appliedExtraction && <BrowserMrfExtraction key={`${latest.version}:${selectedHash}`}
          file={browserFile} sha256={selectedHash} mrfId={latest.id} version={latest.version} projectName={project?.name ?? ""}
          disabled={busy || uncertain || stale || conflict || projectChanged || workflowLocked || filePending} onPending={setBrowserPending}
          onFill={(proposal, id) => {
            const next = fillMrfDraft(draft, proposal, id, () => crypto.randomUUID());
            if (!next.applied.rowIds.length && !Object.keys(next.applied.fields).length) return;
            operation.current = null;
            setBrowserProof({ ...next.applied, sha256: selectedHash, projectId: latest.projectId });
            setLocal({ draft: next.draft, version: expected, dirty: true });
          }} />}
      </>}
      extraction={step === 0 && formEditable && !proof && !browserFile ? revision => <MrfExtraction key={`${latest.version}:${revision}`}
        mrfId={latest.id} version={latest.version} attachmentRevision={revision} projectName={project?.name ?? ""}
        disabled={stale || conflict || busy || uncertain || workflowLocked || filePending} applied={!!appliedExtraction} onChecking={setCheckingExtraction}
        onFill={(proposal, id) => {
          const next = fillMrfDraft(draft, proposal, id, () => crypto.randomUUID());
          if (!next.applied.rowIds.length && !Object.keys(next.applied.fields).length) return false;
          operation.current = null;
          setAppliedExtraction(next.applied);
          setLocal({ draft: next.draft, version: expected, dirty: true });
          return true;
      }} /> : undefined} /> : <section className="panel mrf-uploader">
      <header className="mrf-uploader-header"><h2 id="supporting-pdf-heading" tabIndex={-1}>Supporting PDF</h2>
        <p>Combine the source MRF, key plan and work scope in one PDF.</p></header>
      <MrfPdfPicker file={browserFile} onSelect={choosePdf} disabled={navigationLocked} inputRef={pdfInput}
        showDropzone={step === 0} changeAction={step === 2 && <button type="button" className="button secondary"
          disabled={navigationLocked} onClick={changePdf}>Change PDF</button>} />
      {step === 2 && !browserFile && <button type="button" className="button secondary" disabled={navigationLocked} onClick={changePdf}>Choose PDF</button>}
      {step === 2 ? <p>Save the draft to assign its permanent MRF number before submitting.</p>
        : autofillConfigured && <p>Save the draft to enable optional PDF autofill.</p>}
    </section>}
    </div>
    <form id="mrf-draft-form" className="form-stack request-wizard shared-mrf-editor" data-review={step === 2} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="request-step-heading mrf-aligned-row">
        <h2 ref={heading} tabIndex={-1}>{steps[step]}</h2>
        {step === 0 && !projectChanged && latest && !projectCorrectable &&
          <p className="mrf-aligned-note">Project changes are available before the first PDF upload or submission.</p>}
      </div>
      <fieldset disabled={!formEditable || workflowLocked || busy || uncertain || checkingExtraction || !project && !!latest}>
        {step === 0 && <section className="panel"><div className="form-grid">
          <Field label="Project"><select id="mrf-field-projectId" name="projectId" required value={projectId} disabled={!!latest && (!projectCorrectable || filePending || browserPending)} onChange={event => { setSelectedProject(event.target.value); change({ ...draft, scopeId: null }); }}><option value="" disabled={!!latest}>Choose an assigned project</option>{data.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
          {projectChanged && <p role="status">Saving assigns a new MRF number and clears the scope.{proof ? " Untouched autofill is cleared. Your entries and edits carry over." : " The other details and materials carry over."}</p>}
          <Field label="Scope of work"><select id="mrf-field-scopeId" value={draft.scopeId ?? ""} disabled={projectChanged} onChange={event => change({ ...draft, scopeId: event.target.value || null })}><option value="">Unassigned</option>{project?.scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.name}</option>)}</select></Field>
          <Field label="Request date"><input id="mrf-field-requestDate" type="date" value={draft.requestDate} onChange={event => change({ ...draft, requestDate: event.target.value })} /></Field>
          {detailFields.map(key => <Field label={labels[key]} key={key}>{key === "specialInstructions" ? <textarea maxLength={4000} value={draft[key]} onChange={event => change({ ...draft, [key]: event.target.value })} /> : <input id={`mrf-field-${key}`} name={key} maxLength={4000} value={draft[key]} onChange={event => change({ ...draft, [key]: event.target.value })} />}</Field>)}
        </div></section>}
        {step === 1 && <section className="panel mrf-material-panel">
          <MaterialList items={draft.items} edit={setSelected} remove={id => change({ ...draft, items: draft.items.filter(item => item.id !== id) })}
            add={() => { setCopySource(""); setNewMaterial(materialValues(crypto.randomUUID())); }} />
        </section>}
      </fieldset>
      {(step !== 2 || !latest) && <InlineError message={error} />}
      <InlineError message={fieldError} />
      {!editable && <p role="status">This request is locked by its current workflow state. Your unsaved input remains visible. A PM must return submitted work before it can be edited.</p>}
      {latest?.correctionKind === "documents" && <p role="status">Supporting-PDF-only correction: the form and scope remain locked.</p>}
      {(stale || conflict) && latest && <section className="panel" role="status"><h2>Review saved changes</h2><p>Your input is preserved. Latest saved by {latest.updaterName}. Review the differences, reconcile your draft, then save.</p><DraftDifferences local={draft} saved={latest.draft} /><button type="button" className="button secondary" disabled={!!appliedExtraction || checkingExtraction || busy || uncertain} onClick={() => { setLocal({ draft, version: latest.version, dirty: true }); setConflict(false); setError(""); operation.current = null; }}>I reviewed the latest MRF; keep my draft</button><button type="button" className="button secondary" disabled={checkingExtraction || busy || uncertain} onClick={() => {
        setLocal({ draft: latest.draft, version: latest.version, dirty: false }); setConflict(false); setError("");
        setAppliedExtraction(null); setBrowserProof(undefined); setSelectedProject(null); setExtractionStale(false); operation.current = null;
      }}>Discard my input and use saved draft</button></section>}
      {(appliedExtraction && oldAutofill || step === 1 && browserStale) &&
        <p role="status">The draft, PDF or autofill changed. Clear the old autofill to keep working on your other edits.</p>}
      {!project?.code && <p role="status">Choose an assigned project with a configured document code before saving.</p>}
    </form>
    {step === 2 && <>
      <section className="mrf-review-summary" aria-labelledby="mrf-review-details">
        <div className="mrf-aligned-row"><h2 id="mrf-review-details">Request details</h2>{formEditable && <button type="button" className="text-link" disabled={navigationLocked} onClick={() => changeStep(0)}>Edit details</button>}</div>
        <div className="panel">
          <DraftSummary draft={draft} projectId={projectId} data={data} showMaterials={false} formLayout />
        </div>
      </section>
      <section className="panel mrf-review-summary" aria-labelledby="mrf-review-materials">
        <div className="mrf-aligned-row"><h3 id="mrf-review-materials">Materials</h3>{formEditable && <button type="button" className="text-link" disabled={navigationLocked} onClick={() => changeStep(1)}>Edit materials</button>}</div>
        <MaterialList items={draft.items} />
      </section>
    </>}
    {(step < 2 || !latest) && <div className="form-actions request-wizard-actions">
      <div>{draftActions}</div>
      <div>
        {backAction}
        {step < 2 && <button type="button" className="button primary" disabled={navigationLocked} onClick={() => { if (validateStep(step)) changeStep(step + 1); }}>Next</button>}
      </div>
    </div>}
    <div className="mrf-submit-step" hidden={step !== 2}>
      {latest && <MrfReview key={`review-${latest.projectId}-${savedHere?.version ?? ""}`} saved={latest} role={data.role} draft={draft} expectedVersion={expected}
        extractionProposalId={appliedExtraction?.id} onExtractionStale={() => setExtractionStale(true)}
        confirmAutofill={!!(proof || appliedExtraction || savedWithAutofill)} reviewedFile={browserFile}
        onFileFeedback={setFileFeedback} submitRef={submitButton}
        wizardActions={{ leading: draftActions, back: backAction, feedback: <InlineError message={error} /> }}
        beforeSubmit={() => {
          if (!validateStep(0) || !validateStep(1)) return false;
          return true;
        }}
        browserAutofill={browserProof} selectedPdfName={deferredUpload ? browserFile?.name : undefined}
        prepareAttachment={deferredUpload && browserFile && selectedHash ? async report => {
          if (!submissionPdf.current) throw Error("Select the supporting PDF again.");
          return submissionPdf.current.prepare(report);
        } : undefined}
        disabled={busy || uncertain || stale || conflict || extractionStale || !editable || filePending || checkingExtraction
          || projectChanged || browserPending || browserStale || !!proof && !selectedHash || deferredUpload && !!browserFile && !selectedHash
          || !!appliedExtraction && deferredUpload && !!browserFile}
        onPendingChange={setWorkflowLocked} onSubmitted={() => { choosePdf(null); dirtyRef.current = false; router.push(`/requests/${latest.id}`); router.refresh(); }} />}
    </div>
    <RecordModal open={!!newMaterial} title="Add material" onClose={() => setNewMaterial(null)}>
      {newMaterial && <div className="mrf-add-dialog">
        {draft.items.length > 0 && <Field label="Copy from an existing material">
          <select value={copySource} onChange={event => {
            const source = draft.items.find(item => item.id === event.target.value);
            setCopySource(event.target.value);
            const values = materialValues(newMaterial.id, source);
            setNewMaterial({ ...values, name: newMaterial.name, quantity: newMaterial.quantity });
          }}>
            <option value="">Start blank</option>
            {draft.items.map(item => <option key={item.id} value={item.id}>{shown(item.name)}</option>)}
          </select>
        </Field>}
        <div className="form-grid">
          {materialFields.map(key => <Field label={labels[key]} key={key}><input maxLength={4000} value={newMaterial[key]}
            onChange={event => setNewMaterial({ ...newMaterial, [key]: event.target.value })} /></Field>)}
          <Field label="Quantity"><input inputMode="decimal" value={newMaterial.quantity ?? ""} onChange={event => setNewMaterial({ ...newMaterial, quantity: event.target.value || null })} /></Field>
          <Field label="Date needed"><input type="date" value={newMaterial.neededDate} onChange={event => setNewMaterial({ ...newMaterial, neededDate: event.target.value })} /></Field>
        </div>
        <div className="form-actions">
          <button type="button" className="button secondary" onClick={() => setNewMaterial(null)}>Cancel</button>
          <button type="button" className="button primary" disabled={navigationLocked || !formEditable} onClick={() => {
            change({ ...draft, items: [...draft.items, newMaterial] });
            setNewMaterial(null);
          }}>Add material</button>
        </div>
      </div>}
    </RecordModal>
    <RecordModal open={!!material} title="Material details" initialFocus={invalidMaterialField ? `[name="material-${invalidMaterialField}"]` : undefined} onClose={() => { setSelected(null); setInvalidMaterialField(undefined); }}>{material && <fieldset className="mrf-material-fields" disabled={!formEditable || busy || uncertain}><div className="form-grid">{materialFields.map(key => <Field label={labels[key]} key={key}><input name={`material-${key}`} maxLength={4000} value={material[key]} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, [key]: event.target.value } : item) })} /></Field>)}<Field label="Quantity"><input name="material-quantity" inputMode="decimal" value={material.quantity ?? ""} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, quantity: event.target.value || null } : item) })} /></Field><Field label="Date needed"><input name="material-neededDate" type="date" value={material.neededDate} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, neededDate: event.target.value } : item) })} /></Field></div></fieldset>}</RecordModal>
  </div>;
}

function DraftDifferences({ local, saved }: { local: MrfDraft; saved: MrfDraft }) {
  const keys = ["scopeId", "requestDate", ...detailFields] as const;
  const ids = [...new Set([...local.items.map(item => item.id), ...saved.items.map(item => item.id)])];
  return <><dl>{keys.filter(key => local[key] !== saved[key]).map(key => <div key={key}><dt>{labels[key]}</dt><dd>Saved: {shown(saved[key])} · Yours: {shown(local[key])}</dd></div>)}</dl>
    {ids.map(id => {
      const mine = local.items.find(item => item.id === id), theirs = saved.items.find(item => item.id === id);
      if (JSON.stringify(mine) === JSON.stringify(theirs) && local.items.findIndex(item => item.id === id) === saved.items.findIndex(item => item.id === id)) return null;
      return <div key={id}><h3>{shown(mine?.name || theirs?.name)}</h3><p>Saved row: {theirs ? saved.items.indexOf(theirs) + 1 : "Absent"} · Your row: {mine ? local.items.indexOf(mine) + 1 : "Absent"}</p><dl>{[...materialFields, "quantity", "neededDate"].map(key => <div key={key}><dt>{labels[key as keyof typeof labels]}</dt><dd>Saved: {shown(theirs?.[key as keyof DraftMaterial])} · Yours: {shown(mine?.[key as keyof DraftMaterial])}</dd></div>)}</dl></div>;
    })}</>;
}
