'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Field } from '@/src/components/ui/Primitives';
import { hasOnwardQuantity, hasUnscheduledQuantity, type DeliveriesView } from '@/src/domain/deliveries/contracts';
import { philippineToday } from '@/src/domain/payments/payments';

type Filter = 'all' | 'pending' | 'registered';

export function DeliveryRegister({ view }: { view: DeliveriesView }) {
  const [filter, setFilter] = useState<Filter>('all');
  const logistics = view.role === 'Logistics';
  const orders = new Map(view.orders.map(order => [order.id, order]));
  const pendingOrders = logistics && filter !== 'registered' ? view.orders.filter(hasUnscheduledQuantity) : [];
  const pendingOnward = logistics && filter !== 'registered'
    ? view.deliveries.filter(delivery => orders.has(delivery.poId) && hasOnwardQuantity(delivery))
    : [];
  const registered = !logistics || filter !== 'pending' ? view.deliveries : [];
  const today = philippineToday();

  return <section className="panel">
    {logistics && <div className="delivery-register-filter"><Field label="Show deliveries"><select value={filter} onChange={event => setFilter(event.target.value as Filter)}>
      <option value="all">All</option>
      <option value="pending">To register</option>
      <option value="registered">Registered</option>
    </select></Field></div>}
    {pendingOrders.length + pendingOnward.length + registered.length === 0
      ? <p>{logistics && filter === 'pending' ? 'No deliveries are waiting to be registered.' : 'No deliveries have been registered yet.'}</p>
      : <div className="table-scroll" role="region" aria-label="Delivery register" tabIndex={0}>
        <table className="data-table">
          <thead><tr><th>Delivery</th><th>Project / PO</th><th>Route</th><th>Planned</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {pendingOrders.map(order => <tr key={order.id}>
              <td>Supplier load<small>{order.vendor}</small></td>
              <td>{order.project}<small>{order.ref}</small></td>
              <td>Supplier to site or warehouse</td>
              <td>—</td>
              <td><Badge value="To register" />{!order.cleared && <small>Awaiting Accounting clearance</small>}</td>
              <td><Link className="button secondary" prefetch={false} href={`/deliveries/new?poId=${order.id}`}>Register delivery</Link></td>
            </tr>)}
            {pendingOnward.map(parent => {
              const order = orders.get(parent.poId);
              return <tr key={`onward-${parent.id}`}>
                <td>Onward load<small>Warehouse receipt for <Link href={`/deliveries/${parent.id}`}>{parent.ref}</Link></small></td>
                <td>{order?.project}<small>{order?.ref}</small></td>
                <td>Warehouse to site</td>
                <td>—</td>
                <td><Badge value="To register" /></td>
                <td><Link className="button secondary" prefetch={false} href={`/deliveries/new?parentDeliveryId=${parent.id}`}>Register delivery</Link></td>
              </tr>;
            })}
            {registered.map(delivery => {
              const order = orders.get(delivery.poId);
              const discrepancy = delivery.receipt && (delivery.receipt.extraGoods
                || delivery.receipt.lines.some(line => /[1-9]/.test(line.missing) || /[1-9]/.test(line.rejected)));
              const route = delivery.parentDeliveryId ? 'Warehouse to site' : delivery.plan.route === 'site' ? 'Supplier to site' : 'Supplier to warehouse';
              return <tr key={delivery.id}>
                <td><Link href={`/deliveries/${delivery.id}`}>{delivery.ref}</Link></td>
                <td>{order?.project}<small>{order?.ref}</small></td>
                <td>{route}<small>{delivery.plan.destination}</small></td>
                <td>{delivery.plan.plannedDate} {delivery.plan.plannedTime}{delivery.state === 'scheduled' && delivery.plan.plannedDate < today && <Badge value="Overdue" />}</td>
                <td>
                  <Badge value={delivery.receipt?.postedAt ? 'Stock posted' : delivery.receipt ? 'Received' : delivery.state} />
                  {discrepancy && <small>{delivery.parentDeliveryId ? 'Transit discrepancy' : 'Procurement follow-up'}</small>}
                  {delivery.state === 'scheduled' && !delivery.parentDeliveryId && !order?.cleared && <small>Awaiting Accounting clearance</small>}
                </td>
                <td><Link className="button secondary" href={`/deliveries/${delivery.id}`} aria-label={`Open ${delivery.ref}`}>Open</Link></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
  </section>;
}
