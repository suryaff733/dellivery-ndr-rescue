import type { Address, ReasonCode, Slot } from '../tms/types.js';
import type { CourierNote } from './extras.js';
import type { Lang } from './lang.js';

export type ConvState =
  | 'awaiting_reply' // opening sent, customer has not answered yet
  | 'collecting' // talking, gathering details
  | 'awaiting_confirm' // we read the outcome back, waiting for yes/no
  | 'resolved' // outcome written to the TMS
  | 'closed' // abuse: closed politely, no write-back
  | 'opted_out' // STOP: never message again
  | 'handed_off'; // needs the desk (no reply after reminder, TMS failure, repeated confusion)

export type PendingAction =
  | { type: 'reattempt'; date: string; slot: Slot; note?: CourierNote }
  | { type: 'address'; address: Address }
  | { type: 'prepaid' }
  | { type: 'rto'; reason: string };

export interface Draft {
  dayOffset?: number;
  slot?: Slot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string; // only when the customer named it
  note?: CourierNote; // "call before coming"
}

export interface Conversation {
  id: string;
  awb: string;
  ndrId: string;
  brand: string;
  city: string;
  pincode?: string; // on the order; missing on chats opened before 22 Dec
  // For answering questions about the order; missing on chats opened before 23 Dec.
  paymentMode?: string;
  codAmount?: number;
  items?: string[];
  reason: ReasonCode;
  customerName: string;
  language: Lang;
  languageFixed?: boolean; // the customer asked for this language, so we stop guessing
  state: ConvState;
  draft: Draft;
  pending: PendingAction | null;
  outcome: PendingAction | null;
  lastQuestion: string;
  unclearCount: number;
  remindersSent: number;
  humanTakeover: boolean;
  llmInputTokens: number;
  llmOutputTokens: number;
  createdAt: string;
  lastCustomerAt: string | null;
  lastAgentAt: string | null;
  resolvedAt: string | null;
  source: 'eval' | 'poller' | 'sandbox';
}

export type EventType =
  | 'NDR_RECEIVED'
  | 'MESSAGE_IN'
  | 'MESSAGE_OUT'
  | 'UNDERSTOOD'
  | 'COURIER_NOTE'
  | 'TMS_WRITE_ATTEMPT'
  | 'TMS_WRITE_OK'
  | 'TMS_WRITE_REJECTED'
  | 'TMS_WRITE_RECONCILED'
  | 'TMS_WRITE_FAILED'
  | 'PINCODE_CHECKED'
  | 'REMINDER_SENT'
  | 'HANDED_OFF'
  | 'HUMAN_TAKEOVER'
  | 'HUMAN_RELEASED'
  | 'OPTED_OUT'
  | 'CLOSED'
  | 'RESOLVED';

export interface TimelineEvent {
  awb: string;
  conversationId: string;
  type: EventType;
  detail: Record<string, unknown>;
  at: string;
}

export interface ChatMessage {
  conversationId: string;
  role: 'customer' | 'agent' | 'human';
  text: string;
  at: string;
}
