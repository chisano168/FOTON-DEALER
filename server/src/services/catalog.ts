import * as cheerio from 'cheerio';
import type { Powertrain } from '@prisma/client';
import { withSystem } from '../db.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import type { Ctx } from '../auth/context.js';

/**
 * Official FOTON model catalog synchronization.
 *
 * Source: the official CP FOTON Thailand website (CATALOG_SOURCE_URL).
 * - Fetches the public model listing and product pages only (no login, no
 *   CAPTCHA bypass), politely rate limited, with an identifying User-Agent.
 * - Never deletes models: missing ones are proposed as INACTIVE.
 * - Produces a preview diff that an administrator must approve.
 * - Only records values actually present on the page; nothing is invented.
 */

export function normalizeModelName(s: string): string {
  return s
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export interface DiscoveredModel {
  sourceKey: string;
  officialName: string;
  productCategory: string | null;
  vehicleType: string | null;
  engineType: string | null;
  fuelType: string | null;
  powertrain: Powertrain;
  specs: Record<string, string>;
  productUrl: string;
  imageUrl: string | null;
  brochureUrl: string | null;
}

const UA = 'Mozilla/5.0 (compatible; FotonServiceCommand-CatalogSync/1.0; +internal dealer aftersales system)';
const DELAY_MS = config.isTest ? 0 : 1500;
const MAX_PAGES = 80;

type Fetcher = (url: string) => Promise<{ status: number; body: string }>;

export const httpFetcher: Fetcher = async (url) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' }, signal: ctrl.signal, redirect: 'follow' });
    return { status: r.status, body: await r.text() };
  } finally {
    clearTimeout(t);
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * robots.txt check (RFC 9309 subset): rules from the group for our agent token, else the `*` group;
 * longest matching Allow/Disallow prefix wins (`*` wildcard and `$` end anchor supported).
 */
export function robotsAllows(robotsTxt: string, pathname: string, agentToken = 'fotonservicecommand'): boolean {
  type Rule = { allow: boolean; pattern: string };
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase(); const val = m[2]!.trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && cur) {
      lastWasAgent = false;
      if (val) cur.rules.push({ allow: key === 'allow', pattern: val });
    } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agentToken.includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best: Rule | null = null;
  for (const r of rules) {
    const re = new RegExp('^' + r.pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$|\$$/, '$'));
    if (re.test(pathname) && (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow))) best = r;
  }
  return best ? best.allow : true;
}

/** Extract /models/... links from HTML, including Next.js flight payload strings. */
export function extractModelLinks(html: string, base: string): string[] {
  const $ = cheerio.load(html);
  const origin = new URL(base).origin;
  const out = new Set<string>();
  const add = (href: string | undefined) => {
    if (!href) return;
    try {
      const u = new URL(href.replace(/\\u002F/g, '/'), base);
      if (u.origin !== origin) return;
      const p = u.pathname.replace(/\/+$/, '');
      if (/^\/(th\/|en\/)?models\/[^/]+(\/[^/]+)?$/i.test(p)) out.add(origin + p);
    } catch { /* ignore malformed */ }
  };
  $('a[href]').each((_, el) => add($(el).attr('href')));
  const unescaped = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  for (const m of unescaped.matchAll(/["'(](\/(?:th\/|en\/)?models\/[a-zA-Z0-9%._~-]+(?:\/[a-zA-Z0-9%._~-]+)?)["')\\]/g)) add(m[1]);
  return [...out];
}


/* ───────── Next.js flight payload (structured data embedded in the official pages) ───────── */
/** Concatenate the `self.__next_f.push([1,"…"])` string chunks the site embeds in each page. */
export function extractFlight(html: string): string {
  let out = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { out += JSON.parse(m[1]) as string; } catch { /* skip malformed chunk */ }
  }
  return out;
}

/** Parse the JSON value that starts at the first `{` or `[` after `key` (balanced, string-aware). */
export function jsonAfter(raw: string, key: string): unknown {
  const at = raw.indexOf(key);
  if (at < 0) return undefined;
  let i = at + key.length;
  while (i < raw.length && raw[i] !== '{' && raw[i] !== '[') i++;
  const start = i;
  let depth = 0, inStr = false, esc = false;
  for (; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (depth === 0) break; }
  }
  try { return JSON.parse(raw.slice(start, i + 1)); } catch { return undefined; }
}

const PLACEHOLDER = /lorem ipsum|^lorem$|^-+$|^n\/?a$/i;
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[\s\u2028\u2029]+/g, ' ').trim() : '');
const real = (v: unknown) => { const c = clean(v); return c && !PLACEHOLDER.test(c) ? c : ''; };

/** Category titles from the listing page payload, keyed by product slug. */
export function listingCategories(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const flight = extractFlight(html);
  const at = flight.indexOf('"data":[{"category"');
  const data = at >= 0 ? jsonAfter(flight.slice(at), '"data":') : undefined;
  if (!Array.isArray(data)) return map;
  for (const c of data as { category?: { title_th?: string; title_en?: string }; products?: { models?: { slug?: string } }[] }[]) {
    const th = real(c.category?.title_th), en = real(c.category?.title_en);
    const title = th && en && th !== en ? `${th} (${en})` : th || en;
    if (!title) continue;
    for (const p of c.products ?? []) if (p.models?.slug) map.set(p.models.slug.toLowerCase(), title);
  }
  return map;
}

interface ModelData {
  name_th?: string; name_en?: string; slug?: string; is_ev?: boolean; model_code?: string; brochure?: string | null; side_image?: string | null; banner_detail_image?: string | null;
  truck?: { name?: string } | null;
  specification?: { specs?: { topic?: { title?: string; car_type?: string }; sub_topics?: { detail?: string; sub_topic?: { title?: string } }[] }[] } | null;
}

/** Build a model record from the page's structured `modelData`; only values present at the source are kept. */
function fromModelData(md: ModelData, url: string, categoryHint: string | null, mediaBase: string): DiscoveredModel | null {
  const officialName = real(md.name_en) || real(md.name_th);
  if (!officialName) return null;
  const specs: Record<string, string> = {};
  let engineType: string | null = null, fuelType: string | null = null;
  const carTypes = new Set<string>();
  for (const t of md.specification?.specs ?? []) {
    const topic = real(t.topic?.title);
    if (t.topic?.car_type) carTypes.add(String(t.topic.car_type).toLowerCase());
    for (const st of t.sub_topics ?? []) {
      const label = real(st.sub_topic?.title), value = real(st.detail);
      if (!topic || !value) continue;
      const key = label ? `${topic} / ${label}` : topic;
      if (key.length < 160 && value.length < 300) specs[key] = value;
      if (!engineType && /เครื่องยนต์|engine|มอเตอร์|motor/i.test(topic) && /รุ่น|model|แบบ|type/i.test(label)) engineType = value;
      if (!fuelType && /เชื้อเพลิง|fuel/i.test(`${topic} ${label}`)) fuelType = value;
    }
  }
  if (real(md.model_code)) specs['Model code'] = real(md.model_code);
  let powertrain: Powertrain = 'UNKNOWN';
  if (md.is_ev === true || carTypes.has('ev')) powertrain = 'EV';
  else if (md.is_ev === false && carTypes.has('ice') && !carTypes.has('ev')) powertrain = 'ICE';
  const media = (p?: string | null) => { if (!p || !real(p)) return null; try { return /^https?:/i.test(p) ? p : new URL(p.replace(/^\/+/, ''), mediaBase).toString(); } catch { return null; } };
  const path = new URL(url).pathname.replace(/\/+$/, '');
  return {
    sourceKey: path.replace(/^\/(th|en)\//, '/'),
    officialName: officialName.replace(/\s+/g, ' '),
    productCategory: categoryHint,
    vehicleType: real(md.truck?.name) || null,
    engineType, fuelType, powertrain, specs,
    productUrl: url,
    imageUrl: media(md.side_image ?? md.banner_detail_image),
    brochureUrl: media(md.brochure),
  };
}

function text($: cheerio.CheerioAPI, sel: string) {
  return $(sel).first().text().replace(/\s+/g, ' ').trim();
}

const SPEC_KEYS: Record<string, keyof Pick<DiscoveredModel, 'engineType' | 'fuelType' | 'vehicleType'>> = {
  'เครื่องยนต์': 'engineType', 'engine': 'engineType', 'รุ่นเครื่องยนต์': 'engineType', 'มอเตอร์': 'engineType', 'motor': 'engineType',
  'เชื้อเพลิง': 'fuelType', 'fuel': 'fuelType', 'ระบบเชื้อเพลิง': 'fuelType', 'ประเภทเชื้อเพลิง': 'fuelType',
  'ประเภทรถ': 'vehicleType', 'vehicle type': 'vehicleType', 'ลักษณะรถ': 'vehicleType',
};

/** Parse one product page. Returns null when the page does not look like a model page. */
export function parseModelPage(html: string, url: string, categoryHint: string | null): DiscoveredModel | null {
  // Preferred: the structured product record embedded by the official site
  const md = jsonAfter(extractFlight(html), '"modelData":') as ModelData | undefined;
  if (md && typeof md === 'object' && !Array.isArray(md)) {
    const origin = new URL(url).origin;
    return fromModelData(md, url, categoryHint, `${origin}/backend/`);
  }
  const $ = cheerio.load(html);
  if (/404|not be found/i.test($('title').text())) return null;
  // Fallback: visible headings only. The generic site <title> is never used as a model name.
  const title = $('meta[property="og:title"]').attr('content')?.trim() || text($, 'h1');
  if (!title || /404|not be found/i.test(title)) return null;
  const officialName = (text($, 'h1') || title).replace(/\s*[|–-]\s*CP\s*FOTON.*$/i, '').trim();
  if (!officialName) return null;

  const specs: Record<string, string> = {};
  $('table tr').each((_, tr) => {
    const cells = $(tr).find('th,td');
    if (cells.length >= 2) {
      const k = $(cells[0]).text().replace(/\s+/g, ' ').trim();
      const v = $(cells[1]).text().replace(/\s+/g, ' ').trim();
      if (k && v && k.length < 120 && v.length < 300) specs[k] = v;
    }
  });
  $('dl').each((_, dl) => {
    const dts = $(dl).find('dt');
    dts.each((i, dt) => {
      const k = $(dt).text().replace(/\s+/g, ' ').trim();
      const v = $(dt).next('dd').text().replace(/\s+/g, ' ').trim();
      if (k && v && !specs[k]) specs[k] = v;
    });
  });

  const picked: Partial<DiscoveredModel> = {};
  for (const [k, v] of Object.entries(specs)) {
    const key = Object.keys(SPEC_KEYS).find((sk) => k.toLowerCase().includes(sk));
    if (key && !picked[SPEC_KEYS[key]]) picked[SPEC_KEYS[key]] = v;
  }

  const brochure = $('a[href]').toArray().map((a) => $(a).attr('href')!).find((h) => /\.pdf(\?|$)/i.test(h) || /brochure|โบรชัวร์/i.test(h));
  const image = $('meta[property="og:image"]').attr('content') ?? null;
  const evidence = `${officialName} ${categoryHint ?? ''} ${picked.fuelType ?? ''} ${picked.engineType ?? ''}`.toLowerCase();
  let powertrain: Powertrain = 'UNKNOWN';
  if (/\bev\b|electric|ไฟฟ้า|kwh|มอเตอร์ไฟฟ้า/.test(evidence)) powertrain = 'EV';
  else if (/ดีเซล|diesel|เบนซิน|gasoline|ngv|cng/.test(evidence)) powertrain = 'ICE';

  const abs = (h?: string | null) => { try { return h ? new URL(h, url).toString() : null; } catch { return null; } };
  const path = new URL(url).pathname.replace(/\/+$/, '');
  return {
    sourceKey: path.replace(/^\/(th|en)\//, '/'),
    officialName,
    productCategory: categoryHint,
    vehicleType: picked.vehicleType ?? null,
    engineType: picked.engineType ?? null,
    fuelType: picked.fuelType ?? null,
    powertrain,
    specs,
    productUrl: url,
    imageUrl: abs(image),
    brochureUrl: abs(brochure),
  };
}

/** Crawl listing → (category pages) → product pages. */
export async function crawlCatalog(sourceUrl: string, fetcher: Fetcher = httpFetcher) {
  const errors: string[] = [];
  let pagesFetched = 0;
  let robotsTxt = '';
  const get = async (u: string) => {
    if (!robotsAllows(robotsTxt, new URL(u).pathname)) throw new Error(`Skipped (disallowed by robots.txt): ${new URL(u).pathname}`);
    if (pagesFetched >= MAX_PAGES) throw new Error('Page limit reached');
    if (pagesFetched > 0) await sleep(DELAY_MS);
    pagesFetched++;
    const r = await fetcher(u);
    if (r.status >= 400) throw new Error(`HTTP ${r.status} for ${u}`);
    return r.body;
  };
  // Respect the site's robots.txt. A missing file (4xx) means no restrictions; a server error
  // means we cannot know the rules, so the crawl stops and the current catalog is kept.
  const robotsUrl = new URL('/robots.txt', sourceUrl).href;
  const robots = await fetcher(robotsUrl);
  if (robots.status >= 500) throw new Error(`HTTP ${robots.status} for ${robotsUrl} — robots rules unknown, sync stopped`);
  robotsTxt = robots.status < 400 ? robots.body : '';
  if (!robotsAllows(robotsTxt, new URL(sourceUrl).pathname)) throw new Error('The official site\'s robots.txt disallows automated access to the model pages — use manual transcription');
  const listing = await get(sourceUrl);
  const firstLevel = extractModelLinks(listing, sourceUrl);
  const cats = listingCategories(listing);
  const catOf = (link: string) => cats.get(decodeURIComponent(new URL(link).pathname.split('/').filter(Boolean).pop() ?? '').toLowerCase()) ?? null;
  const models = new Map<string, DiscoveredModel>();
  for (const link of firstLevel) {
    try {
      const html = await get(link);
      const segs = new URL(link).pathname.replace(/^\/(th|en)\//, '/').split('/').filter(Boolean);
      const children = extractModelLinks(html, link).filter((l) => l !== link && new URL(l).pathname.split('/').filter(Boolean).length > segs.length);
      if (children.length > 0) {
        // Category page: product links live underneath it
        const category = text(cheerio.load(html), 'h1') || decodeURIComponent(segs[segs.length - 1]);
        for (const c of children) {
          try {
            const m = parseModelPage(await get(c), c, category);
            if (m) models.set(m.sourceKey, m);
          } catch (e) { errors.push(String((e as Error).message)); }
        }
      } else {
        const m = parseModelPage(html, link, catOf(link));
        if (m) models.set(m.sourceKey, m);
      }
    } catch (e) {
      errors.push(String((e as Error).message));
    }
  }
  return { models: [...models.values()], errors, pagesFetched };
}

export interface CatalogDiff {
  added: DiscoveredModel[];
  changed: { id: string; sourceKey: string; before: Record<string, unknown>; after: DiscoveredModel }[];
  missing: { id: string; sourceKey: string; officialName: string }[];
  unchanged: number;
  errors: string[];
}

/** Key-order-independent JSON (PostgreSQL JSONB does not preserve object key order). */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

export async function runCatalogSync(ctx: Ctx | null, trigger: 'MANUAL' | 'SCHEDULED', fetcher: Fetcher = httpFetcher) {
  const sourceUrl = config.catalogSourceUrl;
  const run = await withSystem((tx) => tx.catalogSyncRun.create({ data: { trigger, status: 'RUNNING', sourceUrl, startedById: ctx?.user.id ?? null } }));
  try {
    const { models, errors, pagesFetched } = await crawlCatalog(sourceUrl, fetcher);
    if (models.length === 0) {
      throw new Error(`No models could be read from the official site${errors.length ? `: ${errors.slice(0, 3).join('; ')}` : ''}. The existing catalog remains in use.`);
    }
    const diff = await withSystem(async (tx) => {
      const existing = await tx.officialVehicleModel.findMany({ where: { sourceType: 'OFFICIAL' } });
      const byKey = new Map(existing.map((e) => [e.sourceKey, e]));
      const d: CatalogDiff = { added: [], changed: [], missing: [], unchanged: 0, errors };
      for (const m of models) {
        const e = byKey.get(m.sourceKey);
        if (!e) d.added.push(m);
        else if (e.officialName !== m.officialName || e.productCategory !== m.productCategory || (e.imageUrl ?? null) !== (m.imageUrl ?? null) || e.status !== 'ACTIVE' || canonical(e.specs ?? {}) !== canonical(m.specs ?? {})) {
          d.changed.push({ id: e.id, sourceKey: e.sourceKey, before: { officialName: e.officialName, productCategory: e.productCategory, status: e.status }, after: m });
        } else d.unchanged++;
      }
      const found = new Set(models.map((m) => m.sourceKey));
      for (const e of existing) if (!found.has(e.sourceKey) && e.status === 'ACTIVE') d.missing.push({ id: e.id, sourceKey: e.sourceKey, officialName: e.officialName });
      await tx.catalogSyncRun.update({ where: { id: run.id }, data: { status: 'PREVIEW_READY', finishedAt: new Date(), pagesFetched, diff: d as never, error: errors.length ? errors.slice(0, 20).join('\n') : null } });
      return d;
    });
    return { runId: run.id, status: 'PREVIEW_READY', diff };
  } catch (e) {
    await withSystem((tx) => tx.catalogSyncRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), error: String((e as Error).message).slice(0, 2000) } }));
    return { runId: run.id, status: 'FAILED', error: String((e as Error).message) };
  }
}

/** Apply an approved preview. Historical vehicle/job records keep their own name snapshots. */
export async function applyCatalogSync(ctx: Ctx, runId: string, opts: { deactivateMissing: boolean }) {
  return withSystem(async (tx) => {
    const run = await tx.catalogSyncRun.findUnique({ where: { id: runId } });
    if (!run || run.status !== 'PREVIEW_READY' || !run.diff) throw new Error('Sync preview is not available for applying');
    const d = run.diff as unknown as CatalogDiff;
    const now = new Date();
    for (const m of d.added) {
      await tx.officialVehicleModel.upsert({
        where: { sourceKey: m.sourceKey },
        create: { ...m, specs: m.specs as never, normalizedName: normalizeModelName(m.officialName), sourceType: 'OFFICIAL', sourceWebsite: new URL(run.sourceUrl).origin, lastVerifiedAt: now, status: 'ACTIVE' },
        update: {},
      });
    }
    for (const c of d.changed) {
      const before = await tx.officialVehicleModel.findUnique({ where: { id: c.id } });
      if (!before) continue;
      const nameChanged = before.officialName !== c.after.officialName;
      await tx.officialVehicleModel.update({
        where: { id: c.id },
        data: {
          officialName: c.after.officialName, normalizedName: normalizeModelName(c.after.officialName), productCategory: c.after.productCategory,
          vehicleType: c.after.vehicleType, engineType: c.after.engineType, fuelType: c.after.fuelType, powertrain: c.after.powertrain,
          specs: c.after.specs as never, productUrl: c.after.productUrl, imageUrl: c.after.imageUrl, brochureUrl: c.after.brochureUrl,
          lastVerifiedAt: now, status: 'ACTIVE', catalogVersion: nameChanged ? before.catalogVersion + 1 : before.catalogVersion,
        },
      });
      if (nameChanged) {
        // Keep the previous official name resolvable for reporting/search
        const alias = normalizeModelName(before.officialName);
        await tx.modelAlias.upsert({ where: { alias }, create: { alias, original: before.officialName, modelId: before.id }, update: {} });
      }
    }
    if (opts.deactivateMissing) {
      for (const m of d.missing) await tx.officialVehicleModel.update({ where: { id: m.id }, data: { status: 'INACTIVE' } });
    }
    const unchangedKeys = await tx.officialVehicleModel.findMany({ where: { sourceType: 'OFFICIAL', status: 'ACTIVE' }, select: { id: true } });
    await tx.officialVehicleModel.updateMany({ where: { id: { in: unchangedKeys.map((u) => u.id) } }, data: { lastVerifiedAt: now } });
    await tx.catalogSyncRun.update({ where: { id: runId }, data: { status: 'APPLIED', appliedAt: now, appliedById: ctx.user.id } });
    await audit(tx, ctx, { action: 'CATALOG_SYNC_APPLY', entity: 'CatalogSyncRun', entityId: runId, after: { added: d.added.length, changed: d.changed.length, deactivated: opts.deactivateMissing ? d.missing.length : 0 } });
    return { added: d.added.length, changed: d.changed.length, deactivated: opts.deactivateMissing ? d.missing.length : 0 };
  });
}
