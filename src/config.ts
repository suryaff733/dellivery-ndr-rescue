import 'dotenv/config';

function num(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? Number(v) : fallback;
}

export const config = {
  port: num('PORT', 3000),
  databaseUrl: process.env.DATABASE_URL ?? '',
  tmsBaseUrl: process.env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net',
  tmsApiKey: process.env.TMS_API_KEY ?? '',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
  // Used when the main model is rate limited (free tier: 15 calls/minute per model) or down.
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-3.1-flash-lite',
  // USD per million tokens, used only for the cost-per-rescue metric. Check current pricing.
  llmInputUsdPerM: num('LLM_INPUT_USD_PER_M', 0.3),
  llmOutputUsdPerM: num('LLM_OUTPUT_USD_PER_M', 2.5),
  usdToInr: num('USD_TO_INR', 85),
  evalHooksEnabled: process.env.EVAL_HOOKS_ENABLED === 'true',
  reminderAfterMin: num('REMINDER_AFTER_MIN', 30),
  handoffAfterMin: num('HANDOFF_AFTER_MIN', 60),
  // The sandbox allows 30 requests/minute per key; stay a little under it.
  // Production intake: walk the open NDR feed and contact everyone new.
  pollerEnabled: process.env.POLLER_ENABLED === 'true',
  pollEveryMs: num('POLL_EVERY_SEC', 60) * 1000,
  // Pause between feed pages, so a sweep uses about half the TMS rate limit and live chats get the rest.
  pollPageGapMs: num('POLL_PAGE_GAP_MS', 4000),
  // The hackathon console login is public, so phones, e-mails and addresses are hidden unless this is set.
  opsShowPrivate: process.env.OPS_SHOW_PRIVATE === 'true',
  // From @BotFather. Empty = no Telegram bot.
  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  opsUser: process.env.OPS_USER ?? '',
  opsPassword: process.env.OPS_PASSWORD ?? '',
  opsSecret: process.env.OPS_SECRET ?? '',
  tmsRequestsPerMinute: num('TMS_REQUESTS_PER_MINUTE', 28),
};
