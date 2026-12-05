"use client";

import { useId, useRef, useState } from "react";
import { QUOTE_MIMES } from "@/src/domain/quotations/drafts";

type UploadFile = Pick<File, "name" | "size" | "type">;
export type UploadGroup<F extends UploadFile> = {
  id: string; files: F[];
  status: "ready" | "processing" | "failed" | "completed" | "resumable" | "review" | "stale";
  name?: string; error?: string;
  canAddFiles?: boolean; canArrangeFiles?: boolean; canReview?: boolean; canExtract?: boolean;
};
export type QuotationUploadGroup = UploadGroup<File> & { status: "ready" | "processing" | "failed" | "completed" };
type Props<G extends UploadGroup<UploadFile>> = {
  groups: G[]; locked: boolean;
  allowUploads?: boolean; allowManual?: boolean; notice?: string; error?: string; progress?: string;
  onAdd: () => string; onFiles: (group: G, files: File[]) => void;
  onOrder: (group: G, files: G["files"]) => void;
  onRemove: (group: G, position: number) => void | Promise<void>;
  onRemoveFile: (group: G, position: number) => void | Promise<void>;
  onManual: () => void | Promise<void>; onManualGroup?: (group: G) => void | Promise<void>;
  onReview?: (group: G) => void; onRetry?: (group: G) => void;
  onExtract: () => void | Promise<void>;
};
const statusFor = (group: UploadGroup<UploadFile>) => !group.files.length && group.status === "ready" ? "empty" : group.status;
const statusLabels = { empty: "Needs files", ready: "Ready", processing: "Extracting", failed: "Failed", completed: "Draft created", resumable: "Upload incomplete", review: "Ready for review", stale: "Unavailable" };
const groupName = (group: UploadGroup<UploadFile>, position: number) => group.name || `Supplier quotation ${position + 1}`;
const sizeText = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
function Status({ group }: { group: UploadGroup<UploadFile> }) {
  const status = statusFor(group);
  return <span className={`badge ${status === "failed" ? "bad" : status === "completed" || status === "review" ? "good" : status === "empty" || status === "resumable" ? "warn" : ""}`}>{statusLabels[status]}</span>;
}
function Arrow({ down = false, horizontal = false }: { down?: boolean; horizontal?: boolean }) {
  const path = horizontal ? down ? "m9 6 6 6-6 6" : "m15 6-6 6 6 6" : down ? "M12 4v16m-6-6 6 6 6-6" : "M12 20V4m-6 6 6-6 6 6";
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;
}

export function SupplierQuotationUploads<G extends UploadGroup<UploadFile>>({ groups, locked, allowUploads = true, allowManual = true, notice, error, progress, onAdd, onFiles, onOrder, onRemove, onRemoveFile, onManual, onManualGroup, onReview, onRetry, onExtract }: Props<G>) {
  const detailId = useId();
  const [selectedId, setSelectedId] = useState(""), [search, setSearch] = useState(""), [filter, setFilter] = useState("all"), [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10), [detailsOpen, setDetailsOpen] = useState(false), [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0), detailHeading = useRef<HTMLHeadingElement>(null), searchInput = useRef<HTMLInputElement>(null);
  const query = search.trim().toLowerCase();
  const filtered = groups.map((group, position) => ({ group, position })).filter(({ group, position }) => (!query || `${groupName(group, position)} ${group.files.map(file => file.name).join(" ")}`.toLowerCase().includes(query)) && (filter === "all" || statusFor(group) === filter));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(page, pages), start = (currentPage - 1) * pageSize;
  const rows = filtered.slice(start, start + pageSize);
  const active = rows.find(row => row.group.id === selectedId) || rows[0];
  const extractable = groups.filter(group => group.canExtract ?? (group.files.length > 0 && ["ready", "failed"].includes(group.status)));
  const eligible = extractable.length;
  const ready = extractable.filter(group => group.status !== "failed").length;
  const failed = groups.filter(group => group.status === "failed").length;
  const select = (id: string) => {
    setSelectedId(id); setDetailsOpen(true); dragDepth.current = 0; setDragActive(false);
    requestAnimationFrame(() => { if (window.matchMedia("(max-width:1000px)").matches) detailHeading.current?.focus({ preventScroll: true }); });
  };
  const add = () => {
    const id = onAdd(); if (!id) return;
    setSearch(""); setFilter("all"); setPage(Math.floor(groups.length / pageSize) + 1); select(id);
  };
  const changeFilter = (value: string) => { setFilter(value); setPage(1); setSelectedId(""); setDetailsOpen(false); };
  const movePage = (value: number) => { setPage(value); setSelectedId(""); setDetailsOpen(false); };
  return <section className="panel supplier-upload-section">
    <div className="panel-heading"><div><h2>Add supplier quotations</h2><p className="helper-note">Keep each supplier’s files together. Select a group to add and arrange its pages.</p></div><div className="button-row"><button type="button" className="button secondary" disabled={locked || !allowUploads} onClick={add}>+ Supplier quotation group</button><button type="button" className="button secondary" disabled={locked || !allowManual} onClick={() => void onManual()}>Enter manually</button></div></div>
    {notice && <p className="helper-note" role="status">{notice}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {(allowUploads || groups.length > 0) && <div className={`supplier-upload-workbench${detailsOpen && active ? " is-detail-open" : ""}`}>
      <div className="supplier-upload-queue">
        <div className="supplier-queue-tools"><input ref={searchInput} type="search" aria-label="Search supplier quotation groups" placeholder="Search groups or filenames" value={search} disabled={locked} onChange={event => { setSearch(event.target.value); setPage(1); setSelectedId(""); setDetailsOpen(false); }}/><select aria-label="Filter upload group status" value={filter} disabled={locked} onChange={event => changeFilter(event.target.value)}><option value="all">All statuses</option>{Object.entries(statusLabels).filter(([value]) => value === filter || groups.some(group => statusFor(group) === value)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <ul className="supplier-queue-list" aria-label="Supplier quotation groups">{rows.map(({ group, position }) => <li key={group.id}><button type="button" className="supplier-queue-row" aria-pressed={active?.group.id === group.id} aria-controls={detailId} disabled={locked} onClick={() => select(group.id)}><span className="supplier-queue-number">{position + 1}</span><span className="supplier-queue-name"><strong>{groupName(group, position)}</strong><small title={group.files.map(file => file.name).join(", ")}>{group.files.length} {group.files.length === 1 ? "file" : "files"}{group.files[0] ? ` · ${group.files[0].name}` : ""}</small></span><Status group={group}/></button></li>)}{!rows.length && <li className="supplier-queue-empty">{groups.length ? "No groups match your filters." : "Add a supplier group to get started."}</li>}</ul>
        <div className="supplier-queue-pagination"><label>Per page <select aria-label="Supplier groups per page" value={pageSize} disabled={locked} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); setSelectedId(""); setDetailsOpen(false); }}><option value="10">10</option><option value="25">25</option></select></label><span>{filtered.length ? start + 1 : 0}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}</span><div><button type="button" aria-label="Previous supplier groups" disabled={locked || currentPage === 1} onClick={() => movePage(currentPage - 1)}><Arrow horizontal/></button><button type="button" aria-label="Next supplier groups" disabled={locked || currentPage === pages} onClick={() => movePage(currentPage + 1)}><Arrow horizontal down/></button></div></div>
      </div>
      <div id={detailId} className="supplier-upload-detail">
        <button type="button" className="text-link supplier-upload-back" disabled={locked} onClick={() => { setDetailsOpen(false); requestAnimationFrame(() => searchInput.current?.focus({ preventScroll: true })); }}>Back to quotation groups</button>
        {active ? (() => {
          const { group, position } = active;
          const canAddFiles = group.canAddFiles ?? ["ready", "failed"].includes(group.status);
          const canArrange = !locked && allowUploads && (group.canArrangeFiles ?? canAddFiles);
          return <article className={`quote-upload-group status-${group.status}${dragActive ? " is-dragging" : ""}`}>
            <div className="quote-group-header"><div className="quote-group-heading"><div><h3 ref={detailHeading} tabIndex={-1}>{groupName(group, position)}</h3><small>{group.files.length} {group.files.length === 1 ? "file" : "files"} · {sizeText(group.files.reduce((total, file) => total + file.size, 0))}</small></div></div><div className="quote-group-actions"><Status group={group}/><button type="button" className="text-link" disabled={locked || !allowUploads || group.status === "processing"} onClick={() => void onRemove(group, position)}>Remove group</button></div></div>
            {canAddFiles && allowUploads && <div className="quote-group-drop" onDragEnter={event => { event.preventDefault(); if (locked) return; dragDepth.current++; setDragActive(true); }} onDragOver={event => event.preventDefault()} onDragLeave={event => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragActive(false); }} onDrop={event => { event.preventDefault(); dragDepth.current = 0; setDragActive(false); if (!locked) onFiles(group, Array.from(event.dataTransfer.files)); }}><span>{group.status === "resumable" ? "Reselect matching originals to resume" : "Drop PDF or image files here"}<small>Up to 12 files · 20 MB each · 45 MB total</small></span><label className={`button secondary file-button${locked ? " is-disabled" : ""}`}>Choose files<input name="offer-originals" type="file" accept={QUOTE_MIMES.join(",")} multiple disabled={locked} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; if (!locked) onFiles(group, files); }}/></label></div>}
            {group.error && <p className="field-error" role="alert">{group.error}</p>}
            {group.status === "completed" && <p className="helper-note">Draft created. Continue reviewing it in the quotation review queue below.</p>}
            <ol className="quote-file-order supplier-upload-files" hidden={!group.files.length}>{group.files.map((file, index) => <li key={`${file.name}-${index}`}><span className="supplier-upload-file-icon" aria-hidden="true">{file.type === "application/pdf" ? "PDF" : "IMG"}</span><span className="supplier-upload-file-name"><strong title={file.name}>{index + 1}. {file.name}</strong><small>{sizeText(file.size)}</small></span>{canArrange && <span className="button-row"><button type="button" className="supplier-file-move" aria-label={`Move ${file.name} earlier`} disabled={index === 0} onClick={() => onOrder(group, group.files.map((value, order) => order === index - 1 ? file : order === index ? group.files[index - 1] : value))}><Arrow/></button><button type="button" className="supplier-file-move" aria-label={`Move ${file.name} later`} disabled={index === group.files.length - 1} onClick={() => onOrder(group, group.files.map((value, order) => order === index + 1 ? file : order === index ? group.files[index + 1] : value))}><Arrow down/></button><button type="button" className="text-link" aria-label={`Remove ${file.name}`} onClick={() => void onRemoveFile(group, index)}>Delete</button></span>}</li>)}</ol>
            {!group.files.length && <div className="supplier-upload-file-empty"><p className="helper-note">Add this supplier’s quotation files in page order.</p></div>}
            {((onManualGroup && canArrange && group.files.length > 0) || (onReview && group.canReview) || (onRetry && group.status === "failed" && group.canExtract)) && <div className="supplier-upload-detail-actions button-row">
              {onManualGroup && canArrange && group.files.length > 0 && <button type="button" className="button secondary" onClick={() => void onManualGroup(group)}>Enter manually using these files</button>}
              {onReview && group.canReview && <button type="button" className="button secondary" disabled={locked || !allowManual} onClick={() => onReview(group)}>Review quotation</button>}
              {onRetry && group.status === "failed" && group.canExtract && <button type="button" className="button secondary" disabled={locked || !allowUploads} onClick={() => onRetry(group)}>Retry extraction</button>}
            </div>}
          </article>;
        })() : <div className="supplier-upload-detail-empty">{groups.length ? "Select a supplier group or adjust your filters." : "Create a supplier group, then add its quotation files here."}</div>}
      </div>
    </div>}
    {progress && <p className="helper-note" role="status">{progress}</p>}
    {(allowUploads || groups.length > 0) && <div className="quote-queue-footer"><div><span>{groups.length} {groups.length === 1 ? "group" : "groups"} · {ready} ready · {failed} failed</span><small>Extraction includes ready and failed groups across all pages and filters.</small></div><button type="button" className="button primary" disabled={locked || !allowUploads || !eligible} onClick={() => void onExtract()}>{`Extract all ready groups (${eligible})`}</button></div>}
  </section>;
}
