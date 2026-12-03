'use client';

import { MrfTimelineEntry } from "@/src/features/requests/MrfTimelineEntry";
import { RowActions } from "@/src/components/ui/RowActions";
import { RecentHistory } from "@/src/components/ui/RecentHistory";
import { useState } from 'react';
import { MrfDisclosureChevron } from '@/src/features/requests/MrfDisclosureChevron';
import { TransferActionModal } from './TransferActionModal';
import { Badge, Field } from '@/src/components/ui/Primitives';
import { quantity, type Departure } from '@/src/domain/deliveries/contracts';
import { philippineToday } from '@/src/domain/payments/payments';
import { compare, decimal, add } from '@/src/domain/quotations/decimal';
import { exactQuantity } from '@/src/domain/purchasing/pricing';
import type { TransferRecord } from '@/src/domain/transfers/contracts';
import type { TransferRoute, TransferTrip, TransferTripCommand, TripPlan, TripState } from '@/src/domain/transfers/trips';
import type { TransferReceiptCommand } from '@/src/domain/transfers/receipts';
import { TransferReceiving } from './TransferReceiving';

type TripAction = TransferTripCommand['type'];
type Editor = { type:TripAction; version:string; tripId:string; plan:TripPlan; quantities:Record<string,string>;
  departure:Departure; reason:string; confirmed:boolean };

const routes:Record<TransferRoute,string> = { 'site-site':'Site to site', 'site-warehouse':'Site to warehouse', 'warehouse-site':'Warehouse to site' };
const states:Record<TripState,string> = { scheduled:'Scheduled',dispatched:'Departed',cancelled:'Cancelled' };
const labels:Record<TripAction,string> = {
  scheduleTrip:'Schedule trip', reviseTrip:'Revise trip', cancelTrip:'Cancel trip',
  dispatchTrip:'Record departure', correctTrip:'Correct departure', cancelRemaining:'Cancel undispatched balance',
};
const historyLabels:Record<string,string> = {
  scheduleTrip:'Trip scheduled', reviseTrip:'Schedule revised', cancelTrip:'Trip cancelled',
  dispatchTrip:'Departure recorded', correctTrip:'Departure corrected', cancelRemaining:'Trip cancelled with allocation balance',
  receiveTrip:'Receipt confirmed', recountTrip:'Receipt recounted', postTrip:'Stock posted',
  approveTripEvidence:'Evidence approved', requestTripEvidence:'Replacement evidence requested',
  attachTripEvidence:'Evidence attached', withdrawTripEvidence:'Unfinished evidence withdrawn',
};
const transport = { carrier:'Carrier',driver:'Driver',vehicle:'Vehicle',reference:'Waybill reference',note:'Transport notes' } as const;
const timeZone='Asia/Manila';
const when=(value:string)=>new Date(value).toLocaleString('en-PH',{ timeZone });
const plannedDay=(value:string)=>new Date(value+'T12:00:00+08:00').toLocaleDateString('en-PH',{ timeZone,month:'short',day:'numeric',year:'numeric' });
const manilaTime=(value:string)=>new Date(Date.parse(value)+8*3600000).toISOString().slice(0,23);
const positive=(value:string)=>compare(decimal(value))>0;

function TripFacts({ trip, record, showLoad=true, routePanel=false }: { showLoad?:boolean; routePanel?:boolean; trip:TripPlan & Pick<TransferTrip,'pickupName'|'pickupAddress'|'destinationName'|'destinationAddress'|'departure'>; record:TransferRecord }) {
  const locations=<>
    <div><dt>Pickup</dt><dd><span>{trip.pickupName}</span>{trip.pickupAddress&&<small>{trip.pickupAddress}</small>}</dd></div>
    <div><dt>Drop-off</dt><dd><span>{trip.destinationName}</span>{trip.destinationAddress&&<small>{trip.destinationAddress}</small>}</dd></div>
  </>;
  const timing=<>
    <div><dt>Scheduled</dt><dd><time dateTime={trip.plannedDate}>{routePanel?plannedDay(trip.plannedDate):trip.plannedDate}</time> {trip.plannedTime} (PH)</dd></div>
    {trip.departure && <div><dt>Departed</dt><dd>{when(trip.departure.at)} (PH)</dd></div>}
  </>;
  return <>
    {routePanel&&<div className="transfer-route-panel">
      <dl className="transfer-trip-facts transfer-route-stops">{locations}</dl>
      <dl className="transfer-trip-facts transfer-route-timing">{timing}</dl>
    </div>}
    <dl className="transfer-trip-facts">
      {!routePanel&&<>{locations}{timing}</>}
      {trip.departure && (Object.keys(transport) as (keyof typeof transport)[]).map(key=>trip.departure?.[key]&&
        <div key={key}><dt>{transport[key]}</dt><dd>{trip.departure[key]}</dd></div>)}
      {trip.directions && <div><dt>Directions</dt><dd>{trip.directions}</dd></div>}
    </dl>
    {showLoad && <ul className="transfer-trip-load">{trip.lines.map(line=>{
      const material=record.lines.find(entry=>entry.id===line.lineId);
      return <li key={line.lineId}>{line.quantity} {material?.stockUnit} · {material?.stockName}</li>;
    })}</ul>}
  </>;
}

export function TransferTrips({ record,busy,send,refresh }: {
  record:TransferRecord; busy:boolean; refresh:()=>void;
  send:(command:Omit<TransferTripCommand,'requestId'>|Omit<TransferReceiptCommand,'requestId'>)=>Promise<void>;
}) {
  const [editor,setEditor]=useState<Editor|null>(null);
  const [error,setError]=useState('');
  const [submitted,setSubmitted]=useState(false);
  const today=philippineToday();
  const booked=record.trips.filter(trip=>trip.state==='scheduled'&&!trip.parentTripId);
  const current=record.trips.find(trip=>trip.id===editor?.tripId);
  const parent=record.trips.find(trip=>trip.id===editor?.plan.parentTripId);
  const quantities=parent?.receipt
    ? parent.receipt.custody.map(line=>({ lineId:line.lineId,schedulable:line.available }))
    : record.tripTotals;
  const stale=!!editor&&editor.version!==record.version;
  const planning=editor?.type==='scheduleTrip'||editor?.type==='reviseTrip';
  const dispatching=editor?.type==='dispatchTrip';
  const correcting=editor?.type==='correctTrip';
  const cancellingBalance=editor?.type==='cancelRemaining';
  const actionAvailable=editor && (cancellingBalance ? record.canCancelRemaining
    : record.canManageTrips && (editor.type==='scheduleTrip' || current?.state===(correcting?'dispatched':'scheduled')));
  function open(type:TripAction,trip?:TransferTrip,warehouse?:TransferTrip) {
    const plan:TripPlan=trip ? { route:trip.route,parentTripId:trip.parentTripId,plannedDate:trip.plannedDate,plannedTime:trip.plannedTime,directions:trip.directions,lines:trip.lines }
      : { route:warehouse?'warehouse-site':'site-site',parentTripId:warehouse?.id,plannedDate:today,plannedTime:'',directions:'',lines:[] };
    const initial=trip?.departure??{ at:new Date().toISOString(),carrier:'',driver:'',vehicle:'',reference:'',note:'' };
    setEditor({ type,version:record.version,tripId:trip?.id??crypto.randomUUID(),plan,
      quantities:Object.fromEntries(plan.lines.map(line=>[line.lineId,line.quantity])),
      departure:{ ...initial,at:manilaTime(initial.at) },reason:'',confirmed:false });
    setError('');
    setSubmitted(false);
  }
  function update(patch:Partial<Editor>) {
    setEditor(value=>value&&{ ...value,...patch });
    setError('');
    setSubmitted(false);
  }
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor||!actionAvailable||stale||busy) return;
    const form=event.currentTarget;
    const command={ type:editor.type,transferId:record.id,expectedVersion:editor.version,tripId:editor.tripId,reason:editor.reason };
    if (planning) {
      const lines=Object.entries(editor.quantities).filter(([,value])=>value.trim()).map(([lineId,value])=>({ lineId,quantity:value.trim() }));
      if (lines.some(line=>!quantity(line.quantity))) {
        setError('Enter each load quantity as a non-negative number.');
        form.querySelector<HTMLElement>('[data-invalid-load]')?.focus();
        return;
      }
      const selected=lines.filter(line=>positive(line.quantity));
      if (!selected.length) {
        setError('Enter a quantity for at least one material.');
        form.querySelector<HTMLElement>('input[inputmode=decimal]')?.focus();
        return;
      }
      setSubmitted(true);
      void send({ ...command,plan:{ ...editor.plan,lines:selected } });
    } else if (dispatching||correcting) {
      const at=Date.parse(`${editor.departure.at}+08:00`);
      if (!Number.isFinite(at)) {
        setError('Enter the actual Philippine departure date and time.');
        return;
      }
      setSubmitted(true);
      void send({ ...command,departure:{ ...editor.departure,at:new Date(at).toISOString() } });
    } else {
      setSubmitted(true);
      void send(command);
    }
  }
  return <section className="panel transfer-trip-panel">
    <div className="transfer-trips-heading">
      <h2 id="transfer-trips-heading" tabIndex={-1}>Transfer trips</h2>

    </div>
    {!record.ready && record.status==='approved' && <p role="status">First-leg departure is paused until the current MRF archive is ready.</p>}
    <div className="transfer-capacity-table"><table className="data-table" aria-label="Transfer quantities">
      <thead><tr><th>Material</th><th>Approved</th><th>Available to book</th><th>Booked</th><th>Departed</th><th>Released</th></tr></thead>
      <tbody>{record.tripTotals.map(total=>{
        const line=record.lines.find(entry=>entry.id===total.lineId);
        return line&&<tr key={line.id}><th scope="row">{line.stockName}<small>{line.stockUnit}</small></th>
          <td>{total.approved}</td><td>{total.schedulable}</td><td>{total.booked}</td><td>{total.departed}</td><td>{total.released}</td></tr>;
      })}</tbody>
    </table></div>
    <ul className="transfer-capacity-rows" aria-label="Transfer quantities">
      {record.tripTotals.map(total=>{
        const line=record.lines.find(entry=>entry.id===total.lineId);
        return line&&<li key={line.id}><strong>{line.stockName}</strong><small>{line.stockUnit}</small>
          <dl>{([['Approved',total.approved],['Available to book',total.schedulable],['Booked',total.booked],
            ['Departed',total.departed],['Released',total.released]] as const).map(([label,value])=>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </li>;
      })}
    </ul>
      <div className="transfer-trip-actions transfer-booking-actions">
        {record.canManageTrips && record.tripTotals.some(total=>positive(total.schedulable)) &&
          <button className="button primary" disabled={busy} onClick={()=>open('scheduleTrip')}>Schedule trip</button>}
        {record.canCancelRemaining && <button className="button secondary" disabled={busy}
          onClick={()=>open('cancelRemaining')}>{labels.cancelRemaining}</button>}
      </div>
    <TransferActionModal warning={cancellingBalance||editor?.type==='cancelTrip'} open={!!editor} title={editor ? (parent && planning ? 'Schedule onward trip' :
      `${labels[editor.type]}${current ? ` · ${current.ref}` : ''}`) : ''}
      submitLabel={editor ? (planning ? `Save ${editor.type==='reviseTrip'?'revision':'schedule'}` : labels[editor.type]) : ''}
      onClose={()=>setEditor(null)} onSubmit={save} submitted={submitted}
      disabled={busy||stale||!actionAvailable||!!(dispatching&&!record.ready&&!current?.parentTripId)}
      actions={stale && actionAvailable && <button type="button" className="button secondary" disabled={busy}
        onClick={()=>update({ version:record.version,confirmed:false })}>Use current version</button>}>
      {editor && <fieldset disabled={busy||!actionAvailable} className="transfer-dialog-fields">
        {planning && <>
          <div className="transfer-schedule-fields transfer-action-summary">
            <Field label="Route"><select value={editor.plan.route} disabled={editor.type==='reviseTrip'||!!parent}
              onChange={event=>update({ plan:{ ...editor.plan,route:event.target.value as TransferRoute } })}>
              {Object.entries(routes).filter(([route])=>parent?route==='warehouse-site':route!=='warehouse-site')
                .map(([route,label])=><option key={route} value={route}>{label}</option>)}
            </select></Field>
            <Field label="Planned date (PH)"><input required type="date"
              min={current?.plannedDate && current.plannedDate<today ? current.plannedDate : today}
              value={editor.plan.plannedDate} onChange={event=>update({ plan:{ ...editor.plan,plannedDate:event.target.value } })} /></Field>
            <Field label="Planned time (PH, optional)"><input type="time" value={editor.plan.plannedTime}
              onChange={event=>update({ plan:{ ...editor.plan,plannedTime:event.target.value } })} /></Field>
          </div>
          {parent && <p>Warehouse receipt for {parent.ref}</p>}
          <h3>Trip load</h3>
          <div className="transfer-load-editor">{quantities.map(total=>{
            const line=record.lines.find(entry=>entry.id===total.lineId);
            const saved=current?.lines.find(entry=>entry.lineId===total.lineId)?.quantity??'0';
            const available=exactQuantity(add(decimal(total.schedulable),decimal(saved)));
            const value=editor.quantities[total.lineId]??'';
            const invalid=!!value.trim()&&!quantity(value.trim());
            return line && <Field key={line.id} label={`Load for ${line.stockName} (${line.stockUnit})`}
              hint={`${available} ${line.stockUnit} available for this trip`}
              error={error&&invalid ? 'Enter a non-negative quantity.' : undefined}>
              <input inputMode="decimal" maxLength={80} value={value} data-invalid-load={invalid||undefined}
                aria-invalid={!!error&&invalid||undefined}
                onChange={event=>update({ quantities:{ ...editor.quantities,[line.id]:event.target.value } })} />
            </Field>;
          })}</div>
          <Field label="Pickup and drop-off directions (optional)"><textarea maxLength={2000} value={editor.plan.directions}
            onChange={event=>update({ plan:{ ...editor.plan,directions:event.target.value } })} /></Field>
        </>}
        {dispatching && current && <><TripFacts trip={current} record={record} showLoad={false} routePanel /><h3>Booked load</h3><ul className="transfer-modal-load">{current.lines.map(line=>{
          const material=record.lines.find(item=>item.id===line.lineId);
          return <li key={line.lineId}><span>{material?.stockName}</span><strong>{line.quantity} {material?.stockUnit}</strong></li>;
        })}</ul></>}
        {(dispatching||correcting) && <>
          <Field label="Actual departure (PH)"><input required type="datetime-local" step=".001"
            value={editor.departure.at} onChange={event=>update({ departure:{ ...editor.departure,at:event.target.value } })} /></Field>
          <h3>Transport details</h3>
          <div className="form-grid transfer-transport-fields">{(Object.keys(transport) as (keyof typeof transport)[]).map(key=><Field key={key} label={`${transport[key]} (optional)`}>
            {key==='note' ? <textarea maxLength={2000} value={editor.departure[key]}
              onChange={event=>update({ departure:{ ...editor.departure,[key]:event.target.value } })} />
              : <input maxLength={200} value={editor.departure[key]}
                onChange={event=>update({ departure:{ ...editor.departure,[key]:event.target.value } })} />}
          </Field>)}</div>
        </>}
        {cancellingBalance && <>
          <p className="transfer-confirmation-copy">Release the remaining first-leg quantities and reopen that demand for sourcing.</p>
          <div className="transfer-effect">
            <h3>Stock to release</h3>
            <dl>{record.tripTotals.map(total=>{
              const material=record.lines.find(line=>line.id===total.lineId);
              const remaining=add(decimal(total.schedulable),decimal(total.booked));
              return material&&compare(remaining)>0&&<div key={total.lineId}><dt>{material.stockName}</dt>
                <dd>{exactQuantity(remaining)} {material.stockUnit}</dd></div>;
            })}</dl>
          </div>
          {booked.length>0 && <div className="transfer-effect">
            <h3>Trips that will be cancelled</h3>
            <ul>{booked.map(trip=><li key={trip.id}><strong>{trip.ref}</strong>
              <span>{routes[trip.route]} | {trip.plannedDate}</span></li>)}</ul>
          </div>}
        </>}
        {dispatching && <label className="transfer-confirmation"><input type="checkbox" required checked={editor.confirmed}
          onChange={event=>update({ confirmed:event.target.checked })} />
          I confirm the full booked load departed.
        </label>}
        {editor.type!=='scheduleTrip'&&!dispatching && <Field label="Reason">
          <textarea required minLength={5} maxLength={2000} value={editor.reason} onChange={event=>update({ reason:event.target.value })} />
        </Field>}
        {cancellingBalance && <label className="transfer-confirmation"><input type="checkbox" required checked={editor.confirmed}
          onChange={event=>update({ confirmed:event.target.checked })} />
          I confirm release of the entire undispatched balance.
        </label>}
      </fieldset>}
      {error&&<p role="alert" className="field-error">{error}</p>}
      {editor&&!actionAvailable && <p role="status">This action is unavailable for the current trip or allocation.</p>}
      {stale && actionAvailable && <p role="status">The transfer changed. Review the current quantities and trips before saving.</p>}
    </TransferActionModal>
    {!record.trips.length && <p>No trips have been scheduled.</p>}
    <div className="transfer-trip-list">{record.trips.toReversed().map(trip=>{
      const canForward=record.canManageTrips && trip.route==='site-warehouse'
        && trip.receipt?.custody.some(line=>positive(line.available));
      return <article className="transfer-trip" key={trip.id} id={`transfer-trip-${trip.id}`} data-transfer-route={trip.route}>
        <TransferReceiving trip={trip} record={record} busy={busy||!!editor} send={send} refresh={refresh}
          row={({ openDetails, receiptAction })=><div className="transfer-trip-summary">
            <div className="transfer-trip-identity">
              <div className="transfer-trip-heading">
                <h3><button type="button" id={`trip-details-${trip.id}`} className="transfer-trip-link" aria-haspopup="dialog"
                  onClick={openDetails}>{trip.ref}</button></h3>
                <Badge value={trip.state}>{states[trip.state]}</Badge>
                {trip.state==='scheduled'&&trip.plannedDate<today && <Badge value="Overdue" />}
              </div>
              <p className="transfer-trip-route">{trip.pickupName} → {trip.destinationName}</p>
              <p className="transfer-trip-meta"><time dateTime={trip.plannedDate}>{plannedDay(trip.plannedDate)}</time>
                {' · '}{trip.lines.length} {trip.lines.length===1?'material':'materials'}</p>
            </div>
            <div className="transfer-trip-actions">
              {record.canManageTrips && trip.state==='scheduled' ?
                <button className="button primary" disabled={busy||(!record.ready&&!trip.parentTripId)}
                  onClick={()=>open('dispatchTrip',trip)}>{labels.dispatchTrip}</button>
                : canForward ? <button className="button primary" disabled={busy}
                  onClick={()=>open('scheduleTrip',undefined,trip)}>Schedule onward trip</button> : receiptAction}
              {record.canManageTrips && trip.state!=='cancelled' && <RowActions compact>
                {trip.state==='scheduled'?<>
                  <button type="button" disabled={busy} onClick={()=>open('reviseTrip',trip)}>{labels.reviseTrip}</button>
                  <button type="button" className="trip-menu-danger" disabled={busy} onClick={()=>open('cancelTrip',trip)}>{labels.cancelTrip}</button>
                </>:<button type="button" disabled={busy} onClick={()=>open('correctTrip',trip)}>{labels.correctTrip}</button>}
              </RowActions>}
            </div>
          </div>}>
          <h3>Pickup and drop-off</h3>
          <TripFacts trip={trip} record={record} showLoad={false} routePanel />
          {trip.parentTripId && <p>From warehouse receipt for {record.trips.find(parentTrip=>parentTrip.id===trip.parentTripId)?.ref}</p>}
          <h3>Trip load</h3>
          <ul className="transfer-modal-load">{trip.lines.map(line=>{
            const material=record.lines.find(entry=>entry.id===line.lineId);
            return <li key={line.lineId}><span>{material?.stockName}</span><strong>{line.quantity} {material?.stockUnit}</strong></li>;
          })}</ul>
      {trip.history.length > 0 && <section className="transfer-trip-history"><h3>History</h3>
        <RecentHistory events={trip.history} date={event => event.at}>{events =>
          <ol className="mrf-review-timeline" role="list">{events.map(event=>
            <MrfTimelineEntry key={event.id} title={historyLabels[event.action]??event.action} date={event.at} actor={event.actorName}>
              {event.reason && <p className="mrf-review-reason">{event.reason}</p>}
              <details className="transfer-saved-trip"><summary><MrfDisclosureChevron />Saved details</summary>
                <TripFacts trip={event.snapshot} record={record} />
              </details>
            </MrfTimelineEntry>
          )}</ol>}
        </RecentHistory>
      </section>}
        </TransferReceiving>
    </article>;})}</div>
  </section>;
}
