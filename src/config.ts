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
  // USD per million tokens, used only for the cost-per-rescue metric. Check current pricing.
  llmInputUsdPerM: num('LLM_INPUT_USD_PER_M', 0.3),
  llmOutputUsdPerM: num('LLM_OUTPUT_USD_PER_M', 2.5),
  usdToInr: num('USD_TO_INR', 85),
  evalHooksEnabled: process.env.EVAL_HOOKS_ENABLED === 'true',
  reminderAfterMin: num('REMINDER_AFTER_MIN', 30),
  handoffAfterMin: num('HANDOFF_AFTER_MIN', 60),
  // The sandbox allows 30 requests/minute per key; stay a little under it.
  tmsRequestsPerMinute: num('TMS_REQUESTS_PER_MINUTE', 28),
};
