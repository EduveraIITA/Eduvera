import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";

function normalizedAddress(value: string | undefined): string | null {
  if (!value) return null;
  const address = value.trim();
  if (isIP(address) === 4) return address;
  if (isIP(address) === 6) {
    if (address.includes("%")) return null;
    try {
      const normalized = new URL(`http://[${address}]`).hostname.slice(1, -1);
      const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(normalized);
      if (!mapped) return normalized;
      const high = Number.parseInt(mapped[1]!,16), low = Number.parseInt(mapped[2]!,16);
      return [high >> 8, high & 255, low >> 8, low & 255].join(".");
    } catch { return null; }
  }
  return null;
}

/** The dedicated run.app service is reached through Google's ingress. Do not
 * use Fastify's trust-all leftmost XFF value, which may be supplied by a caller.
 * Use the validated appended tail, or the direct socket for local test traffic.
 * If an address is unavailable, share a conservative fallback bucket. This is
 * an ingress-address bound, not a device identity; the global cap still applies. */
export function salesDemoClientAddress(request: Pick<FastifyRequest, "headers" | "raw" | "ip">, hosted: boolean): string {
  if (hosted) {
    const forwarded = request.headers["x-forwarded-for"];
    const lastHeader = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded;
    const appended = normalizedAddress(lastHeader?.split(",").at(-1));
    if (appended) return appended;
  }
  const socket = normalizedAddress(request.raw?.socket?.remoteAddress);
  if (socket) return socket;
  // Direct service unit tests can provide an explicit IP with no HTTP socket.
  const directTest = !hosted && !request.raw ? normalizedAddress(request.ip) : null;
  return directTest ?? "unresolved-sales-ingress";
}
