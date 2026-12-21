/** Node (req, res) ↔ webes Request/Response átalakítás: a Vercel-függvény és a helyi szerver belépési pontja. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRequest } from './handler';

/** A legnagyobb elfogadott kérés: a műveletek bemenete néhány kB. */
const MAX_BODY_BYTES = 2_000_000;

export default async function nodeHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      res.writeHead(413, { 'content-type': 'application/json', connection: 'close' }).end('{"error":{"status":"invalid-argument","message":"Túl nagy kérés."}}');
      return;
    }
    chunks.push(chunk);
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !k.startsWith(':')) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(new URL(req.url ?? '/', 'http://localhost'), { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
  const response = await handleRequest(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
