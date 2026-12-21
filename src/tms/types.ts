export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'FUTURE_DELIVERY_REQUESTED'
  | 'CUSTOMER_REFUSED'
  | 'COD_NOT_READY';

export type Slot = 'morning' | 'afternoon' | 'evening';

export interface Address {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: 'COD' | 'PREPAID' | string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: Address;
  items: { sku: string; name: string; qty: number }[];
}

export interface NdrPage {
  data: NdrEvent[];
  page: number;
  per_page: number;
  total: number;
  next_page: number | null;
}

export interface TimelineEntry {
  at: string;
  event: string;
  detail: string;
}

export interface Shipment {
  awb: string;
  brand?: string;
  status: string; // NDR | REATTEMPT_SCHEDULED | RTO_CONFIRMED | ...
  payment_mode: string;
  cod_amount?: number;
  address: Address;
  next_attempt: { date: string; slot: Slot } | null;
  payment_link?: string | null;
  opted_out: boolean;
  timeline?: TimelineEntry[];
}

export interface Pincode {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}
