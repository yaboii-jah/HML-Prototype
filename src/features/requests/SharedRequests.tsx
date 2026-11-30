"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { saveMrfDraftAction } from "@/app/(workspace)/requests/actions";
import { RequestLifecycle } from "@/src/features/monitoring/RequestLifecycle";
import type { MonitoringView } from "@/src/domain/monitoring/contracts";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Register } from "@/src/components/ui/Register";
import { Field, InlineError, PageHeader } from "@/src/components/ui/Primitives";
import { MaterialDetailsRow, MaterialDetailsTrigger } from "@/src/components/ui/MaterialDetails";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { MrfDocuments, type MrfSubmissionPdf } from "./MrfDocuments";
import { BrowserMrfExtraction, browserPdfAction, fingerprintPdf } from "./BrowserMrfExtraction";
import { MrfExtraction } from "./MrfExtraction";
import { MrfReview } from "./MrfReview";
import { mrfEditable, mrfStatusLabel, mrfStatuses } from "@/src/domain/requests/workflow";
import { detailFields, emptyMrfDraft, materialFields, type DraftCommand, type DraftMaterial, type MrfDraft, type RequestView, type SavedMrf } from "@/src/domain/requests/drafts";
import { fillMrfDraft, removeMrfProposal, type AppliedExtraction, type BrowserAutofill } from "@/src/domain/requests/extraction";
import { MAX_SUPPORTING_PDF } from "@/src/domain/requests/documents";

const labels = { sourceRef: "Source MRF number", requestDate: "Request date", requestedBy: "Requested by", approvedBy: "Approved by", purchaser: "Purchaser / Procurement Officer", financeOfficer: "Finance Officer", specialInstructions: "Special instructions", name: "Material name", unit: "Unit", purpose: "Purpose", location: "Delivery location", remarks: "Remarks", neededDate: "Date needed", quantity: "Quantity", scopeId: "Scope of work" };
const availability = "Save incomplete work as a draft. Submission requires complete requirements and a verified supporting PDF.";
const shown = (value: string | null | undefined) => value || "Not recorded";

export function SharedRequests({ initial, mode, id, lifecycle = null }: { initial: RequestView; mode: "register" | "new" | "detail" | "edit"; id?: string; lifecycle?: MonitoringView<"lifecycle"> | null }) {
  const { view } = useFoundationRealtime();
  const data = view?.kind === "requests" ? view.data : initial;
  const saved = data.requests.find(request => request.id === id);
  if (mode === "register") return <RequestRegister data={data} />;
  if (mode !== "new" && !saved) return <><PageHeader title="Material request unavailable" description="This record does not exist or is outside your current project access." /><Link href="/requests">Return to material requests</Link></>;
  if (mode === "detail" && saved) return <RequestDetail saved={saved} data={data} lifecycle={lifecycle} />;
  if (data.role !== "Site Personnel") return <><PageHeader title="Read-only access" description="Only currently assigned Site Personnel can create or edit MRF drafts." /><Link href={saved ? `/requests/${saved.id}` : "/requests"}>Return to material requests</Link></>;
  return <DraftEditor key={id ?? "new"} latest={saved} data={data} />;
}

function RequestRegister({ data }: { data: RequestView }) {
  const [search, setSearch] = useState(""), [project, setProject] = useState(""), [needed, setNeeded] = useState(""), [sort, setSort] = useState("recent");
  const [status, setStatus] = useState("");
  const earliest = (request: SavedMrf) => request.draft.items.map(item => item.neededDate).filter(Boolean).sort()[0] ?? "9999-12-31";
  const rows = data.requests.filter(request => (!project || request.projectId === project) && (!status || request.status === status)
    && (!needed || request.draft.items.some(item => item.neededDate && item.neededDate <= needed))
    && `${request.ref} ${request.draft.items.map(item => item.name).join(" ")}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (sort === "needed" ? earliest(a).localeCompare(earliest(b)) : b.updatedAt.localeCompare(a.updatedAt)) || a.id.localeCompare(b.id));
  return <>
    <PageHeader title="Material requests" description="Shared project material requests" actions={data.role === "Site Personnel" && <Link className="button primary" href="/requests/new">New MRF</Link>} />
    <Register rows={rows} unit="requests" resetKey={`${search}|${project}|${needed}|${sort}|${status}`} empty="No saved drafts match this view. Assigned Site Personnel can create a new MRF."
      filters={<><Field label="Search"><input type="search" value={search} placeholder="MRF number or material" onChange={event => setSearch(event.target.value)} /></Field>
        <Field label="Project"><select value={project} onChange={event => setProject(event.target.value)}><option value="">All permitted projects</option>{data.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
        <Field label="Status"><select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{mrfStatuses.map(value => <option key={value} value={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</option>)}</select></Field>
        <Field label="Needed by"><input type="date" value={needed} onChange={event => setNeeded(event.target.value)} /></Field>
        <Field label="Sort"><select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">Recently updated</option><option value="needed">Earliest needed</option></select></Field></>}
      headers={<><th scope="col">MRF</th><th scope="col">Project</th><th scope="col">Materials</th><th scope="col">Status</th><th scope="col">Updated</th></>}
      renderRow={request => <tr key={request.id}><td><Link href={`/requests/${request.id}`}>{request.ref}</Link></td><td>{data.projects.find(project => project.id === request.projectId)?.name}</td><td>{request.draft.items.length ? request.draft.items.map(item => shown(item.name)).join(", ") : "No materials yet"}</td><td>{mrfStatusLabel(request)}</td><td><time dateTime={request.updatedAt}>{new Date(request.updatedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time></td></tr>} />
  </>;
}

function DraftSummary({ draft, projectId, data }: { draft: MrfDraft; projectId: string; data: RequestView }) {
  const project = data.projects.find(project => project.id === projectId);
  return <><dl className="mrf-draft-summary"><div><dt>Project</dt><dd>{shown(project?.name)}</dd></div><div><dt>Scope of work</dt><dd>{draft.scopeId ? shown(project?.scopes.find(scope => scope.id === draft.scopeId)?.name) : "Unassigned"}</dd></div>
    <div><dt>Request date</dt><dd>{shown(draft.requestDate)}</dd></div>{detailFields.map(key => <div key={key}><dt>{labels[key]}</dt><dd>{shown(draft[key])}</dd></div>)}</dl>
    <MaterialList items={draft.items} />
  </>;
}
function RequestDetail({ saved, data, lifecycle }: { saved: SavedMrf; data: RequestView; lifecycle: MonitoringView<"lifecycle"> | null }) {
  const [filePending, setFilePending] = useState(false);
  const purchasingHref = `/requests/${saved.id}/purchasing`;
  return <><Link className="back-link" href="/requests">Back to material requests</Link><PageHeader title={saved.ref} description={mrfStatusLabel(saved)} actions={data.role === "Site Personnel" && mrfEditable(saved) && <Link className="button primary" href={`/requests/${saved.id}/edit`}>Edit draft</Link>} />
    {data.role === "Procurement" && (
      <nav className="panel" aria-labelledby="procurement-heading">
        <h2 id="procurement-heading">Procurement</h2>
        <div className="button-row">
          <Link className="button secondary" href={`/stock-transfers/source/${saved.id}`} prefetch={false}>Check site stock</Link>
          <Link className="button secondary" href={`/requests/${saved.id}/quotes`} prefetch={false}>Upload &amp; review</Link>
          <Link className="button secondary" href={`${purchasingHref}#compare-and-award`} prefetch={false}>Compare &amp; award</Link>
          <Link className="button secondary" href={`${purchasingHref}#po-preparation`} prefetch={false}>PO preparation</Link>
        </div>
      </nav>
    )}
    <section className="panel"><h2>Request details</h2><DraftSummary draft={saved.draft} projectId={saved.projectId} data={saved.submitted ? { ...data, projects: data.projects.map(project => project.id === saved.projectId ? { ...project, name: saved.submitted!.projectName } : project) } : data} /></section>
    <RequestLifecycle key={saved.id} target={saved.id} initial={lifecycle} />
    <section className="panel"><h2>Recorded responsibility</h2><p>Created by {saved.creatorName} · <time dateTime={saved.createdAt}>{new Date(saved.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time></p><p>Latest editor: {saved.updaterName} · <time dateTime={saved.updatedAt}>{new Date(saved.updatedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time></p><p className="muted">Printed signatory names do not establish approval or submission.</p></section>
    <MrfDocuments mrfId={saved.id} editable={data.role === "Site Personnel" && mrfEditable(saved)} archiveManager={data.role === "Project Manager"} onPendingFile={setFilePending} />
    <MrfReview saved={saved} role={data.role} disabled={filePending} />
    {data.role !== "Site Personnel" && data.role !== "Procurement" && (
      <>
        <Link className="button secondary" href={`/requests/${saved.id}/quotes`}>Supplier quotations</Link>
        <Link className="button secondary" href={purchasingHref}>Comparisons and purchasing</Link>
      </>
    )}
    <p className="muted">{availability}</p></>;
}

function MaterialList({ items, edit, remove, move }: { items: DraftMaterial[]; edit?: (id: string) => void; remove?: (id: string) => void; move?: (id: string, offset: number) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const item = items.find(item => item.id === selected);
  const visible = items.filter(item => `${item.name} ${item.unit} ${item.purpose} ${item.location} ${item.remarks}`.toLowerCase().includes(search.toLowerCase()));
  if (!items.length) return <p className="muted">No materials added. A draft can be saved without materials.</p>;
  return <><Register className="mrf-material-list" embedded rows={visible} unit="materials" resetKey={search} empty={search ? "No materials match this search." : "No materials added. A draft can be saved without materials."}
    filters={<Field label="Search materials"><input type="search" value={search} onChange={event => setSearch(event.target.value)} /></Field>}
    headers={<><th scope="col">Material</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Date needed</th>{edit && <th scope="col">Actions</th>}</>}
    renderRow={(item) => <MaterialDetailsRow key={item.id} onOpen={() => edit ? edit(item.id) : setSelected(item.id)}><td><MaterialDetailsTrigger onClick={() => edit ? edit(item.id) : setSelected(item.id)}>{shown(item.name)}</MaterialDetailsTrigger></td><td>{shown(item.quantity)}</td><td>{shown(item.unit)}</td><td>{shown(item.neededDate)}</td>{edit && <td><button type="button" className="button secondary" onClick={() => edit(item.id)}>Edit</button><button type="button" className="button secondary" onClick={() => remove?.(item.id)}>Remove</button><button type="button" className="button secondary" aria-label={`Move ${shown(item.name)} up`} disabled={items[0]?.id === item.id} onClick={() => move?.(item.id, -1)}>Up</button><button type="button" className="button secondary" aria-label={`Move ${shown(item.name)} down`} disabled={items.at(-1)?.id === item.id} onClick={() => move?.(item.id, 1)}>Down</button></td>}</MaterialDetailsRow>} />
    <RecordModal open={!!item} title={shown(item?.name)} onClose={() => setSelected(null)}>{item && <dl className="mrf-draft-summary">{materialFields.map(key => <div key={key}><dt>{labels[key]}</dt><dd>{shown(item[key])}</dd></div>)}</dl>}</RecordModal>
  </>;
}

function DraftEditor({ latest: serverRecord, data }: { latest?: SavedMrf; data: RequestView }) {
  const router = useRouter(), live = useFoundationRealtime();
  const [savedHere, setSavedHere] = useState<SavedMrf>();
  const latest = savedHere && serverRecord && BigInt(savedHere.version) > BigInt(serverRecord.version) ? savedHere : serverRecord;
  const [local, setLocal] = useState({ draft: latest?.draft ?? emptyMrfDraft(), version: latest?.version ?? "", dirty: false });
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const projectId = selectedProject ?? latest?.projectId ?? "";
  const [step, setStep] = useState(0), [selected, setSelected] = useState<string | null>(null), [copySource, setCopySource] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [conflict, setConflict] = useState(false), [uncertain, setUncertain] = useState(false);
  const [workflowLocked, setWorkflowLocked] = useState(false);
  const [filePending, setFilePending] = useState(false);
  const [appliedExtraction, setAppliedExtraction] = useState<AppliedExtraction | null>(null);
  const [checkingExtraction, setCheckingExtraction] = useState(false);
  const [extractionStale, setExtractionStale] = useState(false);
  const [intakeAvailable, setIntakeAvailable] = useState(false);
  const [browserFile, setBrowserFile] = useState<File | null>(null);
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
  const formEditable = editable && latest?.correctionKind !== "documents";
  const project = data.projects.find(project => project.id === projectId);
  const projectChanged = !!latest && latest.projectId !== projectId;
  const projectCorrectable = latest?.projectCorrectable === true && !officialUploadStarted;
  const mrfId = latest?.id;
  const proof = browserProof === undefined ? latest?.browserAutofill : browserProof;
  const selectedHash = fingerprint?.file === browserFile ? fingerprint?.sha256 : undefined;
  const browserStale = !!proof && (extractionStale || proof.projectId !== latest?.projectId || !!selectedHash && proof.sha256 !== selectedHash);
  const deferredUpload = formEditable && (intakeAvailable || !!proof);
  const material = draft.items.find(item => item.id === selected);
  useEffect(() => {
    if (!mrfId || !formEditable) return;
    const controller = new AbortController();
    void browserPdfAction({ type: "available", mrfId }, controller.signal).then(status => {
      if (!controller.signal.aborted) setIntakeAvailable(status.available === true);
    }).catch(() => { if (!controller.signal.aborted) setIntakeAvailable(false); });
    return () => controller.abort();
  }, [mrfId, formEditable]);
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
    setLocal({ draft: next, version: expected, dirty: true });
  };
  const changeStep = (index: number) => { setStep(index); queueMicrotask(() => heading.current?.focus()); };
  const save = async () => {
    if (!formEditable || workflowLocked || checkingExtraction || browserPending || pending.current || !project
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
          router.replace(`${requestPath}/edit#supporting-pdf-heading`);
        } else if (command.type === "changeDraftProject") {
          setSavedHere(result.record);
          setSelectedProject(null);
          setLocal({ draft: result.record.draft, version: result.record.version, dirty: false });
          setBrowserFile(null);
          setBrowserProof(undefined);
          operation.current = null;
          setUncertain(false);
          router.refresh();
        } else {
          router.push(requestPath);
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
  const addMaterial = (copy = false) => {
    const source = copy ? draft.items.find(item => item.id === copySource) : null;
    const item: DraftMaterial = { id: crypto.randomUUID(), name: "", quantity: null, unit: source?.unit ?? "", neededDate: source?.neededDate ?? "", purpose: source?.purpose ?? "", location: source?.location ?? "", remarks: source?.remarks ?? "" };
    change({ ...draft, items: [...draft.items, item] }); setSelected(item.id);
  };
  const discardBrowserAutofill = () => {
    if (!proof) return;
    setLocal({ draft: removeMrfProposal(draft, proof), version: expected, dirty: true });
    setBrowserProof(null);
    setExtractionStale(false);
    operation.current = null;
  };
  return <><Link className="back-link" href={latest ? `/requests/${latest.id}` : "/requests"}>Back to material requests</Link>
    <PageHeader title={latest ? `Edit ${latest.ref}` : "New material request"} description={latest ? "Shared project draft" : "MRF number: Assigned on save"} />
    <form className="form-stack request-wizard shared-mrf-editor" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      <nav aria-label="Request steps"><ol className="request-steps">{["Details", "Materials", "Review draft"].map((label, index) => <li key={label}><button type="button" aria-current={step === index ? "step" : undefined} onClick={() => changeStep(index)}><span className="request-step-number" aria-hidden="true">{index + 1}</span><span>{label}</span></button></li>)}</ol></nav>
      <div className="request-step-heading"><h2 ref={heading} tabIndex={-1}>{["Details", "Materials", "Review draft"][step]}</h2><p>Incomplete fields may be saved. Printed names do not establish authority.</p></div>
      <fieldset disabled={!formEditable || workflowLocked || busy || uncertain || checkingExtraction || !project && !!latest}>
        {step === 0 && <section className="panel"><div className="form-grid">
          <Field label="Project"><select name="projectId" required value={projectId} disabled={!!latest && (!projectCorrectable || filePending || browserPending)} onChange={event => { setSelectedProject(event.target.value); change({ ...draft, scopeId: null }); }}><option value="" disabled={!!latest}>Choose an assigned project</option>{data.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></Field>
          {projectChanged && <p role="status">Saving assigns a new MRF number and clears the scope.{proof ? " Untouched autofill is cleared. Your entries and edits carry over." : " The other details and materials carry over."}</p>}
          {!projectChanged && latest && !projectCorrectable && <p className="muted">Project changes are available before the first PDF upload or submission.</p>}
          <Field label="Scope of work"><select value={draft.scopeId ?? ""} disabled={projectChanged} onChange={event => change({ ...draft, scopeId: event.target.value || null })}><option value="">Unassigned</option>{project?.scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.name}</option>)}</select></Field>
          <Field label="Request date"><input type="date" value={draft.requestDate} onChange={event => change({ ...draft, requestDate: event.target.value })} /></Field>
          {detailFields.map(key => <Field label={labels[key]} key={key}>{key === "specialInstructions" ? <textarea maxLength={4000} value={draft[key]} onChange={event => change({ ...draft, [key]: event.target.value })} /> : <input name={key} maxLength={4000} value={draft[key]} onChange={event => change({ ...draft, [key]: event.target.value })} />}</Field>)}
        </div></section>}
        {step === 1 && <section className="panel"><div className="material-add-source"><button type="button" className="button secondary" onClick={() => addMaterial()}>Add material</button><Field label="Copy from"><select aria-label="Copy from material" value={copySource} onChange={event => setCopySource(event.target.value)}><option value="">Choose a material</option>{draft.items.map((item, index) => <option key={item.id} value={item.id}>Material {index + 1} — {shown(item.name)}</option>)}</select></Field><button type="button" className="button secondary" disabled={!draft.items.some(item => item.id === copySource)} onClick={() => addMaterial(true)}>Add with copied details</button></div>
          <MaterialList items={draft.items} edit={setSelected} remove={id => change({ ...draft, items: draft.items.filter(item => item.id !== id) })} move={(id, offset) => {
            const items = [...draft.items], index = items.findIndex(item => item.id === id), destination = index + offset;
            if (index < 0 || destination < 0 || destination >= items.length) return;
            [items[index], items[destination]] = [items[destination], items[index]]; change({ ...draft, items });
          }} />
        </section>}
        {step === 2 && <section className="panel"><DraftSummary draft={draft} projectId={projectId} data={data} /><p className="muted">{availability}</p></section>}
      </fieldset>
      <InlineError message={error} />
      {!editable && <p role="status">This request is locked by its current workflow state. Your unsaved input remains visible. A PM must return submitted work before it can be edited.</p>}
      {latest?.correctionKind === "documents" && <p role="status">Supporting-PDF-only correction: the form and scope remain locked.</p>}
      {(stale || conflict) && latest && <section className="panel" role="status"><h2>Review saved changes</h2><p>Your input is preserved. Latest saved by {latest.updaterName}. Review the differences, reconcile your draft, then save.</p><DraftDifferences local={draft} saved={latest.draft} /><button type="button" className="button secondary" disabled={!!appliedExtraction || checkingExtraction || busy || uncertain} onClick={() => { setLocal({ draft, version: latest.version, dirty: true }); setConflict(false); setError(""); operation.current = null; }}>I reviewed the latest MRF; keep my draft</button><button type="button" className="button secondary" disabled={checkingExtraction || busy || uncertain} onClick={() => {
        setLocal({ draft: latest.draft, version: latest.version, dirty: false }); setConflict(false); setError("");
        setAppliedExtraction(null); setBrowserProof(undefined); setSelectedProject(null); setExtractionStale(false); operation.current = null;
      }}>Discard my input and use saved draft</button></section>}
      {appliedExtraction && <div className="mrf-extraction-notice">
        {(extractionStale || stale) && <p role="status">The draft, PDF or autofill changed. Undo autofill to keep working on your other edits.</p>}
        <button type="button" className="button secondary" disabled={busy || uncertain || workflowLocked} onClick={() => {
          setLocal({ draft: removeMrfProposal(draft, appliedExtraction), version: expected, dirty: true });
          setAppliedExtraction(null); setExtractionStale(false); setError(""); operation.current = null;
        }}>Undo autofill</button>
      </div>}
      {!project?.code && <p role="status">Choose an assigned project with a configured document code before saving.</p>}
      <div className="form-actions request-wizard-actions"><div><Link className="button secondary" href={latest ? `/requests/${latest.id}` : "/requests"}>Cancel</Link><button className="button primary" disabled={!formEditable || busy || workflowLocked || checkingExtraction || browserPending || !project?.code || (!uncertain && (stale || conflict || extractionStale || projectChanged && (!projectCorrectable || filePending)))}>{busy ? "Saving…" : uncertain ? "Retry same save" : projectChanged ? "Save project change" : "Save draft"}</button></div><div>{step > 0 && <button type="button" className="button secondary" onClick={() => changeStep(step - 1)}>Back</button>}{step < 2 && <button type="button" className="button secondary" onClick={() => changeStep(step + 1)}>Next</button>}</div></div>
    </form>
    {latest && <MrfReview key={`review-${latest.projectId}`} saved={latest} role={data.role} draft={draft} expectedVersion={expected}
      extractionProposalId={appliedExtraction?.id} onExtractionStale={() => setExtractionStale(true)}
      browserAutofill={browserProof} selectedPdfName={deferredUpload ? browserFile?.name : undefined}
      prepareAttachment={deferredUpload && browserFile && selectedHash ? async () => {
        if (!submissionPdf.current) throw Error("Select the supporting PDF again.");
        return submissionPdf.current.prepare();
      } : undefined}
      disabled={busy || uncertain || stale || conflict || extractionStale || !editable || filePending || checkingExtraction
        || projectChanged || browserPending || browserStale || !!proof && !selectedHash || deferredUpload && !!browserFile && !selectedHash
        || !!appliedExtraction && deferredUpload && !!browserFile}
      onPendingChange={setWorkflowLocked} onSubmitted={() => { dirtyRef.current = false; router.push(`/requests/${latest.id}`); router.refresh(); }} />}
    {latest ? <MrfDocuments key={`documents-${latest.projectId}`} mrfId={latest.id} editable={editable && !projectChanged && !workflowLocked} onPendingFile={setFilePending}
      deferredUpload={deferredUpload} submissionPdf={submissionPdf}
      preventImmediateUpload={browserPending || !!proof}
      onUploadStarted={() => setOfficialUploadStarted(true)}
      onFileSelected={file => { setBrowserFile(file); setFingerprintError(""); }}
      selectedFileControls={<>
        {proof && !browserFile && <p role="status">Select the same PDF to submit the saved autofill.</p>}
        {browserStale && <div role="status"><p>The PDF or project changed. Clear the old autofill to continue manually or extract again. Your edits will stay.</p>
          <button type="button" className="button secondary" disabled={busy || uncertain || workflowLocked} onClick={discardBrowserAutofill}>Clear old autofill</button></div>}
        {proof && !browserStale && <button type="button" className="button secondary" disabled={busy || uncertain || workflowLocked} onClick={discardBrowserAutofill}>Undo autofill</button>}
        <InlineError message={fingerprintError} />
        {intakeAvailable && browserFile && selectedHash && !proof && !appliedExtraction && <BrowserMrfExtraction key={`${latest.version}:${selectedHash}`}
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
      extraction={formEditable && !proof && (!deferredUpload || !browserFile) ? revision => <MrfExtraction key={`${latest.version}:${revision}`}
        mrfId={latest.id} version={latest.version} attachmentRevision={revision} projectName={project?.name ?? ""}
        disabled={stale || conflict || busy || uncertain || workflowLocked || filePending} applied={!!appliedExtraction} onChecking={setCheckingExtraction}
        onFill={(proposal, id) => {
          const next = fillMrfDraft(draft, proposal, id, () => crypto.randomUUID());
          if (!next.applied.rowIds.length && !Object.keys(next.applied.fields).length) return false;
          operation.current = null;
          setAppliedExtraction(next.applied);
          setLocal({ draft: next.draft, version: expected, dirty: true });
          return true;
        }} /> : undefined} /> : <section className="panel"><h2>Supporting PDF</h2><p>Save this draft first to assign its permanent MRF number, then attach the PDF.</p></section>}
    <RecordModal open={!!material} title="Material details" onClose={() => setSelected(null)}>{material && <fieldset className="mrf-material-fields" disabled={!formEditable || busy || uncertain}><div className="form-grid">{materialFields.map(key => <Field label={labels[key]} key={key}><input name={`material-${key}`} maxLength={4000} value={material[key]} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, [key]: event.target.value } : item) })} /></Field>)}<Field label="Quantity"><input inputMode="decimal" value={material.quantity ?? ""} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, quantity: event.target.value || null } : item) })} /></Field><Field label="Date needed"><input type="date" value={material.neededDate} onChange={event => change({ ...draft, items: draft.items.map(item => item.id === material.id ? { ...item, neededDate: event.target.value } : item) })} /></Field></div></fieldset>}</RecordModal>
  </>;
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
