import { createHash } from 'node:crypto';
import { TmsClient, TmsError, TmsUnavailableError } from '../tms/client.js';
import type { Shipment } from '../tms/types.js';
import { TMS_NOTE } from './extras.js';
import type { PendingAction } from './conversation.js';

export type WriteResult =
  | { ok: true; shipment: Shipment | null; reconciled: boolean; key: string }
  | { ok: false; kind: 'rejected'; code: string; message: string; key: string }
  | { ok: false; kind: 'unavailable'; message: string; key: string };

/**
 * Idempotency-Key for one outcome on one NDR. The same NDR + action + payload
 * always gives the same key, so any retry (lost response, crash, a second
 * "yes" from the customer) is replayed by the TMS instead of double-booking.
 */
export function writeKey(ndrId: string, action: PendingAction): string {
  return createHash('sha256').update(`${ndrId}|${JSON.stringify(action)}`).digest('hex').slice(0, 40);
}

async function send(tms: TmsClient, awb: string, action: PendingAction, key: string): Promise<Shipment> {
  switch (action.type) {
    case 'reattempt':
      return tms.scheduleReattempt(awb, { date: action.date, slot: action.slot, note: action.note ? `Customer confirmed on chat. ${TMS_NOTE[action.note]}` : 'Customer confirmed on chat' }, key);
    case 'address':
      return tms.updateAddress(awb, action.address, key);
    case 'prepaid':
      return tms.switchToPrepaid(awb, key);
    case 'rto':
      return tms.confirmRto(awb, action.reason, key);
  }
}

/** Does the shipment already show this outcome? Used after a lost response. */
export function shipmentShows(s: Shipment, action: PendingAction): boolean {
  switch (action.type) {
    case 'reattempt':
      return s.next_attempt?.date === action.date && s.next_attempt?.slot === action.slot;
    case 'address':
      return s.address?.pincode === action.address.pincode && s.address?.line1 === action.address.line1;
    case 'prepaid':
      return /PREPAID/i.test(s.payment_mode);
    case 'rto':
      return s.status === 'RTO_CONFIRMED';
  }
}

/**
 * Writes an outcome to the TMS exactly once.
 * 1. Send with a stable Idempotency-Key (the client retries 5xx/429/network with the same key).
 * 2. If it still fails, re-read the shipment: if the outcome is there, the write
 *    succeeded and only the response was lost, so report success.
 */
export async function writeOutcome(tms: TmsClient, ndrId: string, awb: string, action: PendingAction): Promise<WriteResult> {
  const key = writeKey(ndrId, action);
  try {
    const shipment = await send(tms, awb, action, key);
    return { ok: true, shipment, reconciled: false, key };
  } catch (err) {
    if (err instanceof TmsError) return { ok: false, kind: 'rejected', code: err.code, message: err.message, key };
    try {
      const shipment = await tms.getShipment(awb);
      if (shipmentShows(shipment, action)) return { ok: true, shipment, reconciled: true, key };
    } catch {
      /* fall through */
    }
    const message = err instanceof TmsUnavailableError ? err.message : (err as Error).message;
    return { ok: false, kind: 'unavailable', message, key };
  }
}

export async function writeOptOut(tms: TmsClient, ndrId: string, awb: string): Promise<boolean> {
  const key = createHash('sha256').update(`${ndrId}|opt-out`).digest('hex').slice(0, 40);
  try {
    await tms.optOut(awb, key);
    return true;
  } catch {
    try {
      return (await tms.getShipment(awb)).opted_out === true;
    } catch {
      return false;
    }
  }
}
