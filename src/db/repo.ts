import pg from 'pg';
import type { ChatMessage, Conversation, TimelineEvent } from '../agent/conversation.js';
import { pgConfigFromUrl } from './url.js';

export interface ConversationFilter {
  state?: string;
  reason?: string;
  brand?: string;
  language?: string;
  limit?: number;
}

export interface StoredConversation {
  conv: Conversation;
  tmsKey: string;
}

/** Storage used by the service. Postgres in production, memory in tests. */
export interface Repo {
  insertConversation(conv: Conversation, tmsKey: string): Promise<void>;
  getConversation(id: string): Promise<StoredConversation | null>;
  findOpenByNdr(ndrId: string): Promise<StoredConversation | null>;
  saveConversation(conv: Conversation): Promise<void>;
  addMessages(msgs: ChatMessage[]): Promise<void>;
  addEvents(events: TimelineEvent[]): Promise<void>;
  listConversations(f: ConversationFilter): Promise<Conversation[]>;
  getMessages(conversationId: string): Promise<ChatMessage[]>;
  getTimeline(awb: string): Promise<TimelineEvent[]>;
  dueForReminder(before: string): Promise<StoredConversation[]>;
  dueForHandoff(before: string): Promise<StoredConversation[]>;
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

  async findOpenByNdr(ndrId: string) {
    const r = await this.pool.query(
      `SELECT data, tms_key FROM conversations WHERE ndr_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [ndrId],
    );
    return r.rows[0] ? { conv: r.rows[0].data as Conversation, tmsKey: r.rows[0].tms_key as string } : null;
  }

  async saveConversation(conv: Conversation) {
    await this.pool.query(
      `UPDATE conversations SET language=$2, state=$3, data=$4, updated_at=now() WHERE id=$1`,
      [conv.id, conv.language, conv.state, conv],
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
    for (const [col, val] of [['state', f.state], ['reason_code', f.reason], ['brand', f.brand], ['language', f.language]] as const) {
      if (val) {
        args.push(val);
        where.push(`${col}=$${args.length}`);
      }
    }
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
  async findOpenByNdr(ndrId: string) {
    const all = [...this.convs.values()].filter((s) => s.conv.ndrId === ndrId);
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
      .filter((c) => (!f.state || c.state === f.state) && (!f.reason || c.reason === f.reason) && (!f.brand || c.brand === f.brand) && (!f.language || c.language === f.language))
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
}
