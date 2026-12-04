import "server-only";
import { readSession } from "@/src/server/auth/session";
import { cookieAuthClient } from "@/src/server/auth/clients";
import { projectDirectory, projectDetail } from "@/src/server/projects/projects";
import { accountDirectory } from "@/src/server/accounts/accounts";
import { UUID_PATTERN } from "@/src/domain/auth/session";
import { requestView } from "@/src/server/requests/drafts";
import { quotationsView } from "@/src/server/quotations/drafts";
import { supplierView } from "@/src/server/suppliers/suppliers";
import { sameApplicationOrigin } from "../request-origin.ts";
import { purchasingView, purchasingDirectory } from "@/src/server/purchasing/purchasing";
import { procurementView } from "@/src/server/purchasing/procurement";
import { quotationActor } from "@/src/server/quotations/drafts";
import { serviceRpc } from "@/src/server/auth/service-rpc";

import { paymentsView } from "@/src/server/payments/payments";
import { deliveriesView } from '@/src/server/deliveries/deliveries';
import { transferView } from '@/src/server/transfers/transfers';
import { inventoryView } from '@/src/server/inventory/inventory';
import { parseInventoryQuery } from '@/src/domain/inventory/contracts';

const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie", "Referrer-Policy": "no-referrer" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
function sameOrigin(request: Request) {
  return sameApplicationOrigin(request);
}
export async function foundationResponse(request: Request, credentials = false) {
  if (!sameOrigin(request)) return json({ error: "Same-origin access required." }, 403);
  try {
    const current = await readSession();
    if (!current) return json({ error: "Sign in again. Your session ended or access changed." }, 401);
    if (!current.activeRole) return json({ error: "Choose a current role." }, 409);
    const session = { ...current.context, activeRole: current.activeRole };
    if (credentials) {
      const client = await cookieAuthClient(true);
      if (!client) return json({ error: "Session checks are unavailable." }, 503);
      const result = await client.auth.getSession();
      if (result.error || !result.data.session) return json({ error: "Sign in again." }, 401);
      let token = result.data.session;
      if ((token.expires_at ?? 0) * 1000 <= Date.now() + 60000) {
        const renewed = await client.auth.refreshSession();
        if (renewed.error || !renewed.data.session) return json({ error: "Session renewal is unavailable. Retry." }, 503);
        token = renewed.data.session;
      }
      const verified = await client.auth.getClaims(token.access_token);
      if (verified.error || verified.data?.claims.sub !== session.userId || verified.data.claims.session_id !== current.sessionId)
        return json({ error: "Sign in again." }, 401);
      return json({ session, sessionId: current.sessionId,
        topic: `foundation:${session.userId}:${session.revision}:${current.sessionId}`,
        accessToken: token.access_token, expiresAt: token.expires_at });
    }
    const query = new URL(request.url).searchParams, view = query.get("view");
    if (view === "procurement") {
      if (session.activeRole === "Site Personnel") return json({ error: "Procurement access denied." }, 403);
      const id = query.get("mrfId");
      if (!id || !UUID_PATTERN.test(id)) return json({ error: "Valid MRF required." }, 400);
      const data = await procurementView(id);
      return data ? json({ session, view: { kind: "procurement", data } }) : json({ error: "Request unavailable." }, 404);
    }
    if (view==='inventory') {
      const selection=parseInventoryQuery(query.get('mode'),query.get('projectId'),query.get('target'));
      if (!selection) return json({ error:'Invalid inventory selection.' },400);
      return json({ session,view:{ kind:'inventory',data:await inventoryView(selection) } });
    }
    if (view === 'transfers') {
      const mrf = query.get('mrfId'), transfer = query.get('transferId');
      if ((mrf && transfer) || (mrf && !UUID_PATTERN.test(mrf)) || (transfer && !UUID_PATTERN.test(transfer))) {
        return json({ error:'Valid material request or transfer required.' },400);
      }
      const data = await transferView(mrf ?? undefined, transfer ?? undefined);
      return json({ session,view:{ kind:'transfers',data:data ?? { records:[],sourcing:null } } });
    }
    if (view === 'deliveries') return json({ session, view:{ kind:'deliveries', data:await deliveriesView() } });
    if (view === "payments") {
      if (session.activeRole === "Site Personnel") return json({ error: "Payment access denied." }, 403);
      const poId = query.get("poId");
      if (poId && !UUID_PATTERN.test(poId)) return json({ error: "Valid PO required." }, 400);
      return json({ session, view: { kind: "payments", data: await paymentsView(poId ?? undefined) } });
    }
    if (view === "purchasing" || view === "purchaseOrders") {
      if (session.activeRole === "Site Personnel") return json({ error: "Purchasing access denied." }, 403);
      if (view === "purchaseOrders") return json({ session, view: { kind: "purchaseOrders", data: { role: session.activeRole, records: await purchasingDirectory() } } });
      let id = query.get("mrfId");
      const poId = query.get("poId");
      if (poId) {
        if (!UUID_PATTERN.test(poId)) return json({ error: "Valid PO required." }, 400);
        const parent = await serviceRpc("purchasing_po_request", { actor: await quotationActor(), po_id: poId });
        if (typeof parent !== "string") return json({ error: "PO unavailable." }, 404);
        id = parent;
      }
      if (!id || !UUID_PATTERN.test(id)) return json({ error: "Valid MRF required." }, 400);
      return json({ session, view: { kind: "purchasing", data: await purchasingView(id) } });
    }
    if (view === "quotations") {
      if (session.activeRole === "Site Personnel") return json({ error: "Quotation access denied." }, 403);
      const id = query.get("mrfId");
      if (!id || !UUID_PATTERN.test(id)) return json({ error: "Valid MRF required." }, 400);
      return json({ session, view: { kind: "quotations", data: await quotationsView(id) } });
    }
    if (view === "suppliers") {
      if (session.activeRole === "Site Personnel") return json({ error: "Supplier access denied." }, 403);
      const id = query.get("supplierId");
      if (id && !UUID_PATTERN.test(id)) return json({ error: "Valid supplier required." }, 400);
      return json({ session, view: { kind: "suppliers", data: await supplierView(id ?? undefined) } });
    }
    if (view === "requests") {
      const id = query.get("requestId");
      if (id && !UUID_PATTERN.test(id)) return json({ error: "Valid request required." }, 400);
      return json({ session, view: { kind: "requests", data: await requestView(id ?? undefined) } });
    }
    if (view === "projects") return json({ session, view: { kind: "projects", data: await projectDirectory() } });
    if (view === "project") {
      const id = query.get("projectId");
      if (!id || !UUID_PATTERN.test(id)) return json({ error: "Valid project required." }, 400);
      return json({ session, view: { kind: "project", data: await projectDetail(id) } });
    }
    if (view === "accounts") {
      if (session.activeRole !== "Administrator") return json({ error: "Administrator role required." }, 403);
      return json({ session, view: { kind: "accounts", data: await accountDirectory() } });
    }
    if (view === "session") return json({ session });
    return json({ error: "Supported foundation view required." }, 400);
  } catch {
    return json({ error: "Updates could not be checked. Your draft is preserved. Retry." }, 503);
  }
}
