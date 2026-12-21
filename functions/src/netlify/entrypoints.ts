/**
 * Netlify függvények közös belépési pontjai (a `netlify/functions/*.mts` fájlok csak ezeket hívják).
 * Környezeti változók: docs/NETLIFY.md.
 */
import { auth } from '../lib/firebase';
import { handleMinicrmWebhook, minicrmConfig, runMinicrmSyncOnce, tokenOk, triggerBackgroundSync } from '../minicrmSync';
import { geocodePendingSites } from '../travel';
import { handleCallable, parseOrigins } from './callableAdapter';
import { NETLIFY_CALLABLES } from './registry';

/** POST /api/<művelet> – a böngésző hívható műveletei. */
export function apiHandler(req: Request, name: string): Promise<Response> {
  return handleCallable(req, name, NETLIFY_CALLABLES, {
    allowedOrigins: parseOrigins(process.env.ALLOWED_ORIGINS),
    verifyIdToken: (t) => auth.verifyIdToken(t),
  });
}

/** POST /minicrm/webhook – a Make.com „MiniCRM munkalap” forgatókönyv továbbítása. */
export async function webhookHandler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const text = req.method === 'POST' ? await req.text() : '';
  const r = await handleMinicrmWebhook({ method: req.method, token: req.headers.get('x-fieldfact-token') ?? url.searchParams.get('token') ?? '', body: text });
  return Response.json(r.body, { status: r.status });
}

/** Háttérfüggvény: teljes szinkron (legfeljebb 15 perc). Csak belső tokennel indítható. */
export async function backgroundSyncHandler(req: Request): Promise<void> {
  if (req.method !== 'POST' || !tokenOk(req.headers.get('x-fieldfact-token') ?? '', minicrmConfig().internalToken)) {
    console.warn('minicrm-sync-background: elutasított hívás');
    return;
  }
  let body: { trigger?: string; actorName?: string; task?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    /* üres törzs: ütemezett */
  }
  const started = Date.now();
  if (body.task === 'geocode') {
    const g = await geocodePendingSites({ budgetMs: 13 * 60_000, max: 900 });
    console.log('helyszín-geokódolás kész', JSON.stringify(g));
    return;
  }
  const trigger = body.trigger === 'manual' ? 'manual' : 'schedule';
  const r = await runMinicrmSyncOnce({
    trigger,
    actorName: String(body.actorName ?? 'Ütemezett szinkron').slice(0, 120),
    concurrency: Number(process.env.MINICRM_CONCURRENCY ?? 4) || 4,
    budgetMs: 13 * 60_000,
  });
  console.log('minicrm-sync-background kész', JSON.stringify({ ...r, warnings: r.warnings.length }));
  // A maradék időben az új / megváltozott című helyszínek koordinátái (menetidős segéd).
  const left = 14 * 60_000 - (Date.now() - started);
  if (left > 30_000) {
    const g = await geocodePendingSites({ budgetMs: left - 20_000, max: 400 });
    console.log('helyszín-geokódolás', JSON.stringify(g));
  }
}

/** Ütemezett függvény (30 mp): csak elindítja a háttérfüggvényt. */
export async function scheduledSyncHandler(): Promise<void> {
  if (!minicrmConfig().scheduleEnabled) {
    console.log('MiniCRM ütemezett szinkron kikapcsolva (MINICRM_SYNC_ENABLED).');
    return;
  }
  await triggerBackgroundSync('schedule', 'Ütemezett szinkron');
}
