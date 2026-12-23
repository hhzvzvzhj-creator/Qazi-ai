import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import apiHandler from '../netlify/functions/api.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

function getHeaderString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(', ');
  return value || '';
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const proto = getHeaderString(req.headers['x-forwarded-proto']) || 'https';
    const host = getHeaderString(req.headers['x-forwarded-host']) || getHeaderString(req.headers.host) || 'localhost';
    const reqUrl = new URL(req.url || '/api', `${proto}://${host}`);

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (key.toLowerCase() === 'host' || key.toLowerCase() === 'content-length') continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }

    const hasBody = method !== 'GET' && method !== 'HEAD';
    const rawBody = hasBody ? await readRawBody(req) : undefined;

    const webReq = new Request(reqUrl.toString(), {
      method,
      headers,
      body: hasBody && rawBody && rawBody.length > 0 ? new Uint8Array(rawBody) : undefined,
    });

    const webRes = await apiHandler(webReq);

    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'content-encoding') return;
      res.setHeader(key, value);
    });

    if (!webRes.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(webRes.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Internal server error',
      })
    );
  }
}
