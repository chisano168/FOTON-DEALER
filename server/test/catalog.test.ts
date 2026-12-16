import { describe, it, expect, beforeAll } from 'vitest';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { extractModelLinks, listingCategories, normalizeModelName, parseModelPage, runCatalogSync, applyCatalogSync, robotsAllows, crawlCatalog } from '../src/services/catalog.js';
import { createUser, login, dealerSetup, receive, uniq, ensureReference, type Client } from './helpers.js';
import type { Ctx } from '../src/auth/context.js';

const BASE = new URL(config.catalogSourceUrl);
const ORIGIN = BASE.origin;

function productPage(name: string, fuel: string, engine: string) {
  return `<html><head><meta property="og:title" content="${name} | CP FOTON"><meta property="og:image" content="/img/${encodeURIComponent(name)}.jpg"></head>
  <body><h1>${name}</h1><table><tr><th>เครื่องยนต์</th><td>${engine}</td></tr><tr><th>เชื้อเพลิง</th><td>${fuel}</td></tr></table>
  <a href="/files/${encodeURIComponent(name)}-brochure.pdf">โบรชัวร์</a></body></html>`;
}

/** Fake official site: listing → category → product pages. */
function fakeSite(tag: string, products: { slug: string; name: string; fuel: string; engine: string }[], opts: { down?: boolean } = {}) {
  const cat = `/models/cat-${tag}`;
  const pages: Record<string, string> = {
    [BASE.href.replace(/\/+$/, '')]: `<html><body><a href="${cat}">Trucks</a><a href="https://other.example.com/models/x">ext</a></body></html>`,
    [ORIGIN + cat]: `<html><body><h1>Trucks ${tag}</h1>${products.map((p) => `<a href="${cat}/${p.slug}">${p.name}</a>`).join('')}</body></html>`,
  };
  for (const p of products) pages[`${ORIGIN}${cat}/${p.slug}`] = productPage(p.name, p.fuel, p.engine);
  const visited: string[] = [];
  const fetcher = async (url: string) => {
    visited.push(url);
    if (opts.down) return { status: 504, body: '<html><body>504 Gateway Time-out</body></html>' };
    const b = pages[url.replace(/\/+$/, '')];
    return b ? { status: 200, body: b } : { status: 404, body: 'not found' };
  };
  return { fetcher, visited, cat };
}

let admin: Client; let adminCtx: Ctx;
beforeAll(async () => {
  await ensureReference();
  const u = await createUser('SUPER_ADMIN', null);
  admin = await login(u.username);
  adminCtx = { user: { id: u.id, role: 'SUPER_ADMIN' } } as unknown as Ctx;
});

describe('Catalog parser', () => {
  it('extracts only same-origin model links and parses official fields without inventing values', () => {
    const links = extractModelLinks(`<a href="/models/auman">A</a><a href="https://evil.example/models/x">x</a><script>{"href":"\\u002Fmodels\\u002Ftunland"}</script>`, BASE.href);
    expect(links.sort()).toEqual([`${ORIGIN}/models/auman`, `${ORIGIN}/models/tunland`]);
    const m = parseModelPage(productPage('AUMAN EST 6x4', 'ดีเซล', 'Cummins X12'), `${ORIGIN}/models/trucks/auman-est`, 'Trucks')!;
    expect(m.officialName).toBe('AUMAN EST 6x4');
    expect(m.engineType).toBe('Cummins X12');
    expect(m.powertrain).toBe('ICE');
    expect(m.vehicleType).toBeNull(); // not on the page → not invented
    expect(m.brochureUrl).toContain('.pdf');
    expect(parseModelPage('<html><title>404 page could not be found</title></html>', `${ORIGIN}/models/x`, null)).toBeNull();
  });

  it('reads the structured product record embedded in official pages and ignores placeholders', () => {
    const flight = (obj: unknown) => `<script>self.__next_f.push([1,${JSON.stringify(`5:${JSON.stringify(obj)}`)}])</script>`;
    const listing = `<html><head><title>CP FOTON generic title</title></head><body>${flight({ data: [
      { category: { title_th: 'รถบรรทุกผสมคอนกรีต', title_en: 'Mixer' }, products: [{ models: { slug: 'mix-1' } }] },
    ] }).replace('5:{"data"', '5:{"data"')}</body></html>`;
    expect(listingCategories(listing).get('mix-1')).toBe('รถบรรทุกผสมคอนกรีต (Mixer)');
    const page = `<html><head><title>CP FOTON generic title</title></head><body>${flight({ modelData: {
      name_th: 'Mix 1', name_en: 'Mix 1', slug: 'mix-1', is_ev: false, model_code: 'BJ-TEST', brochure: '/media/b.pdf', side_image: '/media/s.png',
      truck: { name: 'รถบรรทุกผสมคอนกรีต (Mixer)' }, banner_text_th: 'lorem',
      specification: { specs: [
        { topic: { title: 'เครื่องยนต์', car_type: 'ice' }, sub_topics: [{ detail: '<p><span>Engine X1&nbsp;</span></p>', sub_topic: { title: 'รุ่น' } }, { detail: '-', sub_topic: { title: 'ระบบ' } }] },
        { topic: { title: 'คุณสมบัติ', car_type: 'ice' }, sub_topics: [{ detail: 'Lorem ipsum dolor sit amet', sub_topic: { title: 'x' } }] },
      ] },
    } })}</body></html>`;
    const m = parseModelPage(page, `${ORIGIN}/models/mix-1`, 'รถบรรทุกผสมคอนกรีต (Mixer)')!;
    expect(m.officialName).toBe('Mix 1');
    expect(m.vehicleType).toBe('รถบรรทุกผสมคอนกรีต (Mixer)');
    expect(m.engineType).toBe('Engine X1');
    expect(m.fuelType).toBeNull();
    expect(m.powertrain).toBe('ICE');
    expect(m.specs).toEqual({ 'เครื่องยนต์ / รุ่น': 'Engine X1', 'Model code': 'BJ-TEST' });
    expect(m.brochureUrl).toBe(`${ORIGIN}/backend/media/b.pdf`);
    // A page with only the generic site title is not turned into a model
    expect(parseModelPage('<html><head><title>CP FOTON generic title</title></head><body></body></html>', `${ORIGIN}/models/x`, null)).toBeNull();
  });

  it('normalizes model names for alias matching', () => {
    expect(normalizeModelName(' Auman-EST  6x4 ')).toBe(normalizeModelName('AUMAN EST 6X4'));
  });
});

describe('Catalog synchronization', () => {
  it('previews, applies on approval, records renames as aliases and deactivates (never deletes) missing models', async () => {
    const tag = uniq('s').toLowerCase();
    const site1 = fakeSite(tag, [
      { slug: 'alpha', name: `ALPHA ${tag}`, fuel: 'ดีเซล', engine: 'D1' },
      { slug: 'beta', name: `BETA ${tag} EV`, fuel: 'ไฟฟ้า', engine: 'Motor 150 kW' },
    ]);
    const r1 = await runCatalogSync(adminCtx, 'MANUAL', site1.fetcher);
    expect(r1.status).toBe('PREVIEW_READY');
    expect(site1.visited.every((u) => u.startsWith(ORIGIN))).toBe(true);
    const keys = [`${site1.cat}/alpha`, `${site1.cat}/beta`];
    expect(r1.diff!.added.map((a) => a.sourceKey).sort()).toEqual(keys);
    // Nothing changes before approval
    expect(await prisma.officialVehicleModel.count({ where: { sourceKey: { in: keys } } })).toBe(0);
    const applied = await admin.post(`/catalog/sync-runs/${r1.runId}/apply`, {});
    expect(applied.status).toBe(200);
    const beta = await prisma.officialVehicleModel.findUniqueOrThrow({ where: { sourceKey: keys[1] } });
    expect(beta.powertrain).toBe('EV');
    expect(beta.status).toBe('ACTIVE');

    // Second sync: alpha renamed, beta removed from site
    const site2 = fakeSite(tag, [{ slug: 'alpha', name: `ALPHA PRO ${tag}`, fuel: 'ดีเซล', engine: 'D1' }]);
    const r2 = await runCatalogSync(adminCtx, 'MANUAL', site2.fetcher);
    expect(r2.diff!.changed.map((c) => c.sourceKey)).toEqual([keys[0]]);
    expect(r2.diff!.missing.map((m) => m.sourceKey)).toContain(keys[1]);
    await applyCatalogSync(adminCtx, r2.runId, { deactivateMissing: true });
    const alpha = await prisma.officialVehicleModel.findUniqueOrThrow({ where: { sourceKey: keys[0] }, include: { aliases: true } });
    expect(alpha.officialName).toBe(`ALPHA PRO ${tag}`);
    expect(alpha.catalogVersion).toBe(2);
    expect(alpha.aliases.map((a) => a.alias)).toContain(normalizeModelName(`ALPHA ${tag}`));
    const betaAfter = await prisma.officialVehicleModel.findUniqueOrThrow({ where: { sourceKey: keys[1] } });
    expect(betaAfter.status).toBe('INACTIVE');
    // Old name still searchable through alias
    const S = await dealerSetup();
    const found = (await S.c.get(`/master/models?q=${encodeURIComponent(`alpha ${tag}`)}`)).body.items;
    expect(found.map((f: { id: string }) => f.id)).toContain(alpha.id);
    // Inactive model not offered for new vehicles
    const inactive = (await S.c.get(`/master/models?q=${encodeURIComponent(`BETA ${tag}`)}`)).body.items;
    expect(inactive).toHaveLength(0);
    // Applying twice is refused
    expect((await admin.post(`/catalog/sync-runs/${r2.runId}/apply`, {})).status).toBe(400);
    // Re-syncing an unchanged site reports no changes (JSONB key order must not matter)
    const r3 = await runCatalogSync(adminCtx, 'MANUAL', fakeSite(tag, [{ slug: 'alpha', name: `ALPHA PRO ${tag}`, fuel: 'ดีเซล', engine: 'D1' }]).fetcher);
    expect(r3.diff!.changed.filter((c) => keys.includes(c.sourceKey))).toHaveLength(0);
    expect(r3.diff!.missing.map((m) => m.sourceKey)).not.toContain(keys[0]);
  });

  it('keeps the existing catalog when the official website is unavailable', async () => {
    const before = await prisma.officialVehicleModel.count();
    const site = fakeSite('down', [], { down: true });
    const r = await runCatalogSync(adminCtx, 'SCHEDULED', site.fetcher);
    expect(r.status).toBe('FAILED');
    expect(r.error).toMatch(/504/);
    expect(await prisma.officialVehicleModel.count()).toBe(before);
    const run = await prisma.catalogSyncRun.findUniqueOrThrow({ where: { id: r.runId } });
    expect(run.status).toBe('FAILED');
  });

  it('accepts manual transcription only from the official origin', async () => {
    const bad = await admin.post('/catalog/models', { officialName: 'X Model', productUrl: 'https://example.com/models/x' });
    expect(bad.status).toBe(400);
    const tag = uniq('m').toLowerCase();
    const ok = await admin.post('/catalog/models', { officialName: `MANUAL ${tag}`, productUrl: `${ORIGIN}/models/manual-${tag}`, powertrain: 'ICE' });
    expect(ok.status).toBe(201);
    expect(ok.body.sourceType).toBe('OFFICIAL');
    expect((await admin.post('/catalog/models', { officialName: `DUP ${tag}`, productUrl: `${ORIGIN}/models/manual-${tag}` })).status).toBe(409);
  });
});

describe('Custom models and standardized reporting', () => {
  it('stores unlisted models as pending review, reports them separately, and aggregates after mapping', async () => {
    const S = await dealerSetup(); // its vehicle uses a custom model "Test Model"
    const tag = uniq('c').toLowerCase();
    const official = (await admin.post('/catalog/models', { officialName: `TUNLAND ${tag}`, productUrl: `${ORIGIN}/models/tunland-${tag}`, powertrain: 'ICE' })).body;
    const v1 = await S.c.post('/master/vehicles', { vin: `LVC${uniq()}`.slice(0, 17), modelId: official.id });
    expect(v1.body.modelSourceType).toBe('OFFICIAL');
    expect(v1.body.modelVerificationStatus).toBe('VERIFIED');
    const v2 = await S.c.post('/master/vehicles', { vin: `LVD${uniq()}`.slice(0, 17), customModel: { name: `tunland-${tag} special` } });
    expect(v2.body.modelVerificationStatus).toBe('UNVERIFIED');
    await receive(S.c, v1.body.id);
    await receive(S.c, v2.body.id);

    const rsm = await createUser('REGIONAL_SERVICE_MANAGER', null, { assigned: [S.dealer.id] });
    const rc = await login(rsm.username);
    let rows = (await rc.get(`/analytics/models?dealerId=${S.dealer.id}`)).body.items as { key: string; name: string; totalJobs: number }[];
    expect(rows.find((r) => r.key === official.id)!.totalJobs).toBe(1);
    expect(rows.find((r) => r.key === 'CUSTOM')!.name).toBe('CUSTOM / UNVERIFIED MODEL');
    // Text similarity alone never merges records
    expect(rows.find((r) => r.key === 'CUSTOM')!.totalJobs).toBe(1);

    const reqs = (await rc.get('/catalog/custom-requests?status=PENDING_MODEL_REVIEW')).body.items.filter((r: { submittedName: string }) => r.submittedName === `tunland-${tag} special`);
    expect(reqs).toHaveLength(1);
    // Dealer users cannot review
    expect((await S.c.post(`/catalog/custom-requests/${reqs[0].id}/review`, { action: 'MAP', modelId: official.id, note: 'same model' })).status).toBe(403);
    const mapped = await rc.post(`/catalog/custom-requests/${reqs[0].id}/review`, { action: 'MAP', modelId: official.id, note: 'Same as official Tunland' });
    expect(mapped.body.status).toBe('MAPPED');
    expect(mapped.body.vehiclesLinked).toBe(1);
    rows = (await rc.get(`/analytics/models?dealerId=${S.dealer.id}`)).body.items;
    expect(rows.find((r) => r.key === official.id)!.totalJobs).toBe(2);
    expect(rows.find((r) => r.key === 'CUSTOM')).toBeUndefined();
    // Original submitted name kept for audit on the vehicle
    const veh = (await S.c.get(`/master/vehicles/${v2.body.id}`)).body;
    expect(veh.modelNameSnapshot).toBe(`tunland-${tag} special`);
    expect(veh.modelId).toBe(official.id);
    // The alias makes the submitted spelling resolve next time
    const search = (await S.c.get(`/master/models?q=${encodeURIComponent(`tunland-${tag} special`)}`)).body.items;
    expect(search.map((s: { id: string }) => s.id)).toContain(official.id);
    // Re-review is refused
    expect((await rc.post(`/catalog/custom-requests/${reqs[0].id}/review`, { action: 'REJECT', note: 'again' })).status).toBe(409);
  });

  it('keeps model analytics dealer-isolated', async () => {
    const A = await dealerSetup();
    const B = await dealerSetup();
    await receive(B.c, B.vehicle.id);
    const rows = (await A.c.get('/analytics/models')).body.items as { jobIds?: string[]; totalJobs: number }[];
    const total = rows.reduce((s, r) => s + r.totalJobs, 0);
    expect(total).toBe(0);
    expect((await A.c.get(`/analytics/models?dealerId=${B.dealer.id}`)).status).toBe(403);
  });
});

describe('robots.txt compliance', () => {
  it('applies the most specific Allow/Disallow rule for our agent or *', () => {
    const txt = 'User-agent: *\nDisallow: /models/private\nAllow: /models/private/ok$\n\nUser-agent: OtherBot\nDisallow: /';
    expect(robotsAllows(txt, '/models')).toBe(true);
    expect(robotsAllows(txt, '/models/private/x')).toBe(false);
    expect(robotsAllows(txt, '/models/private/ok')).toBe(true);
    expect(robotsAllows('', '/models')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /', '/models')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /\n\nUser-agent: FotonServiceCommand\nAllow: /', '/models')).toBe(true);
  });

  it('does not crawl when robots.txt disallows the model pages', async () => {
    const pages: Record<string, string> = { [ORIGIN + '/robots.txt']: 'User-agent: *\nDisallow: /models' };
    const visited: string[] = [];
    const fetcher = async (url: string) => { visited.push(url); return pages[url] ? { status: 200, body: pages[url]! } : { status: 404, body: '' }; };
    await expect(crawlCatalog(`${ORIGIN}/models`, fetcher)).rejects.toThrow(/robots\.txt/);
    expect(visited).toEqual([ORIGIN + '/robots.txt']);
  });
});
