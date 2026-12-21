import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { ChatMessage, Conversation, EventType, TimelineEvent } from './agent/conversation.js';
import { handleCustomerMessage, newConversation, openingMessage, type EngineDeps } from './agent/engine.js';
import { understandByLlm } from './agent/llm.js';
import { MSG } from './agent/messages.js';
import type { Repo } from './db/repo.js';
import { TmsClient } from './tms/client.js';
import type { NdrEvent } from './tms/types.js';

/** Serialises work per conversation so two messages can't race on the same state. */
class KeyedMutex {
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
}

export class RescueService {
  private readonly lock = new KeyedMutex();
  private readonly tmsClients = new Map<string, TmsClient>();

  constructor(private readonly opts: ServiceOptions) {}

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
    };
  }

  private async record(conv: Conversation, msgs: Array<Pick<ChatMessage, 'role' | 'text'>>, events: Array<{ type: EventType; detail: Record<string, unknown> }>) {
    const at = this.now().toISOString();
    await this.repo.addMessages(msgs.map((m) => ({ ...m, conversationId: conv.id, at })));
    await this.repo.addEvents(events.map((e): TimelineEvent => ({ ...e, awb: conv.awb, conversationId: conv.id, at })));
  }

  /** Opens a conversation for one NDR and sends the first message. */
  async startConversation(ndr: NdrEvent, tmsKey: string, source: Conversation['source']) {
    const conv = newConversation(randomUUID(), ndr, source, this.now());
    const first = openingMessage(conv);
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
      const step = await handleCustomerMessage(conv, text, this.deps(tmsKey));
      if (step.replies.length) conv.lastAgentAt = this.now().toISOString();
      await this.repo.saveConversation(conv);
      await this.record(
        conv,
        [{ role: 'customer', text }, ...step.replies.map((r) => ({ role: 'agent' as const, text: r }))],
        [{ type: 'MESSAGE_IN', detail: {} }, ...step.events, ...step.replies.map(() => ({ type: 'MESSAGE_OUT' as const, detail: {} }))],
      );
      return { conv, messages: step.replies };
    });
  }

  /** Desk takes over (bot goes silent) or hands back. */
  async setTakeover(conversationId: string, on: boolean, agentName = 'desk') {
    return this.lock.run(conversationId, async () => {
      const stored = await this.repo.getConversation(conversationId);
      if (!stored) return null;
      stored.conv.humanTakeover = on;
      if (on && !['resolved', 'opted_out'].includes(stored.conv.state)) stored.conv.state = 'handed_off';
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
      stored.conv.lastAgentAt = this.now().toISOString();
      await this.repo.saveConversation(stored.conv);
      await this.record(stored.conv, [{ role: 'human', text }], [{ type: 'MESSAGE_OUT', detail: { by: 'human' } }]);
      return { ok: true };
    });
  }

  /** One reminder after REMINDER_AFTER_MIN of silence; after HANDOFF_AFTER_MIN more, hand to the desk. */
  async runReminders() {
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
        await this.record(fresh.conv, [{ role: 'agent', text: MSG[fresh.conv.language].reminder }], [{ type: 'REMINDER_SENT', detail: {} }]);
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
