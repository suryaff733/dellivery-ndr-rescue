import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Lang } from './agent/lang.js';
import type { PendingAction } from './agent/conversation.js';
import { config } from './config.js';
import type { ChatLink } from './db/repo.js';
import { IpLimiter, startSandboxChat } from './demo.js';
import { KeyedMutex, type RescueService } from './service.js';
import type { ReasonCode } from './tms/types.js';

/**
 * Telegram as a second customer channel. It only carries messages: understanding, confirming and
 * writing to the TMS is the same service the web chat uses. Off unless TELEGRAM_BOT_TOKEN is set.
 * We keep the numeric chat id to be able to answer, and no name, username or phone number.
 */
export interface TelegramStatus {
  username: string | null; // shown on the web page as a link once the bot is ready
  ready: boolean;
  lastError: string | null; // method and status or error code only, never the token
}

type Button = { text: string; callback_data: string };
interface Update {
  update_id: number;
  message?: { message_id: number; text?: string; chat: { id: number; type: string } };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number; type: string } } };
}

const LANGS: Array<[Lang, string]> = [['en', 'English'], ['hinglish', 'Hinglish'], ['hi', 'हिन्दी'], ['ta', 'தமிழ்']];
const REASONS: ReasonCode[] = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED'];
const WELCOME =
  "This is a practice demo of Dellivery's delivery assistant. You play a customer whose delivery failed. The customer and order are made up, so please don't type your own address, card number or OTP.\n\nChoose a language:";

const UI: Record<Lang, { pick: string; reasons: string[]; yes: string; no: string; again: string; failed: string; textOnly: string; slow: string; old: string }> = {
  en: {
    pick: 'What went wrong with the delivery?',
    reasons: ['Not reachable', 'Wrong address', 'No cash ready', 'Another day', 'Refused'],
    yes: 'Yes', no: 'No', again: 'Try another problem',
    failed: "Sorry, that didn't work just now. Please try again in a minute.",
    textOnly: 'I can only read text messages. Please type your reply.',
    slow: 'That is a lot of messages. Please try again a little later.',
    old: 'That question is no longer open.',
  },
  hinglish: {
    pick: 'Delivery mein kya dikkat hui?',
    reasons: ['Phone nahi laga', 'Galat address', 'Cash nahi tha', 'Kisi aur din', 'Order nahi liya'],
    yes: 'Haan', no: 'Nahi', again: 'Doosri problem try karein',
    failed: 'Sorry, abhi nahi ho paya. Ek minute baad phir try karein.',
    textOnly: 'Main sirf text message padh sakta hoon. Kripya type karke bhejein.',
    slow: 'Bahut saare messages aa gaye. Thodi der baad phir try karein.',
    old: 'Yeh sawaal ab khula nahi hai.',
  },
  hi: {
    pick: 'डिलीवरी में क्या दिक्कत हुई?',
    reasons: ['फ़ोन नहीं लगा', 'गलत पता', 'नकद नहीं था', 'किसी और दिन', 'ऑर्डर नहीं लिया'],
    yes: 'हाँ', no: 'नहीं', again: 'दूसरी समस्या आज़माएँ',
    failed: 'माफ़ कीजिए, अभी नहीं हो पाया। एक मिनट बाद फिर कोशिश करें।',
    textOnly: 'मैं केवल टेक्स्ट संदेश पढ़ सकता हूँ। कृपया लिखकर भेजें।',
    slow: 'बहुत सारे संदेश आ गए। थोड़ी देर बाद फिर कोशिश करें।',
    old: 'यह सवाल अब खुला नहीं है।',
  },
  ta: {
    pick: 'டெலிவரியில் என்ன பிரச்சனை?',
    reasons: ['தொடர்பு கிடைக்கவில்லை', 'தவறான முகவரி', 'பணம் இல்லை', 'வேறு நாள்', 'ஆர்டரை ஏற்கவில்லை'],
    yes: 'ஆம்', no: 'இல்லை', again: 'வேறு பிரச்சனையை முயற்சிக்கவும்',
    failed: 'மன்னிக்கவும், இப்போது முடியவில்லை. ஒரு நிமிடம் கழித்து முயற்சிக்கவும்.',
    textOnly: 'என்னால் உரைச் செய்திகளை மட்டுமே படிக்க முடியும். தட்டச்சு செய்து அனுப்புங்கள்.',
    slow: 'நிறைய செய்திகள் வந்துள்ளன. சிறிது நேரம் கழித்து முயற்சிக்கவும்.',
    old: 'அந்தக் கேள்வி இப்போது திறந்திருக்கவில்லை.',
  },
};

/** Ties a Yes button to the exact offer it was shown with, so an old button can't confirm a newer one. */
const offerId = (p: PendingAction) => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 12);
const NOT_SENT = new Set(['ETIMEDOUT', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
/** fetch hides the real reason in `cause`. Only the short code is used: the message can hold the URL. */
function errorCode(err: unknown): string {
  const e = err as { name?: string; cause?: { code?: string; errors?: Array<{ code?: string }> } };
  return e.cause?.code ?? e.cause?.errors?.[0]?.code ?? e.name ?? 'error';
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class TelegramBot {
  readonly status: TelegramStatus = { username: null, ready: false, lastError: null };
  readonly secret: string;
  private readonly queue = new KeyedMutex();
  private readonly starts = new IpLimiter(10, 60 * 60_000);
  private readonly msgs = new IpLimiter(120, 60 * 60_000);
  private readonly allStarts = new IpLimiter(10, 60_000); // all chats together: the TMS allows 30 calls a minute

  constructor(
    private readonly service: RescueService,
    private readonly token: string,
    private readonly log: (msg: string) => void = () => {},
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly start = (reason: ReasonCode, lang: Lang) => startSandboxChat(service, config.tmsApiKey, reason, lang),
  ) {
    this.secret = createHmac('sha256', token).update('telegram-webhook').digest('hex');
    // Reminders and messages typed by the desk also have to reach the customer.
    service.onOutbound = async (conversationId, text) => {
      const chatId = await service.repo.chatOfConversation(conversationId);
      if (chatId) await this.send(chatId, text);
    };
  }

  /** Learns the bot's name and tells Telegram where to deliver messages. Keeps trying, because a bot that gives up stays off until the next deploy. */
  async connect(publicUrl: string, attempts = Infinity, gapMs = 5_000): Promise<void> {
    for (let i = 1; i <= attempts; i++) {
      const me = await this.call<{ username: string }>('getMe', {});
      const ok =
        me &&
        (await this.call('setWebhook', { url: `${publicUrl}/webhooks/telegram`, secret_token: this.secret, allowed_updates: ['message', 'callback_query'], max_connections: 1 }));
      if (ok) {
        await this.call('setMyCommands', { commands: [{ command: 'new', description: 'Start a new practice chat' }, { command: 'stop', description: 'Stop messages about this order' }] });
        this.status.username = me.username;
        this.status.ready = true;
        this.status.lastError = null;
        this.log('telegram: ready');
        return;
      }
      if (i < attempts) await wait(Math.min(gapMs * i, 60_000));
    }
    this.log('telegram: could not connect, the bot stays off');
  }

  /** One update at a time per chat, in order. */
  handle(u: Update): Promise<void> {
    const chat = u.message?.chat ?? u.callback_query?.message?.chat;
    if (!chat || chat.type !== 'private' || typeof u.update_id !== 'number') return Promise.resolve();
    const chatId = String(chat.id);
    return this.queue.run(chatId, async () => {
      const link = (await this.service.repo.getChatLink(chatId)) ?? { chatId, conversationId: null, language: 'en' as Lang, lastUpdateId: 0 };
      if (u.update_id <= link.lastUpdateId) return; // Telegram delivered it twice
      link.lastUpdateId = u.update_id;
      await this.service.repo.saveChatLink(link);
      try {
        if (u.callback_query) await this.onButton(link, u.callback_query);
        else if (u.message) await this.onMessage(link, u.message);
      } catch (err) {
        this.log(`telegram: update failed: ${(err as Error).message}`);
        await this.send(chatId, UI[link.language].failed);
      }
    });
  }

  private async onMessage(link: ChatLink, msg: NonNullable<Update['message']>) {
    const ui = UI[link.language];
    const text = msg.text?.trim();
    if (!text) return void (await this.send(link.chatId, ui.textOnly));
    if (!this.msgs.allow(link.chatId)) return void (await this.send(link.chatId, ui.slow));
    const command = text.match(/^\/(\w+)/)?.[1]?.toLowerCase();
    if (command && command !== 'stop') return this.askLanguage(link.chatId);
    if (!link.conversationId) return this.askLanguage(link.chatId);
    await this.pass(link, command === 'stop' ? 'STOP' : text, msg.message_id);
  }

  private async onButton(link: ChatLink, q: NonNullable<Update['callback_query']>) {
    const [kind, value, offer] = (q.data ?? '').split(':');
    const messageId = q.message!.message_id;
    if (kind === 'menu') {
      await this.call('answerCallbackQuery', { callback_query_id: q.id });
      return this.askLanguage(link.chatId);
    }
    if (kind === 'lang') {
      await this.call('answerCallbackQuery', { callback_query_id: q.id });
      const lang = LANGS.find(([l]) => l === value)?.[0];
      if (!lang) return;
      link.language = lang;
      await this.service.repo.saveChatLink(link);
      await this.send(link.chatId, UI[lang].pick, REASONS.map((r, i) => [{ text: UI[lang].reasons[i], callback_data: `go:${r}` }]));
      return;
    }
    if (kind === 'go') {
      await this.call('answerCallbackQuery', { callback_query_id: q.id });
      const reason = REASONS.find((r) => r === value);
      if (!reason) return;
      if (!this.starts.allow(link.chatId) || !this.allStarts.allow('all')) return void (await this.send(link.chatId, UI[link.language].slow));
      await this.call('sendChatAction', { chat_id: link.chatId, action: 'typing' });
      const { conv, messages, customer } = await this.start(reason, link.language);
      link.conversationId = conv.id;
      await this.service.repo.saveChatLink(link);
      await this.send(link.chatId, `👤 ${[customer.name, customer.brand, ...customer.items, customer.cod_amount ? `₹${customer.cod_amount} COD` : ''].filter(Boolean).join(' · ')}`);
      for (const m of messages) await this.send(link.chatId, m);
      return;
    }
    if (kind === 'r' && link.conversationId) {
      const s = await this.service.repo.getConversation(link.conversationId);
      const open = s?.conv.pending && offerId(s.conv.pending) === offer;
      await this.call('answerCallbackQuery', { callback_query_id: q.id, ...(!open && { text: UI[link.language].old }) });
      await this.call('editMessageReplyMarkup', { chat_id: link.chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
      if (open) await this.pass(link, value === 'yes' ? UI[s.conv.language].yes : UI[s.conv.language].no);
    }
  }

  /** Hands the customer's words to the agent and sends back what it says. Silence (STOP, desk takeover) stays silence. */
  private async pass(link: ChatLink, text: string, messageId?: number) {
    await this.call('sendChatAction', { chat_id: link.chatId, action: 'typing' });
    const res = await this.service.receiveMessage(link.conversationId!, text);
    if (!res) return this.askLanguage(link.chatId);
    // A card number or OTP was cut from what we store: take it out of the Telegram chat too.
    if (messageId && res.secret) await this.call('deleteMessage', { chat_id: link.chatId, message_id: messageId });
    const { conv, messages } = res;
    if (conv.language !== link.language) {
      link.language = conv.language;
      await this.service.repo.saveChatLink(link);
    }
    const ui = UI[conv.language];
    const buttons: Button[][] | undefined =
      conv.state === 'awaiting_confirm' && conv.pending
        ? [[{ text: ui.yes, callback_data: `r:yes:${offerId(conv.pending)}` }, { text: ui.no, callback_data: `r:no:${offerId(conv.pending)}` }]]
        : conv.state === 'resolved'
          ? [[{ text: ui.again, callback_data: 'menu' }]]
          : undefined;
    for (const [i, m] of messages.entries()) await this.send(link.chatId, m, i === messages.length - 1 ? buttons : undefined);
  }

  private askLanguage(chatId: string) {
    return this.send(chatId, WELCOME, [LANGS.slice(0, 2), LANGS.slice(2)].map((row) => row.map(([l, name]) => ({ text: name, callback_data: `lang:${l}` }))));
  }

  private async send(chatId: string, text: string, buttons?: Button[][]): Promise<void> {
    // Plain text on purpose: no parse_mode, so nothing a customer types can turn into markup.
    await this.call('sendMessage', { chat_id: chatId, text, ...(buttons && { reply_markup: { inline_keyboard: buttons } }) });
  }

  /** The address contains the token, so errors are logged by method and status only, never with the URL. */
  private async call<T = unknown>(method: string, body: Record<string, unknown>, retries = 2): Promise<T | null> {
    try {
      const res = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; parameters?: { retry_after?: number } };
      if (out.ok) return out.result ?? null;
      if (res.status === 429 && retries > 0) {
        await wait(Math.min(out.parameters?.retry_after ?? 1, 10) * 1000);
        return this.call(method, body, retries - 1);
      }
      this.fail(`${method} answered ${res.status}`);
    } catch (err) {
      const code = errorCode(err);
      // The connection never opened, so nothing was sent and trying again can't send a message twice.
      if (NOT_SENT.has(code) && retries > 0) {
        await wait(300);
        return this.call(method, body, retries - 1);
      }
      this.fail(`${method} failed (${code})`);
    }
    return null;
  }

  private fail(what: string) {
    this.status.lastError = what;
    this.log(`telegram: ${what}`);
  }
}

/** Telegram posts updates here. Only calls carrying our secret are accepted. */
export function registerTelegram(app: FastifyInstance, bot: TelegramBot) {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  app.post<{ Body: Update }>('/webhooks/telegram', async (req, reply) => {
    const given = String(req.headers['x-telegram-bot-api-secret-token'] ?? '');
    if (!timingSafeEqual(digest(given), digest(bot.secret))) return reply.code(401).send({ error: 'unauthorized' });
    // Answer at once: a slow answer makes Telegram send the same update again.
    void bot.handle(req.body ?? ({} as Update)).catch((err) => req.log.error({ err: (err as Error).name }, 'telegram update failed'));
    return { ok: true };
  });
}
