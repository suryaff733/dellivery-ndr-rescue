import { readFileSync } from 'node:fs';
import type { PendingAction } from './conversation.js';
import type { Lang } from './lang.js';

export type ActionType = PendingAction['type'];
export type Tone = 'friendly' | 'formal';

export interface BrandConfig {
  tone: Tone;
  /** What the agent may do by itself. Anything else goes to the desk. STOP always works. */
  allowed_actions: ActionType[];
  /** Languages the brand approves for replies. The first is used when the customer writes in another. */
  languages: Lang[];
}

export interface BrandsFile {
  default: BrandConfig;
  brands: Record<string, Partial<BrandConfig>>;
}

const ALLOWED = {
  tone: ['friendly', 'formal'],
  allowed_actions: ['reattempt', 'address', 'prepaid', 'rto'],
  languages: ['en', 'hinglish', 'hi', 'ta'],
};

/** Checks the file when the server starts, so a typo stops the deploy instead of changing what customers get. */
export function parseBrands(file: BrandsFile): (brand: string) => BrandConfig {
  const byName = new Map<string, BrandConfig>();
  for (const [name, own] of [['default', file.default], ...Object.entries(file.brands)] as Array<[string, Partial<BrandConfig>]>) {
    for (const key of Object.keys(own)) if (!(key in ALLOWED)) throw new Error(`brands.json: unknown setting "${key}" for ${name}`);
    const c = { ...file.default, ...own };
    if (!ALLOWED.tone.includes(c.tone)) throw new Error(`brands.json: bad tone for ${name}`);
    for (const key of ['allowed_actions', 'languages'] as const) {
      if (!Array.isArray(c[key]) || c[key].some((v) => !ALLOWED[key].includes(v))) throw new Error(`brands.json: bad ${key} for ${name}`);
    }
    if (!c.languages.length) throw new Error(`brands.json: ${name} needs at least one language`);
    byName.set(name.toLowerCase(), c);
  }
  return (brand) => byName.get(brand.trim().toLowerCase()) ?? byName.get('default')!;
}

export const brandConfig = parseBrands(JSON.parse(readFileSync(new URL('../../config/brands.json', import.meta.url), 'utf8')) as BrandsFile);

export const brandLanguage = (cfg: BrandConfig, lang: Lang): Lang => (cfg.languages.includes(lang) ? lang : cfg.languages[0]);
