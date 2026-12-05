'use client';

import { procurementHref } from "@/src/domain/purchasing/procurement";
import { RecentHistory } from "@/src/components/ui/RecentHistory";
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Register } from '@/src/components/ui/Register';
import { MrfTimelineEntry } from '@/src/features/requests/MrfTimelineEntry';
import { MrfDisclosureChevron } from '@/src/features/requests/MrfDisclosureChevron';
import { Badge, Field, PageHeader, RecordHeader } from '@/src/components/ui/Primitives';
import { useFoundationRealtime } from '@/src/app-state/FoundationRealtime';
import { transferCommandAction } from '@/app/(workspace)/stock-transfers/actions';
import type { TransferCommand, TransferRecord, TransferStatus, TransferView } from '@/src/domain/transfers/contracts';
import type { MonitoringView } from '@/src/domain/monitoring/contracts';
import { StockSourcingPlanner } from './StockSourcingPlanner';
import { compare, decimal } from '@/src/domain/quotations/decimal';
import type { TransferTripCommand } from '@/src/domain/transfers/trips';
import type { TransferReceiptCommand } from '@/src/domain/transfers/receipts';
import { TransferTrips } from './TransferTrips';
import { TransferActionFeedback, type EvidenceQueue } from './TransferActionModal';

type SavedCommand = TransferCommand|TransferTripCommand|TransferReceiptCommand;
type WithoutRequest<C> = C extends SavedCommand ? Omit<C,'requestId'> : never;
type Command = WithoutRequest<SavedCommand>;
type Action = Exclude<TransferCommand['type'],'submit'>;
type Send = (command:Command)=>Promise<void>;

const labels:Record<TransferStatus,string> = {
  review_pending:'Awaiting destination review', suitable:'Suitable · awaiting release request',
  converted:'Release requested', release_pending:'Awaiting source approval',
  approved:'Approved', rejected:'Rejected', cancelled:'Cancelled',
};
const actions:Record<string,string> = {
  submit:'Submitted', confirmSuitability:'Suitability confirmed', requestRelease:'Release requested',
  approveRelease:'Source release approved', reject:'Rejected', cancel:'Cancelled',
  cancelRemaining:'Undispatched balance cancelled',
};
const statusLabel = (record:TransferRecord) => record.status==='approved'&&record.tripTotals.some(line=>/[1-9]/.test(line.booked)||/[1-9]/.test(line.schedulable))
  ? 'Approved · stock reserved' : labels[record.status];

type TransferFilters = { search: string; source: string; destination: string; status: string };
const emptyFilters: TransferFilters = { search: "", source: "", destination: "", status: "" };

function RecordList({ records, sourcingPage }: { records: TransferRecord[]; sourcingPage: boolean }) {
  const [view, setView] = useState({ filters: emptyFilters, revision: 0 });
  const { search, source, destination, status } = view.filters;
  const query = search.trim().toLowerCase();
  const active = !!(search || source || destination || status);
  const rows = sourcingPage || !active ? records : records.filter(record =>
    (!source || record.source === source) &&
    (!destination || record.destination === destination) &&
    (!status || record.status === status) &&
    (!query || record.ref?.toLowerCase().includes(query) || record.requestRef.toLowerCase().includes(query)));
  const projects = (field: "source" | "destination") => [...new Set(records.map(record => record[field]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const updateFilters = (patch: Partial<TransferFilters>) => {
    setView(current => ({ filters: { ...current.filters, ...patch }, revision: current.revision + 1 }));
  };

  return <Register embedded rows={rows} unit="transfers" tableClassName="live-transfer-register"
    className={sourcingPage ? undefined : "stock-transfer-register"}
    resetKey={String(view.revision)}
    scrollLabel={sourcingPage ? "Stock requests for this MRF table" : "Transfer register table"}
    empty={sourcingPage ? "No stock requests have been sent for this MRF."
      : records.length ? "No transfers match these filters." : "No transfers or suitability reviews are available for this view."}
    filters={!sourcingPage && <>
      <Field label="Search"><input type="search" placeholder="Transfer or MRF number" value={search}
        onChange={event => updateFilters({ search: event.target.value })} /></Field>
      {(["source", "destination"] as const).map(field => {
        const options = projects(field);
        const selected = view.filters[field];
        return <Field key={field} label={field === "source" ? "Source project" : "Destination project"}>
          <select value={selected} onChange={event => updateFilters({ [field]: event.target.value })}>
            <option value="">All projects</option>
            {selected && !options.includes(selected) && <option value={selected}>Previously selected project</option>}
            {options.map(project => <option key={project} value={project}>{project}</option>)}
          </select>
        </Field>;
      })}
      <Field label="Status"><select value={status} onChange={event => updateFilters({ status: event.target.value })}>
        <option value="">All statuses</option>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>
      {active && <button type="button" className="button secondary" onClick={() => updateFilters(emptyFilters)}>Clear filters</button>}
    </>}
    headers={<><th>Record / MRF</th><th>Source</th><th>Destination</th><th>Status</th><th>Trips</th></>}
    renderRow={record => <tr key={record.id}>
      <td><Link className="table-primary" href={`/stock-transfers/${record.id}`}>{record.ref ?? 'Suitability review'}</Link><small>{record.requestRef}</small></td>
      <td>{record.source}</td><td>{record.destination}</td><td><Badge value={statusLabel(record)} /></td>
      <td>{Object.values(record.tripCounts).some(Boolean) ? <>
        {record.tripCounts.scheduled} booked · {record.tripCounts.dispatched} departed
        {record.tripCounts.cancelled > 0 && <small>{record.tripCounts.cancelled} cancelled</small>}
      </> : '—'}</td>
    </tr>} />;
}

function TransferHistory({ record }: { record: TransferRecord }) {
  const { history } = record;
  const renderEvent = (event: TransferRecord['history'][number]) => <MrfTimelineEntry key={event.id}
    title={actions[event.action] ?? event.action} date={event.at} actor={`${event.actorName} · ${event.actorRole}`}>
    {event.reason && <p className="transfer-event-reason">{event.reason}</p>}
    {event.snapshot.lines.length > 0 && <details className="transfer-history-disclosure">
      <summary><MrfDisclosureChevron />Saved quantities</summary>
      <dl className="transfer-event-quantities">{event.snapshot.lines.map(line => <div key={line.id}>
        <dt>{line.requestedName}</dt>
        <dd>{line.proposed} {line.stockUnit} proposed · {line.approved} {line.stockUnit} recorded</dd>
      </div>)}</dl>
    </details>}
  </MrfTimelineEntry>;

  return <section className="panel transfer-history">
    <h2>History</h2>
    {history.length ? <RecentHistory events={history} date={event => event.at}>{events =>
      <ol className="transfer-timeline" role="list">{events.map(renderEvent)}</ol>}
    </RecentHistory> : <p className="muted">No transfer events recorded.</p>}
  </section>;
}

const nextStep: Partial<Record<TransferStatus, string>> = {
  review_pending: "Waiting for the requesting site to confirm suitability.",
  suitable: "Waiting for Procurement to request source release.",
  release_pending: "Waiting for the source site to approve release.",
};

function TransferRoute({ record }: { record: TransferRecord }) {
  return <dl className="live-transfer-route">
    <div><dt>Source</dt><dd>{record.source}</dd></div>
    <div><dt>Destination</dt><dd>{record.destination}</dd></div>
    <div><dt>Material request</dt><dd>{record.requestId ? <Link href={`/requests/${record.requestId}`}>{record.requestRef}</Link> : record.requestRef}</dd></div>
  </dl>;
}

function TransferDetail({ record,busy,send,refresh }: { record:TransferRecord; busy:boolean; send:Send; refresh:()=>void }) {
  const [review,setReview] = useState<{ type:Action; version:string; demand:string|null }|null>(null);
  const [reason,setReason] = useState('');
  const [quantities,setQuantities] = useState<Record<string,string>>({});
  const [confirmed,setConfirmed] = useState(false);
  const line=record.lines[0];
  const stale=!!review&&(review.version!==record.version || (review.type==='requestRelease' && review.demand!==record.demandVersion));
  const reducing=review?.type==='approveRelease'&&record.lines.some(entry=>{
    try { return compare(decimal(quantities[entry.id]),decimal(entry.proposed))<0; } catch { return false; }
  });
  function open(type:Action) {
    setReview({ type,version:record.version,demand:record.demandVersion });
    setQuantities(Object.fromEntries(record.lines.map(l=>[l.id,type==='requestRelease'?l.approved:l.proposed])));
    setConfirmed(false);
    setReason('');
  }
  return <>
    <section className="panel">
      <div className="panel-heading"><h2>Material quantities</h2></div>
      {!record.ready && nextStep[record.status] ? <p className="callout warn" role="status">Approval is paused until the current MRF archive is ready.</p>
        : nextStep[record.status] && <p className="helper-note">{nextStep[record.status]}</p>}
      {record.note && <dl className="stock-route transfer-note"><dt>Transfer note</dt><dd>{record.note}</dd></dl>}
      <div className="table-frame live-transfer-quantities" role="region" aria-label="Transfer material quantities" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Requested material</th><th scope="col">Source stock</th><th scope="col" className="numeric">Proposed</th>
            <th scope="col" className="numeric">{record.status === 'suitable' || record.status === 'converted' ? 'Suitability confirmed' : 'Approved'}</th></tr></thead>
          <tbody>{record.lines.map(line => <tr key={line.id}>
            <th scope="row">{line.requestedName}<small>{line.requestedUnit}</small></th>
            <td>{line.stockName}{line.explanation && <small>{line.explanation}</small>}</td>
            <td className="numeric">{line.proposed} {line.stockUnit}</td>
            <td className="numeric">{['review_pending', 'release_pending'].includes(record.status) ||
              (['rejected', 'cancelled'].includes(record.status) && !/[1-9]/.test(line.approved))
              ? <span aria-label="No approved quantity">—</span> : `${line.approved} ${line.stockUnit}`}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {record.canReview && record.status==='release_pending' && !record.canApprove &&
        <p>Another assigned source reviewer must approve this release.</p>}
      {!review && <div className="form-actions transfer-form-actions">
        {record.canReview && record.status==='review_pending' && <button className="button primary" disabled={busy||!record.ready} onClick={()=>open('confirmSuitability')}>Confirm suitability</button>}
        {record.canReview && record.status==='release_pending' && record.canApprove &&
          <button className="button primary" disabled={busy||!record.ready} onClick={()=>open('approveRelease')}>Approve release</button>}
        {record.canReview && <button className="button secondary" disabled={busy} onClick={()=>open('reject')}>Reject request</button>}
        {record.canRequestRelease && <button className="button primary" disabled={busy||!record.ready} onClick={()=>open('requestRelease')}>Request source release</button>}
        {record.canCancel && <button className="button secondary" disabled={busy} onClick={()=>open('cancel')}>Cancel allocation</button>}
      </div>}
      {review && <form className="stock-transfer-approval-form" onSubmit={event=>{
        event.preventDefault();
        if (stale) return;
        const base={ transferId:record.id,expectedVersion:review.version,reason };
        void send({ ...base,type:review.type,
          ...(review.type==='approveRelease'?{ quantities }:{}),
          ...(review.type==='confirmSuitability'?{ quantity:quantities[line.id],specificationsConfirmed:confirmed }:{}),
          ...(review.type==='requestRelease'?{ quantity:quantities[line.id],expectedDemand:review.demand??undefined }:{}) });
      }}>
        <fieldset disabled={busy}>
          <legend>{actions[review.type]}</legend>
          {['approveRelease','confirmSuitability','requestRelease'].includes(review.type) && record.lines.map(l=>
            <Field key={l.id} label={`Quantity for ${l.requestedName} (${l.stockUnit})`}>
              <input required maxLength={80} inputMode="decimal" value={quantities[l.id]??''}
                onChange={event=>setQuantities(values=>({ ...values,[l.id]:event.target.value }))} />
            </Field>)}
          {review.type==='confirmSuitability' && <label><input type="checkbox" required checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} />
            {' '}The proposed stock meets the same specifications.</label>}
          <Field label={review.type==='confirmSuitability'?'Written specification confirmation':'Reason'}>
            <textarea required={reducing||['confirmSuitability','reject','cancel'].includes(review.type)} minLength={5} maxLength={2000}
              value={reason} onChange={event=>setReason(event.target.value)} />
          </Field>
        </fieldset>
        {stale && <button type="button" className="button secondary" disabled={busy}
          onClick={()=>setReview({ ...review,version:record.version,demand:record.demandVersion })}>Use current version after review</button>}
        <div className="form-actions transfer-form-actions">
          <button className="button primary" disabled={busy||stale||(!record.ready && !['reject','cancel'].includes(review.type))}>Save decision</button>
          <button type="button" className="button secondary" disabled={busy} onClick={()=>setReview(null)}>Close</button>
        </div>
      </form>}
    </section>
    {(record.status==='approved'||record.trips.length>0||record.tripTotals.some(total=>/[1-9]/.test(total.released))) &&
      <TransferTrips record={record} busy={busy} send={send} refresh={refresh} />}
    <TransferHistory record={record} />
  </>;
}

export function TransfersWorkspace({ initial,recordId,sourcingPage=false,lifecycle=null,embedded=false }: { initial:TransferView; recordId?:string; sourcingPage?:boolean; lifecycle?:MonitoringView<"lifecycle">|null; embedded?:boolean }) {
  const live=useFoundationRealtime();
  const view=live.view?.kind==='transfers'?live.view.data:initial;
  const selected=view.records.find(r=>r.id===recordId);
  const [busy,setBusy]=useState(false), [uncertain,setUncertain]=useState(false), [message,setMessage]=useState('');
  const [formVersion,setFormVersion]=useState(0);
  const [tripView,setTripView]=useState<{ id:string; tab:number; opener?:string } | null>(null);
  const [queues,setQueues]=useState<Record<string,EvidenceQueue|null>>({});
  const [sent,setSent]=useState<{ sourceId:string; expectedDemand:string }|null>(null);
  const [sourcingError,setSourcingError]=useState('');
  const pending=useRef<SavedCommand|null>(null), running=useRef(false);
  async function perform(input?:Command) {
    if (running.current || (input&&pending.current)) return;
    if (input) pending.current=structuredClone({ ...input,requestId:crypto.randomUUID() } as SavedCommand);
    if (!pending.current) return;
    running.current=true;
    setBusy(true);
    try {
      const command=pending.current;
      if (command.type==='submit') setSourcingError('');
      const result=await transferCommandAction(command);
      setMessage(result.message);
      if (command.type==='submit' && !result.ok && !result.uncertain) setSourcingError(result.message);
      setUncertain(!!result.uncertain);
      if (!result.uncertain) pending.current=null;
      if (result.ok && command.type==='submit') setSent({ sourceId:command.sourceId,expectedDemand:command.expectedDemand });
      else if (result.ok) {
        const modalOpen=!!document.querySelector('dialog[open] .transfer-dialog-form');
        if (command.type==='receiveTrip') {
          setTripView({ id:command.tripId,tab:1,opener:`trip-receipt-${command.tripId}` });
        }
        setFormVersion(version=>version+1);
        if (modalOpen && !tripView && command.type!=='receiveTrip') {
          const tripId='tripId' in command ? command.tripId : undefined;
          requestAnimationFrame(()=>{
            const trip=tripId?document.getElementById(`transfer-trip-${tripId}`)?.querySelector<HTMLButtonElement>('h3 button'):null;
            (trip??document.getElementById('transfer-trips-heading'))?.focus({ preventScroll:true });
          });
        }
      }
    } catch {
      setUncertain(true);
      setMessage('The response was interrupted. Use Check saved outcome before another action.');
    } finally {
      running.current=false;
      setBusy(false);
      live.refresh();
    }
  }
  return <div className="stock-transfer-detail">
    {!embedded && (selected ? <div className="stock-transfer-heading">
      <RecordHeader backHref="/stock-transfers" backLabel="All transfers" eyebrow="Stock transfers"
        title={selected.ref ?? "Suitability review"} badges={<Badge value={statusLabel(selected)} />} />
    </div> : <PageHeader title={sourcingPage?'Source project stock':recordId?'Suitability review':'Stock transfers'}
      description={sourcingPage?view.sourcing?.requestRef:undefined}
      actions={(recordId||sourcingPage)?<Link className="button secondary" href="/stock-transfers">All transfers</Link>:undefined} />)}
    {selected && <section className="panel" aria-label="Transfer overview">
      <TransferRoute record={selected} />
    </section>}
    {message&&<p role="status" className="notice">{message}</p>}
    {uncertain&&<div><button type="button" className="button primary" disabled={busy} onClick={()=>void perform()}>Check saved outcome</button></div>}
    {sourcingPage&&view.sourcing&&<section className="panel">
      {!embedded && <Link className="back-link" href={procurementHref(view.sourcing.requestId, "compare")}>Back to purchasing</Link>}
      <StockSourcingPlanner key={view.sourcing.requestId} sourcing={view.sourcing} lifecycle={lifecycle} busy={busy||uncertain} uncertain={uncertain} sent={sent} error={sourcingError} send={perform} />
    </section>}
    {selected&&<TransferActionFeedback.Provider value={{
      saving:busy,uncertain,message,recover:()=>void perform(),tripView,setTripView,queues,
      setQueue:(id,update)=>setQueues(value=>({ ...value,[id]:typeof update==='function' ? update(value[id]??null) : update })),
    }}>
      <TransferDetail key={formVersion} record={selected} busy={busy||uncertain} send={perform} refresh={live.refresh} />
    </TransferActionFeedback.Provider>}
    {recordId&&!selected&&<p>This transfer is unavailable for your current access.</p>}
    {!recordId&&<section className="panel"><h2>{sourcingPage ? "Stock requests for this MRF" : "Transfer register"}</h2>
      <RecordList records={view.records} sourcingPage={sourcingPage} /></section>}
  </div>;
}
