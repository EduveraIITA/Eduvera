const PUBLIC_ORIGIN = 'https://app2.thatcampus.com';

/** Separate DT edge: never routes or deploys the ERP or marketing hosts. */
export async function proxyDigitalTwin(request, env, send = fetch) {
  const incoming = new URL(request.url);
  if (incoming.origin !== PUBLIC_ORIGIN) return new Response('Not found', { status: 404 });
  if (incoming.pathname === '/internal/outbox/drain' || incoming.pathname === '/internal/outbox/drain/') return new Response('Not found', { status: 404 });
  // Keep a single public cookie/origin boundary and route only the dedicated
  // authenticated event transport to its independent Cloud Run concurrency.
  // The optional origin is configured after that exact service passes readiness.
  const eventPath = /^\/api\/v1\/events\/stream\/?$/.test(incoming.pathname);
  const streamRole = eventPath && ['GET','OPTIONS'].includes(request.method) && env.DT_STREAM_ORIGIN_URL !== undefined;
  const configuredOrigin = streamRole ? env.DT_STREAM_ORIGIN_URL : env.DT_ORIGIN_URL;
  let origin;
  try { origin = new URL(configuredOrigin); } catch { return unavailable(request.method); }
  const allowedHost = streamRole ? /^thatcampus-dt-stream-[a-z0-9-]+\.(?:(?:asia-south1|a)\.)?run\.app$/
    : /^thatcampus-dt-(?!stream-|worker-|outbox-)[a-z0-9-]+\.(?:(?:asia-south1|a)\.)?run\.app$/;
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.port || origin.search || origin.hash
    || !allowedHost.test(origin.hostname)) return unavailable(request.method);
  const target = new URL(incoming.pathname + incoming.search, origin);
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('x-forwarded-for');
  headers.set('x-forwarded-host', incoming.host);
  headers.set('x-forwarded-proto', 'https');
  const client = request.headers.get('cf-connecting-ip');
  if (client) headers.set('x-forwarded-for', client);
  try {
    const response = await send(new Request(target, {
      method: request.method, headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual', ...(request.body ? { duplex: 'half' } : {}),
    }), { cf: { cacheEverything: false, cacheTtlByStatus: { '100-599': -1 } } });
    const result = new Response(response.body, response);
    // This gateway also serves authenticated APIs and readiness failures.
    // Never allow a Worker/CDN/browser heuristic cache to retain either.
    result.headers.set('Cache-Control', 'private, no-store');
    result.headers.set('CDN-Cache-Control', 'no-store');
    result.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
    return result;
  } catch { return unavailable(request.method); }
}

function unavailable(method) {
  return Response.json({ detail: ['GET', 'HEAD'].includes(method)
    ? 'The campus service is temporarily unavailable. Please try again.'
    : 'The connection was interrupted. The action may have completed; refresh before repeating it.' },
  { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
}

export default { fetch(request, env) { return proxyDigitalTwin(request, env); } };
