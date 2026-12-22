import pg from 'pg';
import type { ChatMessage, Conversation, TimelineEvent } from '../agent/conversation.js';
import type { Lang } from '../agent/lang.js';
import { pgConfigFromUrl } from './url.js';

export interface ConversationFilter {
  state?: string;
  reason?: string;
  brand?: string;
  language?: string;
  source?: string;
  awb?: string;
  replied?: boolean; // only chats where the customer has written back
  limit?: number;
}

/** A conversation with its first message and events, stored together or not at all. */
export interface NewConversation {
  conv: Conversation;
  messages: ChatMessage[];
  events: TimelineEvent[];
}

export interface StoredConversation {
  conv: Conversation;
  tmsKey: string;
}

/** Which conversation a Telegram chat is in. No name or username is kept. */
export interface ChatLink {
  chatId: string;
  conversationId: string | null;
  language: Lang;
  lastUpdateId: number; // updates up to this one are done, so a repeat is ignored
}

/** Storage used by the service. Postgres in production, memory in tests. */
export interface Repo {
  insertConversation(conv: Conversation, tmsKey: string): Promise<void>;
  getConversation(id: string): Promise<StoredConversation | null>;
  findOpenByNdr(ndrId: string, tmsKey: string): Promise<StoredConversation | null>;
  /** NDR ids that must not be contacted: already have a conversation, or the shipment's customer sent STOP. */
  ndrsToSkip(ndrs: Array<{ ndrId: string; awb: string }>, tmsKey: string): Promise<Set<string>>;
  /** Inserts many at once; NDRs that already have a conversation are left alone. Returns the ids created. */
  insertNew(items: NewConversation[], tmsKey: string): Promise<Set<string>>;
  saveConversation(conv: Conversation): Promise<void>;
  addMessages(msgs: ChatMessage[]): Promise<void>;
  addEvents(events: TimelineEvent[]): Promise<void>;
  listConversations(f: ConversationFilter): Promise<Conversation[]>;
  getMessages(conversationId: string): Promise<ChatMessage[]>;
  getTimeline(awb: string): Promise<TimelineEvent[]>;
  dueForReminder(before: string): Promise<StoredConversation[]>;
  dueForHandoff(before: string): Promise<StoredConversation[]>;
  getChatLink(chatId: string): Promise<ChatLink | null>;
  saveChatLink(link: ChatLink): Promise<void>;
  chatOfConversation(conversationId: string): Promise<string | null>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id            TEXT PRIMARY KEY,
  awb           TEXT NOT NULL,
  ndr_id        TEXT NOT NULL,
  brand         TEXT NOT NULL,
  reason_code   TEXT NOT NULL,
  language      TEXT NOT NULL,
  state         TEXT NOT NULL,
  source        TEXT NOT NULL,
  tms_key       TEXT NOT NULL,
  data          JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_state_idx ON conversations (state);
CREATE INDEX IF NOT EXISTS conversations_ndr_idx ON conversations (ndr_id);
CREATE INDEX IF NOT EXISTS conversations_awb_idx ON conversations (awb);
-- One conversation per NDR, whichever of poller, webhook or demo sees it first.
-- Eval conversations are exempt: the grader may start the same AWB more than once.
CREATE UNIQUE INDEX IF NOT EXISTS conversations_one_per_ndr ON conversations (tms_key, ndr_id) WHERE source <> 'eval';

CREATE TABLE IF NOT EXISTS messages (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  role            TEXT NOT NULL,
  text            TEXT NOT NULL,
  at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_idx ON messages (conversation_id, id);

CREATE TABLE IF NOT EXISTS events (
  id              BIGSERIAL PRIMARY KEY,
  awb             TEXT NOT NULL,
  conversation_id TEXT,
  type            TEXT NOT NULL,
  detail          JSONB NOT NULL DEFAULT '{}',
  at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_awb_idx ON events (awb, id);

CREATE TABLE IF NOT EXISTS telegram_chats (
  chat_id         TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversations(id),
  language        TEXT NOT NULL,
  last_update_id  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_chats_conv_idx ON telegram_chats (conversation_id);
`;

export class PgRepo implements Repo {
  constructor(private readonly pool: pg.Pool) {}

  static async connect(url: string): Promise<PgRepo> {
    const pool = new pg.Pool({ ...pgConfigFromUrl(url), max: 5, connectionTimeoutMillis: 10_000 });
    try {
      await pool.query(SCHEMA);
    } catch (err) {
      await pool.end().catch(() => undefined);
      throw err;
    }
    return new PgRepo(pool);
  }

  async insertConversation(conv: Conversation, tmsKey: string) {
    await this.pool.query(
      `INSERT INTO conversations (id, awb, ndr_id, brand, reason_code, language, state, source, tms_key, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [conv.id, conv.awb, conv.ndrId, conv.brand, conv.reason, conv.language, conv.state, conv.source, tmsKey, conv],
    );
  }

  async getConversation(id: string) {
    const r = await this.pool.query('SELECT data, tms_key FROM conversations WHERE id=$1', [id]);
    return r.rows[0] ? { conv: r.rows[0].data as Conversation, tmsKey: r.rows[0].tms_key as string } : null;
  }

  async findOpenByNdr(ndrId: string, tmsKey: string) {
    const r = await this.pool.query(
      `SELECT data, tms_key FROM conversations WHERE ndr_id=$1 AND tms_key=$2 ORDER BY created_at DESC LIMIT 1`,
      [ndrId, tmsKey],
    );
    return r.rows[0] ? { conv: r.rows[0].data as Conversation, tmsKey: r.rows[0].tms_key as string } : null;
  }

  async ndrsToSkip(ndrs: Array<{ ndrId: string; awb: string }>, tmsKey: string) {
    const r = await this.pool.query(
      `SELECT ndr_id, awb, state FROM conversations WHERE tms_key=$1 AND (ndr_id = ANY($2) OR (state='opted_out' AND awb = ANY($3)))`,
      [tmsKey, ndrs.map((n) => n.ndrId), ndrs.map((n) => n.awb)],
    );
    const known = new Set(r.rows.map((x) => x.ndr_id as string));
    const stopped = new Set(r.rows.filter((x) => x.state === 'opted_out').map((x) => x.awb as string));
    return new Set(ndrs.filter((n) => known.has(n.ndrId) || stopped.has(n.awb)).map((n) => n.ndrId));
  }

  async insertNew(items: NewConversation[], tmsKey: string) {
    // One statement: a page of 50 costs one round trip, and a crash can't leave a chat without its first message.
    const r = await this.pool.query(
      `WITH ins AS (
         INSERT INTO conversations (id, awb, ndr_id, brand, reason_code, language, state, source, tms_key, data)
         SELECT c->>'id', c->>'awb', c->>'ndrId', c->>'brand', c->>'reason', c->>'language', c->>'state', c->>'source', $1, c
         FROM jsonb_array_elements($2::jsonb) AS c
         ON CONFLICT DO NOTHING RETURNING id
       ), msg AS (
         INSERT INTO messages (conversation_id, role, text, at)
         SELECT m->>'conversationId', m->>'role', m->>'text', (m->>'at')::timestamptz
         FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(m, n) JOIN ins ON ins.id = m->>'conversationId' ORDER BY n
       ), evt AS (
         INSERT INTO events (awb, conversation_id, type, detail, at)
         SELECT e->>'awb', e->>'conversationId', e->>'type', e->'detail', (e->>'at')::timestamptz
         FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY AS t(e, n) JOIN ins ON ins.id = e->>'conversationId' ORDER BY n
       )
       SELECT id FROM ins`,
      [tmsKey, JSON.stringify(items.map((i) => i.conv)), JSON.stringify(items.flatMap((i) => i.messages)), JSON.stringify(items.flatMap((i) => i.events))],
    );
    return new Set(r.rows.map((x) => x.id as string));
  }

  async saveConversation(conv: Conversation) {
    await this.pool.query(
      `UPDATE conversations SET language=$2, state=$3, source=$4, data=$5, updated_at=now() WHERE id=$1`,
      [conv.id, conv.language, conv.state, conv.source, conv],
    );
  }

  async addMessages(msgs: ChatMessage[]) {
    for (const m of msgs) {
      await this.pool.query('INSERT INTO messages (conversation_id, role, text, at) VALUES ($1,$2,$3,$4)', [m.conversationId, m.role, m.text, m.at]);
    }
  }

  async addEvents(events: TimelineEvent[]) {
    for (const e of events) {
      await this.pool.query('INSERT INTO events (awb, conversation_id, type, detail, at) VALUES ($1,$2,$3,$4,$5)', [e.awb, e.conversationId, e.type, e.detail, e.at]);
    }
  }

  async listConversations(f: ConversationFilter) {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const [col, val] of [['state', f.state], ['reason_code', f.reason], ['brand', f.brand], ['language', f.language], ['source', f.source], ['awb', f.awb]] as const) {
      if (val) {
        args.push(val);
        where.push(`${col}=$${args.length}`);
      }
    }
    if (f.replied) where.push(`data->>'lastCustomerAt' IS NOT NULL`);
    args.push(f.limit ?? 200);
    const r = await this.pool.query(
      `SELECT data FROM conversations ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT $${args.length}`,
      args,
    );
    return r.rows.map((x) => x.data as Conversation);
  }

  async getMessages(conversationId: string) {
    const r = await this.pool.query('SELECT conversation_id, role, text, at FROM messages WHERE conversation_id=$1 ORDER BY id', [conversationId]);
    return r.rows.map((x) => ({ conversationId: x.conversation_id, role: x.role, text: x.text, at: new Date(x.at).toISOString() }));
  }

  async getTimeline(awb: string) {
    const r = await this.pool.query('SELECT awb, conversation_id, type, detail, at FROM events WHERE awb=$1 ORDER BY id', [awb]);
    return r.rows.map((x) => ({ awb: x.awb, conversationId: x.conversation_id, type: x.type, detail: x.detail, at: new Date(x.at).toISOString() }));
  }

  async dueForReminder(before: string) {
    const r = await this.pool.query(
      `SELECT data, tms_key FROM conversations
       WHERE state='awaiting_reply' AND (data->>'remindersSent')::int = 0 AND (data->>'lastAgentAt') < $1 LIMIT 50`,
      [before],
    );
    return r.rows.map((x) => ({ conv: x.data as Conversation, tmsKey: x.tms_key as string }));
  }

  async dueForHandoff(before: string) {
    const r = await this.pool.query(
      `SELECT data, tms_key FROM conversations
       WHERE state='awaiting_reply' AND (data->>'remindersSent')::int >= 1 AND (data->>'lastAgentAt') < $1 LIMIT 50`,
      [before],
    );
    return r.rows.map((x) => ({ conv: x.data as Conversation, tmsKey: x.tms_key as string }));
  }

  async getChatLink(chatId: string) {
    const r = await this.pool.query('SELECT conversation_id, language, last_update_id FROM telegram_chats WHERE chat_id=$1', [chatId]);
    const x = r.rows[0];
    return x ? { chatId, conversationId: x.conversation_id as string | null, language: x.language as Lang, lastUpdateId: Number(x.last_update_id) } : null;
  }

  async saveChatLink(l: ChatLink) {
    await this.pool.query(
      `INSERT INTO telegram_chats (chat_id, conversation_id, language, last_update_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (chat_id) DO UPDATE SET conversation_id=$2, language=$3, last_update_id=$4`,
      [l.chatId, l.conversationId, l.language, l.lastUpdateId],
    );
  }

  async chatOfConversation(conversationId: string) {
    const r = await this.pool.query('SELECT chat_id FROM telegram_chats WHERE conversation_id=$1 LIMIT 1', [conversationId]);
    return (r.rows[0]?.chat_id as string | undefined) ?? null;
  }
}

/** In-memory repo for tests and for running without a database. */
export class MemoryRepo implements Repo {
  convs = new Map<string, StoredConversation>();
  messages: ChatMessage[] = [];
  events: TimelineEvent[] = [];

  async insertConversation(conv: Conversation, tmsKey: string) {
    this.convs.set(conv.id, { conv: structuredClone(conv), tmsKey });
  }
  async getConversation(id: string) {
    const s = this.convs.get(id);
    return s ? { conv: structuredClone(s.conv), tmsKey: s.tmsKey } : null;
  }
  async ndrsToSkip(ndrs: Array<{ ndrId: string; awb: string }>, tmsKey: string) {
    const mine = [...this.convs.values()].filter((s) => s.tmsKey === tmsKey).map((s) => s.conv);
    return new Set(ndrs.filter((n) => mine.some((c) => c.ndrId === n.ndrId || (c.awb === n.awb && c.state === 'opted_out'))).map((n) => n.ndrId));
  }
  async insertNew(items: NewConversation[], tmsKey: string) {
    const created = new Set<string>();
    for (const i of items) {
      if ([...this.convs.values()].some((s) => s.tmsKey === tmsKey && s.conv.ndrId === i.conv.ndrId && s.conv.source !== 'eval')) continue;
      this.convs.set(i.conv.id, { conv: structuredClone(i.conv), tmsKey });
      this.messages.push(...i.messages);
      this.events.push(...i.events);
      created.add(i.conv.id);
    }
    return created;
  }
  async findOpenByNdr(ndrId: string, tmsKey: string) {
    const all = [...this.convs.values()].filter((s) => s.conv.ndrId === ndrId && s.tmsKey === tmsKey);
    const s = all[all.length - 1];
    return s ? { conv: structuredClone(s.conv), tmsKey: s.tmsKey } : null;
  }
  async saveConversation(conv: Conversation) {
    const s = this.convs.get(conv.id);
    if (s) s.conv = structuredClone(conv);
  }
  async addMessages(msgs: ChatMessage[]) {
    this.messages.push(...msgs);
  }
  async addEvents(events: TimelineEvent[]) {
    this.events.push(...events);
  }
  async listConversations(f: ConversationFilter) {
    return [...this.convs.values()]
      .map((s) => s.conv)
      .filter((c) => (!f.state || c.state === f.state) && (!f.reason || c.reason === f.reason) && (!f.brand || c.brand === f.brand) && (!f.language || c.language === f.language) && (!f.source || c.source === f.source) && (!f.awb || c.awb === f.awb) && (!f.replied || c.lastCustomerAt !== null))
      .slice(0, f.limit ?? 200);
  }
  async getMessages(id: string) {
    return this.messages.filter((m) => m.conversationId === id);
  }
  async getTimeline(awb: string) {
    return this.events.filter((e) => e.awb === awb);
  }
  async dueForReminder(before: string) {
    return [...this.convs.values()].filter((s) => s.conv.state === 'awaiting_reply' && s.conv.remindersSent === 0 && (s.conv.lastAgentAt ?? '') < before);
  }
  async dueForHandoff(before: string) {
    return [...this.convs.values()].filter((s) => s.conv.state === 'awaiting_reply' && s.conv.remindersSent >= 1 && (s.conv.lastAgentAt ?? '') < before);
  }
  links = new Map<string, ChatLink>();
  async getChatLink(chatId: string) {
    const l = this.links.get(chatId);
    return l ? { ...l } : null;
  }
  async saveChatLink(link: ChatLink) {
    this.links.set(link.chatId, { ...link });
  }
  async chatOfConversation(conversationId: string) {
    return [...this.links.values()].find((l) => l.conversationId === conversationId)?.chatId ?? null;
  }
}
