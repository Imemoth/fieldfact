// MiniCRM Munkalap esemény (Make.com továbbítás) – docs/NETLIFY.md
import { webhookHandler } from '../../functions/src/netlify/entrypoints';

export default async (req: Request) => webhookHandler(req);

export const config = { path: '/minicrm/webhook' };
