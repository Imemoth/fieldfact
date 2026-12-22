/**
 * Csak olvasó MiniCRM R3 REST kliens (https://r3.minicrm.hu/Api/R3/...).
 * Hitelesítés: HTTP Basic, SystemId:APIKey. A kliens semmit nem ír a MiniCRM-be.
 */
import type { MiniCrmContact, MiniCrmProject, MiniCrmTodo } from '../../../shared/src/minicrm';

export interface MiniCrmConfig {
  baseUrl: string;
  systemId: string;
  apiKey: string;
  /** Két hívás közti legkisebb szünet (ms). A MiniCRM API 429-cel válaszol, ha túl sűrűn hívjuk. */
  minIntervalMs?: number;
}

export class MiniCrmError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface ProjectListItem {
  Id: string;
  StatusId: string;
  CategoryId?: string;
}

export interface MiniCrmApi {
  /** `updatedSince` (epoch ms): csak az azóta módosult adatlapok. */
  listProjects(statusId: string, updatedSince?: number): Promise<ProjectListItem[]>;
  getProject(id: string): Promise<MiniCrmProject>;
  listOpenTodos(projectId: string): Promise<MiniCrmTodo[]>;
  getTodo(id: string): Promise<MiniCrmTodo>;
  getContact(id: string): Promise<MiniCrmContact>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_PAGES = 200;

export function miniCrmClient(cfg: MiniCrmConfig, fetchImpl: typeof fetch = fetch): MiniCrmApi {
  if (!cfg.baseUrl || !cfg.systemId || !cfg.apiKey) throw new MiniCrmError('Hiányzó MiniCRM beállítás (MINICRM_BASE_URL / MINICRM_SYSTEM_ID / MINICRM_API_KEY).', 0);
  const base = cfg.baseUrl.replace(/\/$/, '');
  const auth = 'Basic ' + Buffer.from(`${cfg.systemId}:${cfg.apiKey}`).toString('base64');

  // Közös ütemező: a párhuzamos feldolgozók együtt sem lépik túl a percenkénti keretet.
  const interval = Math.max(0, cfg.minIntervalMs ?? 0);
  let nextAt = 0;
  async function throttle() {
    if (!interval) return;
    const now = Date.now();
    const at = Math.max(now, nextAt);
    nextAt = at + interval;
    if (at > now) await sleep(at - now);
  }

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const qs = new URLSearchParams(query).toString();
    const url = `${base}/Api/R3/${path}${qs ? `?${qs}` : ''}`;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await throttle();
        const res = await fetchImpl(url, { headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
        if (res.status === 429) {
          // Túl sok kérés: a Retry-After szerint (vagy 15 mp-et) várunk, és mindenki más is kivár.
          const wait = Math.min(60, Number(res.headers.get('retry-after')) || 15) * 1000;
          nextAt = Math.max(nextAt, Date.now() + wait);
          lastErr = new MiniCrmError(`MiniCRM 429: ${path}`, 429);
          continue;
        }
        if (res.status >= 500) throw new MiniCrmError(`MiniCRM ${res.status}: ${path}`, res.status);
        if (!res.ok) {
          // 4xx: nem ismételjük (hibás kulcs, nem létező rekord).
          throw Object.assign(new MiniCrmError(`MiniCRM ${res.status}: ${path}`, res.status), { final: true });
        }
        return (await res.json()) as T;
      } catch (e) {
        lastErr = e;
        if ((e as { final?: boolean }).final) throw e;
        await sleep(500 * 2 ** attempt);
      }
    }
    throw lastErr instanceof Error ? lastErr : new MiniCrmError(`MiniCRM hívás sikertelen: ${path}`, 0);
  }

  const values = <T>(r: unknown): T[] => {
    if (Array.isArray(r)) return r as T[];
    if (r && typeof r === 'object') return Object.values(r as Record<string, T>);
    return [];
  };

  return {
    async listProjects(statusId, updatedSince) {
      // A MiniCRM helyi (budapesti) időt vár: „2026-12-22 12:00:00”.
      const since: Record<string, string> = updatedSince ? { UpdatedSince: new Date(updatedSince).toLocaleString('sv-SE', { timeZone: 'Europe/Budapest' }) } : {};
      const out: ProjectListItem[] = [];
      let seen = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const r = await get<{ Count?: number; Results?: unknown }>('Project', { CategoryId: '71', StatusId: statusId, Page: String(page), ...since });
        const raw = values<Record<string, unknown>>(r.Results);
        seen += raw.length;
        // A törölt adatlapokat (Deleted = 1) az API is listázza: ezek nem valós munkák.
        const items = raw.filter((p) => String(p.Deleted ?? '0') !== '1').map((p) => ({ Id: String(p.Id), StatusId: String(p.StatusId ?? statusId), CategoryId: p.CategoryId === undefined ? undefined : String(p.CategoryId) }));
        out.push(...items);
        if (!raw.length || seen >= Number(r.Count ?? 0)) break;
      }
      // Ugyanaz az adatlap két oldalon is megjelenhet, ha lapozás közben változik a lista.
      return [...new Map(out.map((p) => [p.Id, p])).values()];
    },
    getProject: (id) => get<MiniCrmProject>(`Project/${encodeURIComponent(id)}`),
    async listOpenTodos(projectId) {
      const r = await get<{ Results?: unknown }>(`ToDoList/${encodeURIComponent(projectId)}`, { Status: 'Open' });
      return values<MiniCrmTodo>(r.Results);
    },
    getTodo: (id) => get<MiniCrmTodo>(`ToDo/${encodeURIComponent(id)}`),
    getContact: (id) => get<MiniCrmContact>(`Contact/${encodeURIComponent(id)}`),
  };
}
