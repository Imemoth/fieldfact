/**
 * Hamis MiniCRM R3 API a helyi teszteléshez (a valós végpontok formátumában, anonimizált adatokkal).
 * Integrációs tesztek indítják; kézi demóhoz: `npm run minicrm:fake`.
 */
import { createServer, type Server } from 'node:http';

export interface FakeTodo {
  Id: string;
  Status: 'Open' | 'Closed';
  Deadline: string;
  UserId: string;
  Type: string;
  Duration: string;
  Comment: string;
}
export interface FakeProject {
  Id: string;
  CategoryId: string;
  StatusId: string;
  ContactId: string;
  Name: string;
  Serial_Number: string;
  Tema7: string;
  IngatlanCime: string | null;
  KozpontTipusa2: string;
  Deleted?: string;
  todos: FakeTodo[];
}
export interface FakeState {
  projects: Map<string, FakeProject>;
  contacts: Map<string, { Id: string; Type: 'Business' | 'Person'; Name: string }>;
  requests: string[];
}

export const FAKE_AUTH = { systemId: 'demo', apiKey: 'demo-api-key' };
const PAGE_SIZE = 100;

export function emptyState(): FakeState {
  return { projects: new Map(), contacts: new Map(), requests: [] };
}

export function startFakeMiniCrm(state: FakeState, port = 9988): Promise<Server> {
  const expected = 'Basic ' + Buffer.from(`${FAKE_AUTH.systemId}:${FAKE_AUTH.apiKey}`).toString('base64');
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    state.requests.push(`${req.method} ${url.pathname}${url.search}`);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'Csak olvasás' });
    if (req.headers.authorization !== expected) return send(401, { error: 'Unauthorized' });
    const parts = url.pathname.replace(/^\/Api\/R3\//, '').split('/');
    const [kind, id] = parts;
    if (kind === 'Project' && !id) {
      const statusId = url.searchParams.get('StatusId');
      const page = Number(url.searchParams.get('Page') ?? 0);
      const all = [...state.projects.values()].filter((p) => (!statusId || p.StatusId === statusId) && p.CategoryId === (url.searchParams.get('CategoryId') ?? p.CategoryId));
      const slice = all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
      return send(200, {
        Count: all.length,
        Results: Object.fromEntries(slice.map((p) => [p.Id, { Id: p.Id, Name: p.Name, StatusId: p.StatusId, UserId: '0', Deleted: p.Deleted ?? '0', Url: `/Api/R3/Project/${p.Id}` }])),
      });
    }
    if (kind === 'Project') {
      const p = state.projects.get(id);
      if (!p) return send(404, { error: 'Not found' });
      const { todos: _t, ...fields } = p;
      // A valós API az egyedi lekérésben szöveges státuszt ad vissza.
      return send(200, { ...fields, StatusId: p.StatusId === '3615' ? 'Telepítőhöz rendelve' : 'Egyéb' });
    }
    if (kind === 'ToDoList') {
      const p = state.projects.get(id);
      if (!p) return send(404, { error: 'Not found' });
      const status = url.searchParams.get('Status') ?? 'Open';
      const list = p.todos.filter((t) => status === 'all' || t.Status === status);
      // A lista nem adja vissza az időtartamot (lásd MiniCRM dokumentáció).
      return send(200, { Count: list.length, Results: list.map(({ Duration: _d, ...t }) => ({ ...t, Url: `/Api/R3/ToDo/${t.Id}` })) });
    }
    if (kind === 'ToDo') {
      for (const p of state.projects.values()) {
        const t = p.todos.find((x) => x.Id === id);
        if (t) return send(200, { ...t, ProjectId: p.Id });
      }
      return send(404, { error: 'Not found' });
    }
    if (kind === 'Contact') {
      const c = state.contacts.get(id);
      return c ? send(200, c) : send(404, { error: 'Not found' });
    }
    return send(404, { error: 'Ismeretlen végpont' });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

/** Demó-adatok: két kiadott munkalap, egy csak határnappal, egy adminisztratív teendővel. */
export function demoState(dates: { day: string }): FakeState {
  const st = emptyState();
  st.contacts.set('500001', { Id: '500001', Type: 'Business', Name: 'Minta Oktatási Központ Kft.' });
  st.contacts.set('500002', { Id: '500002', Type: 'Person', Name: 'Teszt Magánszemély' });
  const p = (Id: string, ContactId: string, addr: string, todos: FakeTodo[], StatusId = '3615'): FakeProject => ({
    Id, CategoryId: '71', StatusId, ContactId, Name: `X.Y._${Id}_ Teszt Személynév`, Serial_Number: `ML-2026/${Id}`, Tema7: `17${Id.slice(-4)}`, IngatlanCime: addr, KozpontTipusa2: 'MARK 32', todos,
  });
  const todo = (Id: string, Deadline: string, UserId: string, Type = '827', Duration = '120'): FakeTodo => ({
    Id, Status: 'Open', Deadline, UserId, Type, Duration, Comment: 'Értesítendők: Minta Péter +36301234567 minta.peter@example.test',
  });
  st.projects.set('900001', p('900001', '500001', '7621 Pécs, Minta utca 1-3', [todo('7000001', `${dates.day} 08:00:00`, '149663')]));
  st.projects.set('900002', p('900002', '500002', '1183 Budapest, Teszt utca 2', [todo('7000002', `${dates.day} 23:59:00`, '999999', '826', '180')]));
  st.projects.set('900003', p('900003', '500001', '2120 Dunakeszi, Próba utca 9', [todo('7000003', `${dates.day} 10:00:00`, '149663', '868')]));
  st.projects.set('900004', p('900004', '500001', '1025 Budapest, GPS út 1', [todo('7000004', `${dates.day} 10:00:00`, '149663')], '3616'));
  return st;
}

if (process.argv[1]?.endsWith('fake-minicrm.ts')) {
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  startFakeMiniCrm(demoState({ day })).then(() => console.log('Hamis MiniCRM fut: http://127.0.0.1:9988/Api/R3/ (demo / demo-api-key)'));
}
