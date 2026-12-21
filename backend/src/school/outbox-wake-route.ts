import type { FastifyInstance } from "fastify";
import { OAuth2Client } from "google-auth-library";
import type { SchoolEventService } from "./school-event.service.js";

interface InvocationIdentity {
  audience: string;
  invokerEmail: string;
}

type TokenVerifier = Pick<OAuth2Client, "verifyIdToken">;

/** Pub/Sub and Scheduler both use a signed Google OIDC token. The request
 * body is only a wake hint; it cannot select a tenant or supply an event. */
export function registerOutboxWakeRoute(
  server: FastifyInstance,
  events: Pick<SchoolEventService, "drainLiveOutbox">,
  identity: InvocationIdentity,
  verifier: TokenVerifier = new OAuth2Client(),
): void {
  server.post("/internal/outbox/drain", {
    bodyLimit: 4096,
    onRequest: async (request, reply) => {
      const match = /^Bearer ([^\s]+)$/u.exec(request.headers.authorization ?? "");
      if (!match) return reply.code(401).send({ message: "Worker identity required." });
      try {
        const ticket = await verifier.verifyIdToken({ idToken: match[1]!, audience: identity.audience });
        const payload = ticket.getPayload();
        if (payload?.email !== identity.invokerEmail || payload.email_verified !== true) {
          return reply.code(403).send({ message: "Worker identity refused." });
        }
      } catch {
        return reply.code(401).send({ message: "Worker identity could not be verified." });
      }
    },
  }, async (_request, reply) => {
    try {
      const result = await events.drainLiveOutbox();
      // A bounded drain may leave eligible durable rows. A non-successful
      // response retains the managed delivery for retry instead of losing wake.
      if (result.moreReady) return reply.code(503).send({ message: "Outbox still has eligible work." });
      return reply.code(204).send();
    } catch {
      return reply.code(503).send({ message: "Outbox execution unavailable." });
    }
  });
}
