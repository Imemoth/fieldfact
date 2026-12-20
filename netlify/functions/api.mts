// FieldFact hívható műveletek (Firebase callable protokoll) – docs/NETLIFY.md
import { apiHandler } from '../../functions/src/netlify/entrypoints';

export default async (req: Request, context: { params: Record<string, string> }) => apiHandler(req, context.params.name ?? '');

export const config = { path: '/api/:name' };
