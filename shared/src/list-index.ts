/** Listaindex szilánkjai (functions/src/lib/listIndex.ts, web data/firebase/list-index.ts). Egy dokumentum ≤ 1 MiB. */
export type IndexKind = 'workOrders' | 'sites' | 'customers' | 'technicians';
export const INDEX_SHARDS: Record<IndexKind, number> = { workOrders: 8, sites: 4, customers: 2, technicians: 1 };
/** A felület ennyi időnként kéri a változások átvételét, amíg egy lista nyitva van. */
export const INDEX_CLIENT_REFRESH_MS = 60_000;
