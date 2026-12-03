'use client';

import { use, useId, useState, type ReactNode, type SetStateAction } from 'react';
import { TransferActionFeedback, TransferActionModal, type EvidenceQueue } from './TransferActionModal';
import { DocumentDropzone, MrfPdfRow } from '@/src/features/requests/MrfPdfPicker';
import { RecordModal } from '@/src/components/ui/RecordModal';
import { ViewTabs } from '@/src/components/ui/Register';
import { Badge, Field } from '@/src/components/ui/Primitives';
import { record as object } from '@/src/domain/projects/projects';
import { QUOTE_CHUNK_SIZE, QUOTE_FILE_LIMIT, QUOTE_MIMES, quoteUuid, validQuoteFile } from '@/src/domain/quotations/drafts';
import { documentDigest } from '@/src/documents/digest';
import { add, compare, decimal } from '@/src/domain/quotations/decimal';
import type { ReceiptCount } from '@/src/domain/deliveries/contracts';
import { quantity } from '@/src/domain/deliveries/contracts';
import type { TransferRecord } from '@/src/domain/transfers/contracts';
import type { TransferFile, TransferFileKind, TransferReceiptCommand } from '@/src/domain/transfers/receipts';
import type { TransferTrip } from '@/src/domain/transfers/trips';

type Command = Omit<TransferReceiptCommand,'requestId'>;
type Draft = { action:'receiveTrip'|'recountTrip'; version:string; arrival:string; reason:string; extraGoods:string; lines:ReceiptCount[] };
const counts = ['accepted','missing','rejected'] as const;
const labels:Record<TransferFileKind,string> = { generated:'Generated receipt', signed:'Signed receipt', supporting:'Supporting evidence' };
const reviewLabels = { pending:'Review pending', needs_evidence:'Replacement requested', approved:'Evidence approved' };
const when = (value:string) => new Date(value).toLocaleString('en-PH',{ timeZone:'Asia/Manila' });
const accept = '.pdf,.jpg,.jpeg,.png,.webp';

async function evidenceCommand(input:object) {
  const response=await fetch('/api/transfer-files',{ method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify(input) });
  const result=object(await response.json());
  if (!result||!response.ok) throw Error(typeof result?.error==='string'?result.error:'The evidence action could not be saved.');
  return result;
}

async function upload(receiptId:string, kind:'signed'|'supporting', selected:File, change?:{ replacesId?:string; resumeId?:string }, progress?:(offset:number)=>void) {
  const file={ name:selected.name,size:selected.size,mime:selected.type,sha256:await documentDigest(selected) };
  if (!validQuoteFile(file)) throw Error('Choose a PDF, JPEG, PNG or WebP up to 20 MiB.');
  const saved=await evidenceCommand({ type:'begin',versionId:receiptId,kind,file,...change });
  if (quoteUuid(saved.id)) progress?.(0);
  if (!quoteUuid(saved.id)||typeof saved.offset!=='number') throw Error('Upload status is unavailable.');
  if (saved.state==='processing') {
    await evidenceCommand({ type:'retry',id:saved.id });
    return;
  }
  let offset=saved.offset;
  let corrections=0;
  while (offset<selected.size) {
    const response=await fetch(`/api/transfer-files/${saved.id}`,{
      method:'PUT',headers:{ 'Upload-Offset':String(offset),'Content-Type':'application/octet-stream' },
      body:selected.slice(offset,offset+QUOTE_CHUNK_SIZE),
    });
    const result=object(await response.json());
    if (!response.ok||typeof result?.offset!=='number'||!Number.isSafeInteger(result.offset)
      ||result.offset<0||result.offset>selected.size||(result.offset<=offset&&++corrections>2)) {
      throw Error(typeof result?.error==='string'?result.error:'The upload was interrupted. Select the same file to resume.');
    }
    offset=result.offset;
    progress?.(offset);
  }
}

function EvidenceFile({ file,actions,previous }: { file:TransferFile; actions?:ReactNode; previous?:boolean }) {
  const name=file.name??labels[file.kind];
  const archived=file.state==='complete';
  const failed=file.state==='failed';
  const archiveFile=file.kind==='generated'||file.uploaded;
  const status=archived?'Archived':failed?(archiveFile?'Archive failed':'Upload interrupted')
    :file.state==='processing'?'Archiving':file.state==='uploading'?'Upload incomplete':'Preparing';
  return <MrfPdfRow name={name} status={<Badge value={archived?'Approved':failed?'Rejected':'Pending'}>{status}</Badge>}
    previous={previous} failed={failed}
    detail={failed && <p role="status">{archiveFile?'The file could not be archived. Use Retry archive when available.'
      :'Choose the same file to resume the upload.'}</p>}
    actions={<>
      {file.id&&file.readable && <a className="button secondary" href={`/api/transfer-files/${file.id}`}
        aria-label={`Open ${name}`} target="_blank" rel="noreferrer">Open</a>}
      {actions}
    </>} />;
}

function countIssue(line:ReceiptCount, dispatched:string) {
  if (counts.some(field=>!quantity(line[field]))
    || compare(add(add(decimal(line.accepted),decimal(line.missing)),decimal(line.rejected)),decimal(dispatched))!==0) {
    return 'Counts must add up to the dispatched quantity.';
  }
  if ((/[1-9]/.test(line.missing)||/[1-9]/.test(line.rejected))&&line.issue.trim().length<5) {
    return 'Explain each discrepancy.';
  }
  return '';
}

export function TransferReceiving({ trip,record,busy,send,refresh,row,children }: {
  trip:TransferTrip; record:TransferRecord; busy:boolean;
  children:ReactNode; row:(actions:{ openDetails:()=>void; receiptAction:ReactNode })=>ReactNode; send:(command:Command)=>Promise<void>; refresh:()=>void;
}) {
  const [draft,setDraft]=useState<Draft|null>(null);
  const [postVersion,setPostVersion]=useState<string|null>(null);
  const [postSubmitted,setPostSubmitted]=useState(false);
  const [review,setReview]=useState<{ reason:string; version:string }|null>(null);
  const [kind,setKind]=useState<'signed'|'supporting'>('signed');
  const [fileBusy,setFileBusy]=useState(false);
  const [error,setError]=useState('');
  const [submitted,setSubmitted]=useState(false);
  const [showCountErrors,setShowCountErrors]=useState(false);
  const tabsId=useId();
  const { queues,setQueue:setTripQueue,tripView,setTripView }=use(TransferActionFeedback);
  const queue=queues[trip.id]??null;
  const setQueue=(update:SetStateAction<EvidenceQueue|null>)=>setTripQueue(trip.id,update);
  const [progress,setProgress]=useState<{ name:string; percent:number }|null>(null);
  const receipt=trip.receipt;
  const warehouse=trip.route==='site-warehouse';
  const disabled=busy||fileBusy;
  const base={ transferId:record.id,tripId:trip.id,expectedVersion:record.version,reason:'' };
  const activeFiles=receipt?.files.filter(file=>file.current)??[];
  const history=receipt?.files.filter(file=>!file.current&&(file.readable||receipt.canWriteEvidence&&file.kind==='generated'))??[];
  const canApprove=receipt?.reviewState==='pending'&&activeFiles.some(file=>file.kind==='signed')
    &&activeFiles.some(file=>file.kind==='generated')&&activeFiles.every(file=>file.state==='complete');
  const canCount=draft?.action==='recountTrip'?receipt?.canRecount:trip.canReceive&&!receipt;
  const stale=draft?.version!==record.version;

  function open(action:Draft['action']) {
    setError('');
    setSubmitted(false);
    setShowCountErrors(false);
    setDraft({ action,version:record.version,arrival:new Date(Date.now()+8*3600000).toISOString().slice(0,23),
      reason:'',extraGoods:receipt?.extraGoods??'',lines:receipt?.lines.map(({lineId,accepted,missing,rejected,issue})=>({
        lineId,accepted,missing,rejected,issue,
      }))??trip.lines.map(line=>({ lineId:line.lineId,accepted:line.quantity,missing:'0',rejected:'0',issue:'' })) });
  }

  function save(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft||!canCount||stale||disabled) return;
    const lines=draft.lines.map(line=>({ ...line,accepted:line.accepted.trim(),missing:line.missing.trim(),rejected:line.rejected.trim() }));
    const invalid=lines.find(line=>countIssue(line,trip.lines.find(item=>item.lineId===line.lineId)?.quantity??'0'));
    if (invalid) {
      setShowCountErrors(true);
      const field=event.currentTarget.querySelector<HTMLElement>(`[data-receipt-line="${invalid.lineId}"]`);
      const needsReason=counts.every(key=>quantity(invalid[key]))
        && countIssue(invalid,trip.lines.find(item=>item.lineId===invalid.lineId)?.quantity??'0')==='Explain each discrepancy.';
      field?.querySelector<HTMLElement>(needsReason?'textarea':'input')?.focus();
      return;
    }
    const at=Date.parse(`${draft.arrival}+08:00`);
    if (draft.action==='receiveTrip'&&!Number.isFinite(at)) {
      setError('Enter the actual Philippine arrival date and time.');
      event.currentTarget.querySelector<HTMLElement>('input[type=datetime-local]')?.focus();
      return;
    }
    setError('');
    setSubmitted(true);
    void send({ ...base,type:draft.action,expectedVersion:draft.version,reason:draft.reason,extraGoods:draft.extraGoods,
      receiptLines:lines,arrivalAt:draft.action==='receiveTrip'?new Date(at).toISOString():undefined });
  }

  function selectFiles(files:File[], change?:EvidenceQueue['change'], fileKind=kind) {
    if (!receipt?.canWriteEvidence||disabled||!files.length) return;
    setError('');
    if (files.length>12||files.reduce((bytes,file)=>bytes+file.size,0)>45*1024*1024
      ||files.some(file=>file.name.length>240||file.size<12||file.size>QUOTE_FILE_LIMIT
        ||!QUOTE_MIMES.some(mime=>mime===file.type))) {
      setError('Choose up to 12 PDF, JPEG, PNG or WebP files, 20 MiB each and 45 MiB total.');
      return;
    }
    setQueue({ receiptId:receipt.id,files,change,kind:fileKind });
  }

  async function sendFiles() {
    if (!queue||queue.receiptId!==receipt?.id||!receipt.canWriteEvidence||disabled) return;
    const current=queue;
    const selectedKind=current.kind;
    await runFiles(async()=>{
      for (const file of current.files) {
        let admitted=false;
        setProgress({ name:file.name, percent:0 });
        try {
          await upload(current.receiptId,selectedKind,file,current.change,offset=>{
            admitted=true;
            setProgress({ name:file.name, percent:Math.floor(offset*100/file.size) });
          });
        } catch (cause) {
          if (admitted) setQueue(value=>value&&{ ...value,files:value.files.filter(entry=>entry!==file) });
          throw cause;
        }
        setQueue(value=>value&&{ ...value,files:value.files.filter(entry=>entry!==file) });
      }
      setQueue(null);
    });
    setProgress(null);
  }

  async function runFiles(action:()=>Promise<unknown>) {
    setFileBusy(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error?cause.message:'The receipt file action could not complete.'); }
    finally { setFileBusy(false); refresh(); }
  }

  const currentView=tripView?.id===trip.id ? tripView : null;
  const tab=currentView?.tab??0;
  const [lastOpener,setLastOpener]=useState(currentView?.opener);
  function viewTrip(tab:number,opener:string) {
    setLastOpener(opener);
    setTripView({ id:trip.id,tab,opener });
  }
  const detailsId=`trip-details-${trip.id}`, receiptId=`trip-receipt-${trip.id}`;
  const receiptAction=receipt
    ? <button id={receiptId} type="button" className="button primary" aria-haspopup="dialog"
        onClick={()=>viewTrip(1,receiptId)}>View receipt</button>
    : trip.canReceive && <button type="button" className="button primary" disabled={disabled}
        onClick={()=>open('receiveTrip')}>{warehouse?'Confirm warehouse receiving':'Confirm site receiving'}</button>;
  return <>
    {row({ openDetails:()=>viewTrip(0,detailsId),receiptAction })}
    <RecordModal title={`Trip details: ${trip.ref}`} open={!!currentView&&(tab===0||!!receipt)&&!draft&&!postVersion}
      onClose={()=>setTripView(null)} returnFocus={()=>document.getElementById(currentView?.opener??lastOpener??detailsId)??document.getElementById(detailsId)}
      tabs={receipt&&<ViewTabs id={tabsId} labels={['Details','Receipt']} active={tab}
        onChange={next=>currentView&&setTripView({ ...currentView,tab:next })} label="Trip information" />}
      iconOnlyClose titleAside={<Badge value={trip.state}>{trip.state==='dispatched'?'Departed':trip.state==='cancelled'?'Cancelled':'Scheduled'}</Badge>}>
      <div className="transfer-details-content">
        <section id={`${tabsId}-panel-0`} role={receipt?'tabpanel':undefined} aria-labelledby={receipt?`${tabsId}-tab-0`:undefined} hidden={tab!==0}>
          {children}
        </section>
        {receipt&&<section id={`${tabsId}-panel-1`} role="tabpanel" aria-labelledby={`${tabsId}-tab-1`}
          aria-label={`Receiving for ${trip.ref}`} hidden={tab!==1}>
    {receipt&&<div className="transfer-receipt">
      <h4>Counts <small>Version {receipt.revision}</small></h4>
      {<div className="transfer-receipt-counts">
        <p>Received {when(receipt.arrivalAt)} (PH) · {receipt.actorName}</p>
        <ul className="transfer-receipt-materials">{receipt.lines.map(line=>{
          const custody=receipt.custody.find(c=>c.lineId===line.lineId);
          return <li key={line.lineId}>
            <strong>{line.description}</strong>
            <dl>{([['Accepted',line.accepted],['Missing',line.missing],['Rejected',line.rejected]] as const).map(([label,value])=>
              (label==='Accepted'||compare(decimal(value))>0)&&<div key={label}><dt>{label}</dt><dd>{value} {line.unit}</dd></div>)}</dl>
            {custody&&<p>{custody.available} available to forward</p>}
            {line.issue&&<p>{line.issue}</p>}
          </li>;
        })}</ul>
        {receipt.extraGoods&&<p>Extra goods · {receipt.extraGoods}</p>}
      {receipt.priorVersions.length>0&&<details><summary>Previous counts</summary>
        {receipt.priorVersions.map(version=><div key={version.revision}><strong>Receipt version {version.revision}</strong>
          <ul className="transfer-trip-load">{version.lines.map(line=><li key={line.lineId}>
            {line.description} · {line.accepted} {line.unit} accepted · {line.missing} missing · {line.rejected} rejected
            {line.issue&&<p>{line.issue}</p>}
          </li>)}</ul>{version.extraGoods&&<p>Extra goods · {version.extraGoods}</p>}
        </div>)}
      </details>}
      </div>}
      {!draft&&receipt.canRecount&&<div className="transfer-trip-actions">
        <button type="button" className="button secondary" disabled={disabled}
          onClick={()=>{ setPostVersion(null); open('recountTrip'); }}>Recount receipt</button>
      </div>}
      {!warehouse && <div className="transfer-post-section">
        <h4>Stock posting</h4>
        {receipt.postedAt&&<p>Stock posted {when(receipt.postedAt)} (PH)</p>}
        {!receipt.lines.some(line=>/[1-9]/.test(line.accepted))&&<p>No accepted stock to post.</p>}
        {!draft&&receipt.canPost&&!postVersion&&<button type="button" className="button primary" disabled={disabled}
          onClick={()=>{setPostSubmitted(false);setPostVersion(record.version);}}>Post accepted stock</button>}

      </div>}
      {<div className="transfer-receipt-evidence">
      <h4>Evidence</h4>
      <Badge value={reviewLabels[receipt.reviewState]} />
      {receipt.reviewReason&&<p>{receipt.reviewReason}</p>}
      {(['generated','signed','supporting'] as const).map(fileKind=>{
        const files=activeFiles.filter(file=>file.kind===fileKind);
        return files.length>0&&<div className="transfer-evidence-group" key={fileKind}>
          <h5>{fileKind==='signed'?'Signed receipts':labels[fileKind]}</h5>
          <ul className="transfer-evidence-list">{files.map((file,index)=><li key={file.id??index}>
        <EvidenceFile file={file} actions={receipt.canWriteEvidence&&file.id&&<>
          {((file.kind==='generated'&&file.state!=='complete')||(file.uploaded&&['failed','processing'].includes(file.state)))&&
            <button type="button" className="button secondary" disabled={disabled}
              onClick={()=>void runFiles(()=>evidenceCommand({ type:'retry',id:file.id }))}>Retry archive</button>}
          {file.kind!=='generated'&&<>
            <label className="transfer-file-picker button secondary">Replace<input type="file" aria-label={`Replace ${file.name??labels[file.kind]}`} accept={accept} disabled={disabled}
              onChange={event=>{ const selected=event.target.files?.[0]; event.target.value='';
                if (selected) selectFiles([selected],{ replacesId:file.id! },file.kind as 'signed'|'supporting'); }} /></label>
            {['uploading','failed'].includes(file.state)&&!file.uploaded&&file.resumable&&
              <label className="transfer-file-picker button secondary">Resume<input type="file" aria-label={`Resume ${file.name??labels[file.kind]}`} accept={accept} disabled={disabled}
                onChange={event=>{ const selected=event.target.files?.[0]; event.target.value='';
                  if (selected) selectFiles([selected],{ resumeId:file.id! },file.kind as 'signed'|'supporting'); }} /></label>}
            {['uploading','failed'].includes(file.state)&&<button type="button" className="button secondary" disabled={disabled}
              onClick={()=>void runFiles(()=>evidenceCommand({ type:'withdraw',id:file.id }))}>Withdraw unfinished file</button>}
          </>}
        </>} />
          </li>)}</ul>
        </div>;
      })}
      {!activeFiles.some(file=>file.kind==='signed')&&<p>Signed receipt required for Accounting review.</p>}
      {receipt.canWriteEvidence&&<div className="transfer-evidence-upload">
        <Field label="Evidence type"><select disabled={disabled||!!queue?.change} value={queue?.kind??kind}
          onChange={event=>{
            const value=event.target.value==='signed'?'signed':'supporting';
            setKind(value);
            setQueue(existing=>existing?{ ...existing,kind:value }:null);
          }}>
          <option value="signed">Signed receipt</option><option value="supporting">Supporting evidence</option>
        </select></Field>
        <DocumentDropzone accept={accept} multiple disabled={disabled} browse="Browse files" drop="Drop evidence files here"
          help="PDF, JPEG, PNG or WebP. Up to 12 files, 20 MiB each and 45 MiB total."
          onFiles={files=>selectFiles(Array.from(files))} />
        {queue&&queue.receiptId!==receipt.id&&<p role="status">The receipt changed. Review the current receipt and choose the files again.</p>}
        {queue?.receiptId===receipt.id&&queue.files.length>0&&<>
          <ul className="transfer-upload-queue">
            {queue.files.map((file,index)=><li key={`${file.name}-${file.lastModified}-${index}`}>
              <MrfPdfRow name={file.name} size={`${new Intl.NumberFormat('en-PH',{maximumFractionDigits:1}).format(file.size/1024)} KiB`}
                status={labels[queue.kind]}
                detail={progress?.name===file.name&&<><p role="status">Uploading ({progress.percent}%)</p>
                  <progress aria-label={`Upload progress for ${progress.name}`} max={100} value={progress.percent} /></>}
                actions={<button type="button" className="button secondary" disabled={disabled} aria-label={`Remove ${file.name}`}
                  onClick={()=>setQueue(value=>value&&{ ...value,files:value.files.filter((_,position)=>position!==index) })}>Remove</button>} />
            </li>)}
          </ul>
          <div className="transfer-trip-actions">
            <button type="button" className="button primary" disabled={disabled} onClick={()=>void sendFiles()}>Upload</button>
            <button type="button" className="button secondary" disabled={disabled} onClick={()=>setQueue(null)}>Clear selection</button>
          </div>
        </>}
        {!progress&&fileBusy&&<p role="status">Saving receipt evidence…</p>}
        {error&&!draft&&<p role="alert" className="field-error">{error}</p>}
      </div>}
      {history.length>0&&<details><summary>Receipt file history</summary><ul>
        {history.map(file=><li key={file.id}><EvidenceFile file={file} /> · Receipt version {file.revision}
          {receipt.canWriteEvidence&&file.id&&file.kind==='generated'&&file.state!=='complete'&&
            <button type="button" className="button secondary" disabled={disabled}
              onClick={()=>void runFiles(()=>evidenceCommand({ type:'retry',id:file.id }))}>Retry archive</button>}
        </li>)}
      </ul></details>}
      {receipt.canReview&&!review&&<div className="form-actions">
        {canApprove&&<button type="button" className="button primary" disabled={disabled}
          onClick={()=>void send({ ...base,type:'approveTripEvidence',receiptVersionId:receipt.id })}>Approve receipt evidence</button>}
        {receipt.reviewState!=='needs_evidence'&&<button type="button" className="button secondary" disabled={disabled}
          onClick={()=>setReview({ reason:'',version:record.version })}>Request replacement evidence</button>}
      </div>}
      {receipt.canReview&&review&&<form onSubmit={event=>{ event.preventDefault();
        void send({ ...base,type:'requestTripEvidence',expectedVersion:review.version,receiptVersionId:receipt.id,reason:review.reason }); }}>
        <Field label="What needs to be replaced?"><textarea value={review.reason} required minLength={5} maxLength={2000}
          disabled={disabled} onChange={event=>setReview({ ...review,reason:event.target.value })} /></Field>
        <div className="form-actions">
          {review.version!==record.version&&<button type="button" className="button secondary" disabled={disabled}
            onClick={()=>setReview({ ...review,version:record.version })}>Use current version after review</button>}
          <button className="button primary" disabled={disabled||review.version!==record.version}>Save replacement request</button>
          <button type="button" className="button secondary" disabled={disabled} onClick={()=>setReview(null)}>Close</button>
        </div>
      </form>}
      </div>}
    </div>}
        </section>}
      </div>
    </RecordModal>
        {receipt&&<TransferActionModal open={!!postVersion} title="Post accepted stock" submitLabel="Confirm stock posting"
          disabled={disabled||!receipt.canPost||postVersion!==record.version} submitted={postSubmitted}
          onClose={()=>{setPostVersion(null);setPostSubmitted(false);}}
          onSubmit={event=>{
            event.preventDefault();
            if(!postVersion||postVersion!==record.version||!receipt.canPost||disabled) return;
            setPostSubmitted(true);
            void send({ ...base,type:'postTrip',expectedVersion:postVersion });
          }}>
          {postVersion&&<div className="transfer-effect">
            <dl><div><dt>Destination inventory</dt><dd>{trip.destinationName}</dd></div>
              <div><dt>Receipt version</dt><dd>{receipt.revision}</dd></div></dl>
            <h3>Stock to post</h3>
            <dl>{receipt.lines.filter(line=>/[1-9]/.test(line.accepted)).map(line=>
              <div key={line.lineId}><dt>{line.description}</dt><dd>{line.accepted} {line.unit}</dd></div>)}</dl>
          </div>}
          {postVersion&&postVersion!==record.version && <p role="status">The transfer changed. Close this confirmation and review the latest receipt.</p>}
        </TransferActionModal>}
    <TransferActionModal open={!!draft} title={draft?.action==='recountTrip'?`Recount receipt · ${trip.ref}`
      : `Confirm ${warehouse?'warehouse':'site'} receiving · ${trip.ref}`}
      submitLabel={draft?.action==='recountTrip'?'Save recount':'Save receiving'}
      disabled={disabled||!canCount||stale} submitted={submitted} onClose={()=>{setDraft(null);setError('');}} onSubmit={save}
      actions={stale&&canCount&&<button type="button" className="button secondary" disabled={disabled}
        onClick={()=>{setSubmitted(false);setDraft(value=>value&&{ ...value,version:record.version });}}>Use current version</button>}>
      {draft&&<fieldset disabled={disabled||!canCount} className="transfer-dialog-fields">
        {draft.action==='receiveTrip'&&<Field label="Actual arrival (PH)"><input type="datetime-local" step=".001" required value={draft.arrival}
          onChange={event=>setDraft({ ...draft,arrival:event.target.value })} /></Field>}
        {draft.lines.map(line=>{
          const material=record.lines.find(entry=>entry.id===line.lineId);
          const dispatched=trip.lines.find(entry=>entry.lineId===line.lineId)?.quantity??'0';
          const trimmed={ ...line,accepted:line.accepted.trim(),missing:line.missing.trim(),rejected:line.rejected.trim() };
          const issue=showCountErrors?countIssue(trimmed,dispatched):'';
          const issueId=`transfer-count-${trip.id}-${line.lineId}`;
          const needsReason=/[1-9]/.test(line.missing)||/[1-9]/.test(line.rejected)||!!line.issue;
          function change(patch:Partial<ReceiptCount>) {
            setSubmitted(false);
            setDraft(value=>value&&{ ...value,lines:value.lines.map(entry=>entry.lineId===line.lineId?{ ...entry,...patch }:entry) });
          }
          return <fieldset key={line.lineId} data-receipt-line={line.lineId} className="transfer-count-editor">
            <legend>{material?.stockName}</legend>
            <p>{dispatched} {material?.stockUnit} dispatched</p>
            <div className="transfer-count-fields">{counts.map(field=><Field key={field} label={field[0].toUpperCase()+field.slice(1)}>
              <input required inputMode="decimal" maxLength={80} value={line[field]}
                aria-invalid={issue==='Counts must add up to the dispatched quantity.'||undefined}
                aria-describedby={issue?issueId:undefined}
                onChange={event=>change({ [field]:event.target.value })} />
            </Field>)}</div>
            {needsReason&&<Field label="Discrepancy explanation"><textarea rows={2} maxLength={2000} value={line.issue}
              aria-invalid={issue==='Explain each discrepancy.'||undefined} aria-describedby={issue?issueId:undefined}
              onChange={event=>change({ issue:event.target.value })} /></Field>}
            {issue&&<p id={issueId} className="field-error" role="alert">{issue}</p>}
          </fieldset>;
        })}
        <Field label="Extra goods (optional)"><textarea rows={2} maxLength={2000} value={draft.extraGoods}
          onChange={event=>setDraft({ ...draft,extraGoods:event.target.value })} /></Field>
        {draft.action==='recountTrip'&&<Field label="Recount reason"><textarea rows={2} required minLength={5} maxLength={2000}
          value={draft.reason} onChange={event=>setDraft({ ...draft,reason:event.target.value })} /></Field>}
      </fieldset>}
      {draft&&stale&&canCount&&<p role="status">The transfer changed. Review the latest receipt before saving.</p>}
      {draft&&!canCount&&<p role="status">Receiving is unavailable for the current trip.</p>}
      {draft&&error&&<p role="alert" className="field-error">{error}</p>}
    </TransferActionModal>
  </>;
}
