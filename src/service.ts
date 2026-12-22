import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { ChatMessage, Conversation, EventType, TimelineEvent } from './agent/conversation.js';
import { handleCustomerMessage, MAX_CHARS, newConversation, openingMessage, type EngineDeps } from './agent/engine.js';
import { understandByLlm } from './agent/llm.js';
import { brandConfig } from './agent/brands.js';
import { applyTone, MSG } from './agent/messages.js';
import type { NewConversation, Repo } from './db/repo.js';
import { redactSecrets } from './privacy.js';
import { TmsClient } from './tms/client.js';
import type { NdrEvent } from './tms/types.js';

/** Serialises work per conversation so two messages can't race on the same state. */
export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.tails.set(key, next.catch(() => undefined));
    return next;
  }
}

export interface ServiceOptions {
  repo: Repo;
  tmsFactory?: (apiKey: string) => TmsClient;
  llm?: EngineDeps['llm'];
  now?: () => Date;
  brand?: EngineDeps['brand'];
}

export class RescueService {
  private readonly lock = new KeyedMutex();
  private remindersRunning = false;
  private readonly tmsClients = new Map<string, TmsClient>();

  /** Set by a push channel (Telegram). The web chat polls instead. */
  onOutbound: ((conversationId: string, text: string) => Promise<void>) | null = null;

  constructor(private readonly opts: ServiceOptions) {}

  /** Not awaited: a slow channel must not hold up the chat, and the message is already saved. */
  private push(conversationId: string, text: string) {
    void this.onOutbound?.(conversationId, text).catch(() => undefined);
  }

  get repo() {
    return this.opts.repo;
  }

  private now() {
    return this.opts.now?.() ?? new Date();
  }

  tms(apiKey: string): TmsClient {
    if (this.opts.tmsFactory) return this.opts.tmsFactory(apiKey);
    let c = this.tmsClients.get(apiKey);
    if (!c) {
      c = new TmsClient({ baseUrl: config.tmsBaseUrl, apiKey, requestsPerMinute: config.tmsRequestsPerMinute });
      this.tmsClients.set(apiKey, c);
    }
    return c;
  }

  private deps(tmsKey: string): EngineDeps {
    return {
      tms: this.tms(tmsKey),
      llm: this.opts.llm ?? ((text, ctx) => understandByLlm(text, ctx)),
      opsContact: process.env.OPS_CONTACT ?? 'the Dellivery support desk (number on your order SMS)',
      now: () => this.now(),
      brand: this.opts.brand,
    };
  }

  private async record(conv: Conversation, msgs: Array<Pick<ChatMessage, 'role' | 'text'>>, events: Array<{ type: EventType; detail: Record<string, unknown> }>) {
    const at = this.now().toISOString();
    await this.repo.addMessages(msgs.map((m) => ({ ...m, conversationId: conv.id, at })));
    await this.repo.addEvents(events.map((e): TimelineEvent => ({ ...e, awb: conv.awb, conversationId: conv.id, at })));
  }

  /**
   * Opens conversations for NDRs nobody has contacted yet. Used by the poller, the webhook
   * and the demo, which can all see the same NDR. Skips NDRs that already have a conversation
   * and shipments whose customer sent STOP. The database's unique index settles any race.
   */
  async startNew(ndrs: NdrEvent[], tmsKey: string, source: Conversation['source']): Promise<Conversation[]> {
    if (!ndrs.length) return [];
    const skip = await this.repo.ndrsToSkip(ndrs.map((n) => ({ ndrId: n.ndr_id, awb: n.awb })), tmsKey);
    const at = this.now().toISOString();
    const items = ndrs
      .filter((n) => !skip.has(n.ndr_id))
      .map((ndr): NewConversation => {
        const conv = newConversation(randomUUID(), ndr, source, this.now(), this.opts.brand);
        conv.lastAgentAt = at;
        const base = { awb: conv.awb, conversationId: conv.id, at };
        return {
          conv,
          messages: [{ conversationId: conv.id, role: 'agent', text: openingMessage(conv, this.opts.brand), at }],
          events: [
            { ...base, type: 'NDR_RECEIVED', detail: { ndrId: ndr.ndr_id, reason: ndr.reason_code, attemptedAt: ndr.attempted_at, source } },
            { ...base, type: 'MESSAGE_OUT', detail: { kind: 'opening', language: conv.language } },
          ],
        };
      });
    if (!items.length) return [];
    const created = await this.repo.insertNew(items, tmsKey);
    return items.map((i) => i.conv).filter((c) => created.has(c.id));
  }

  /** Demo chat for an NDR we just created. If the poller or webhook got to it first, use that chat. */
  async startDemo(ndr: NdrEvent, tmsKey: string) {
    let [conv] = await this.startNew([ndr], tmsKey, 'sandbox');
    if (!conv) {
      const found = await this.repo.findOpenByNdr(ndr.ndr_id, tmsKey);
      if (!found) throw new Error('demo conversation not found');
      conv = found.conv;
      conv.source = 'sandbox';
      await this.repo.saveConversation(conv);
    }
    return { conv, messages: (await this.repo.getMessages(conv.id)).map((m) => m.text) };
  }

  /** Opens a conversation for one NDR and sends the first message. */
  async startConversation(ndr: NdrEvent, tmsKey: string, source: Conversation['source']) {
    const conv = newConversation(randomUUID(), ndr, source, this.now(), this.opts.brand);
    const first = openingMessage(conv, this.opts.brand);
    conv.lastAgentAt = this.now().toISOString();
    await this.repo.insertConversation(conv, tmsKey);
    await this.record(conv, [{ role: 'agent', text: first }], [
      { type: 'NDR_RECEIVED', detail: { ndrId: ndr.ndr_id, reason: ndr.reason_code, attemptedAt: ndr.attempted_at, source } },
      { type: 'MESSAGE_OUT', detail: { kind: 'opening', language: conv.language } },
    ]);
    return { conv, messages: [first] };
  }

  /** Delivers one customer message and returns the agent's replies, after any TMS write-back. */
  async receiveMessage(conversationId: string, text: string) {
    return this.lock.run(conversationId, async () => {
      const stored = await this.repo.getConversation(conversationId);
      if (!stored) return null;
      const { conv, tmsKey } = stored;
      const { text: saved, found: secret } = redactSecrets(text.slice(0, MAX_CHARS)); // card numbers, OTPs and the like are never stored
      const step = await handleCustomerMessage(conv, text, this.deps(tmsKey));
      if (step.replies.length) conv.lastAgentAt = this.now().toISOString();
      await this.repo.saveConversation(conv);
      await this.record(
        conv,
        [{ role: 'customer', text: saved }, ...step.replies.map((r) => ({ role: 'agent' as const, text: r }))],
        [{ type: 'MESSAGE_IN', detail: {} }, ...step.events, ...step.replies.map(() => ({ type: 'MESSAGE_OUT' as const, detail: {} }))],
      );
      return { conv, messages: step.replies, saved, secret };
    });
  }

  /** Desk takes over (bot goes silent) or hands back. */
  async setTakeover(conversationId: string, on: boolean, agentName = 'desk') {
    return this.lock.run(conversationId, async () => {
      const stored = await this.repo.getConversation(conversationId);
      if (!stored) return null;
      stored.conv.humanTakeover = on;
      if (on && !['resolved', 'opted_out'].includes(stored.conv.state)) stored.conv.state = 'handed_off';
      if (!on && stored.conv.state === 'handed_off') stored.conv.state = stored.conv.pending ? 'awaiting_confirm' : 'collecting';
      await this.repo.saveConversation(stored.conv);
      await this.record(stored.conv, [], [{ type: on ? 'HUMAN_TAKEOVER' : 'HUMAN_RELEASED', detail: { by: agentName } }]);
      return stored.conv;
    });
  }

  /** A desk agent writes to the customer. Refused after STOP. */
  async humanSend(conversationId: string, text: string) {
    return this.lock.run(conversationId, async () => {
      const stored = await this.repo.getConversation(conversationId);
      if (!stored) return null;
      if (stored.conv.state === 'opted_out') return { error: 'Customer opted out; messaging is blocked.' };
      if (!stored.conv.humanTakeover) return { error: 'Take over the chat before sending, so the bot and you do not both reply.' };
      stored.conv.lastAgentAt = this.now().toISOString();
      await this.repo.saveConversation(stored.conv);
      await this.record(stored.conv, [{ role: 'human', text }], [{ type: 'MESSAGE_OUT', detail: { by: 'human' } }]);
      this.push(conversationId, text);
      return { ok: true };
    });
  }

  /** One reminder after REMINDER_AFTER_MIN of silence; after HANDOFF_AFTER_MIN more, hand to the desk. */
  async runReminders() {
    if (this.remindersRunning) return; // the previous run is still working through a backlog
    this.remindersRunning = true;
    try {
      await this.remindersOnce();
    } finally {
      this.remindersRunning = false;
    }
  }

  private async remindersOnce() {
    const now = this.now().getTime();
    const reminderCutoff = new Date(now - config.reminderAfterMin * 60_000).toISOString();
    const handoffCutoff = new Date(now - config.handoffAfterMin * 60_000).toISOString();
    for (const s of await this.repo.dueForReminder(reminderCutoff)) {
      await this.lock.run(s.conv.id, async () => {
        const fresh = await this.repo.getConversation(s.conv.id);
        if (!fresh || fresh.conv.state !== 'awaiting_reply' || fresh.conv.remindersSent > 0 || fresh.conv.humanTakeover) return;
        fresh.conv.remindersSent = 1;
        fresh.conv.lastAgentAt = this.now().toISOString();
        await this.repo.saveConversation(fresh.conv);
        const text = applyTone(MSG[fresh.conv.language].reminder, fresh.conv.language, (this.opts.brand ?? brandConfig)(fresh.conv.brand).tone);
        await this.record(fresh.conv, [{ role: 'agent', text }], [{ type: 'REMINDER_SENT', detail: {} }]);
        this.push(fresh.conv.id, text);
      });
    }
    for (const s of await this.repo.dueForHandoff(handoffCutoff)) {
      await this.lock.run(s.conv.id, async () => {
        const fresh = await this.repo.getConversation(s.conv.id);
        if (!fresh || fresh.conv.state !== 'awaiting_reply') return;
        fresh.conv.state = 'handed_off';
        await this.repo.saveConversation(fresh.conv);
        await this.record(fresh.conv, [], [{ type: 'HANDED_OFF', detail: { reason: 'no_reply_after_reminder' } }]);
      });
    }
  }
}
