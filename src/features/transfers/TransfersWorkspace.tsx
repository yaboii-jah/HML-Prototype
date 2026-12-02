'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Badge, Field, PageHeader } from '@/src/components/ui/Primitives';
import { useFoundationRealtime } from '@/src/app-state/FoundationRealtime';
import { transferCommandAction } from '@/app/(workspace)/stock-transfers/actions';
import type { TransferCommand, TransferRecord, TransferStatus, TransferView } from '@/src/domain/transfers/contracts';
import type { MonitoringView } from '@/src/domain/monitoring/contracts';
import { StockSourcingPlanner } from './StockSourcingPlanner';
import { compare, decimal } from '@/src/domain/quotations/decimal';
import type { TransferTripCommand } from '@/src/domain/transfers/trips';
import type { TransferReceiptCommand } from '@/src/domain/transfers/receipts';
import { TransferTrips } from './TransferTrips';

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
const when = (value:string) => new Date(value).toLocaleString('en-PH',{ timeZone:'Asia/Manila' });
const statusLabel = (record:TransferRecord) => record.status==='approved'&&record.tripTotals.some(line=>/[1-9]/.test(line.booked)||/[1-9]/.test(line.schedulable))
  ? 'Approved · stock reserved' : labels[record.status];

function RecordList({ records }: { records:TransferRecord[] }) {
  if (!records.length) return <p>No transfers or suitability reviews are available for this view.</p>;
  return <div className="table-scroll"><table className="data-table">
    <thead><tr><th>Record</th><th>Source</th><th>Destination</th><th>Status</th><th>Trips</th></tr></thead>
    <tbody>{records.map(record=><tr key={record.id}>
      <td><Link href={`/stock-transfers/${record.id}`}>{record.ref??'Suitability review'}</Link><small>{record.requestRef}</small></td>
      <td>{record.source}</td><td>{record.destination}</td><td><Badge value={statusLabel(record)} /></td>
      <td>{Object.values(record.tripCounts).some(Boolean) ? <>
        {record.tripCounts.scheduled} booked · {record.tripCounts.dispatched} departed
        {record.tripCounts.cancelled>0 && <small>{record.tripCounts.cancelled} cancelled</small>}
      </> : '—'}</td>
    </tr>)}</tbody>
  </table></div>;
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
      <h2>Material quantities</h2>
      <p>{record.source} → {record.destination} · {record.requestId ? <Link href={`/requests/${record.requestId}`}>{record.requestRef}</Link> : record.requestRef}</p>
      <p><Badge value={statusLabel(record)} /></p>
      {!record.ready && record.status!=='approved' && <p role="status">Approval is paused until the current MRF archive is ready.</p>}
      {record.note && <p>{record.note}</p>}
      <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Requested material</th><th>Source stock</th><th>Proposed</th><th>Approved</th></tr></thead>
        <tbody>{record.lines.map(l=><tr key={l.id}>
          <td>{l.requestedName}<small>{l.requestedUnit}</small></td>
          <td>{l.stockName}{l.explanation&&<small>{l.explanation}</small>}</td>
          <td>{l.proposed} {l.stockUnit}</td><td>{l.approved} {l.stockUnit}</td>
        </tr>)}</tbody>
      </table></div>
      {record.canReview && record.status==='release_pending' && !record.canApprove &&
        <p>Another assigned source reviewer must approve this release.</p>}
      {!review && <div className="form-actions">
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
        <div className="form-actions">
          <button className="button primary" disabled={busy||stale||(!record.ready && !['reject','cancel'].includes(review.type))}>Save decision</button>
          <button type="button" className="button secondary" disabled={busy} onClick={()=>setReview(null)}>Close</button>
        </div>
      </form>}
    </section>
    {(record.status==='approved'||record.trips.length>0||record.tripTotals.some(total=>/[1-9]/.test(total.released))) &&
      <TransferTrips record={record} busy={busy} send={send} refresh={refresh} />}
    <section className="panel">
      <h2>History</h2>
      <ol>{record.history.map(event=><li key={event.id}>
        <strong>{actions[event.action]??event.action}</strong> · {event.actorName} ({event.actorRole}) · {when(event.at)}
        {event.reason && <p>{event.reason}</p>}
        <details><summary>Saved quantities</summary><ul>{event.snapshot.lines.map(l=><li key={l.id}>
          {l.requestedName}: {l.proposed} proposed, {l.approved} approved {l.stockUnit}
        </li>)}</ul></details>
      </li>)}</ol>
    </section>
  </>;
}

export function TransfersWorkspace({ initial,recordId,sourcingPage=false,lifecycle=null }: { initial:TransferView; recordId?:string; sourcingPage?:boolean; lifecycle?:MonitoringView<"lifecycle">|null }) {
  const live=useFoundationRealtime();
  const view=live.view?.kind==='transfers'?live.view.data:initial;
  const selected=view.records.find(r=>r.id===recordId);
  const [busy,setBusy]=useState(false), [uncertain,setUncertain]=useState(false), [message,setMessage]=useState('');
  const [formVersion,setFormVersion]=useState(0);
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
      else if (result.ok) setFormVersion(version=>version+1);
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
    <PageHeader title={sourcingPage?'Source project stock':selected?.ref??(recordId?'Suitability review':'Stock transfers')}
      description={sourcingPage?view.sourcing?.requestRef:undefined}
      actions={(recordId||sourcingPage)?<Link className="button secondary" href="/stock-transfers">All transfers</Link>:undefined} />
    {message&&<p role="status" className="notice">{message}</p>}
    {uncertain&&<div><button type="button" className="button primary" disabled={busy} onClick={()=>void perform()}>Check saved outcome</button></div>}
    {sourcingPage&&view.sourcing&&<section className="panel">
      <Link className="back-link" href={`/requests/${view.sourcing.requestId}/purchasing`}>Back to purchasing</Link>
      <StockSourcingPlanner key={view.sourcing.requestId} sourcing={view.sourcing} lifecycle={lifecycle} busy={busy||uncertain} uncertain={uncertain} sent={sent} error={sourcingError} send={perform} />
    </section>}
    {selected&&<TransferDetail key={formVersion} record={selected} busy={busy||uncertain} send={perform} refresh={live.refresh} />}
    {recordId&&!selected&&<p>This transfer is unavailable for your current access.</p>}
    {!recordId&&<section className="panel"><h2>{sourcingPage?'Stock requests for this MRF':'Transfer register'}</h2>
      <RecordList records={view.records} /></section>}
  </div>;
}
