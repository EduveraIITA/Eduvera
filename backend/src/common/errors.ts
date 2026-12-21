import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  type ExceptionFilter,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { ZodError } from "zod";
import type { RequestWithContext } from "./request.js";
import { SimulationCapacityException } from "../simulation/simulation-resource-policy.js";
import { isDatabasePoolAcquisitionFailure } from "../database/pool-telemetry.js";

/** PostgreSQL failover can abort a checkout already executing a statement. */
export function isDatabaseConnectionFailure(error: unknown): boolean {
  if (isDatabasePoolAcquisitionFailure(error)) return true;
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  return Boolean(code && (/^08[0-9A-Z]{3}$/.test(code) || ["57P01", "57P02", "57P03", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE"].includes(code)))
    || error.message === "Connection terminated unexpectedly" || error.message === "Connection terminated";
}

/** Reads may be retried explicitly. A write may have committed before a later
 * refresh failed, so never imply that its effects are absent or replay it. */
export function sendDatabaseUnavailable(request: Pick<RequestWithContext, "method" | "requestId">, reply: FastifyReply): FastifyReply {
  const read = ["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
  if (read) reply.header("Retry-After", "2");
  return reply.status(HttpStatus.SERVICE_UNAVAILABLE).send({ error: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    code: "service_unavailable",
    detail: read ? "Campus service is temporarily busy. Please try again shortly."
      : "Campus service is temporarily busy. This action could not be confirmed. Check its status before trying again.",
    request_id: request.requestId,
  } });
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestWithContext>();
    const reply = context.getResponse<FastifyReply>();
    if (isDatabaseConnectionFailure(exception)) {
      request.log.error({ err: exception, requestId: request.requestId }, "Database connection unavailable");
      void sendDatabaseUnavailable(request, reply);
      return;
    }
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = "internal_error";
    let detail = "The request could not be completed.";
    let fields: unknown;
    let capacity: { resource: string; limit: number } | undefined;

    if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      code = "validation_error";
      detail = "Check the submitted fields and try again.";
      fields = exception.flatten().fieldErrors;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = status === HttpStatus.FORBIDDEN ? "permission_denied" : status === HttpStatus.NOT_FOUND ? "not_found" : "request_error";
      const response = exception.getResponse();
      if (typeof response === "string") detail = response;
      else if (response && typeof response === "object") {
        const payload = response as Record<string, unknown>;
        const message = payload.message;
        if (typeof message === "string") detail = message;
        else if (Array.isArray(message)) detail = message.join(" ");
        if (payload.fields) fields = payload.fields;
        if (typeof payload.code === "string") code = payload.code;
        // Only the native, bounded Simulation admission exception may expose
        // these public recovery hints. Never forward arbitrary exception data.
        if (exception instanceof SimulationCapacityException
          && ["worlds", "running_runs", "storage", "pinned_runs"].includes(String(payload.resource))
          && typeof payload.limit === "number" && Number.isSafeInteger(payload.limit) && payload.limit > 0) {
          capacity = { resource: String(payload.resource), limit: payload.limit };
        }
      }
    } else if (exception instanceof Error) {
      request.log.error({ err: exception, requestId: request.requestId }, "Unhandled request error");
    }

    // A browser navigation to an unknown app route deserves a human-readable
    // error. API, asset and machine callers retain their normal response.
    const path = request.url.split('?', 1)[0] ?? '/';
    if (status === HttpStatus.NOT_FOUND && (request.method === 'GET' || request.method === 'HEAD')
      && request.headers.accept?.includes('text/html') && !/^\/(?:api|assets|_expo|skia)(?:\/|$)/.test(path) && !/\.[a-z0-9]+$/i.test(path)) {
      void reply.status(404).type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page unavailable · ThatCampus</title><link rel="icon" href="/favicon.png"><style>html{color-scheme:light dark}body{font:16px system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:Canvas;color:CanvasText}main{max-width:420px}h1{font-size:32px;line-height:1.2;letter-spacing:-.5px}p{line-height:1.6}a{display:inline-block;background:#2458bd;color:#fff;text-decoration:none;padding:14px 22px;border-radius:12px;font-weight:600}a:focus-visible{outline:3px solid #5599ff;outline-offset:4px}</style></head><body><main><strong>ThatCampus</strong><h1>Page unavailable</h1><p>The page may have moved or the address may be incorrect.</p><a href="/">Return to ThatCampus</a></main></body></html>`);
      return;
    }

    void reply.status(status).send({
      error: {
        status,
        code,
        detail,
        ...(fields ? { fields } : {}),
        ...capacity,
        request_id: request.requestId,
      },
    });
  }
}

export function badRequest(detail: string, fields?: Record<string, string | string[]>): HttpException {
  return new HttpException({ message: detail, code: "validation_error", ...(fields ? { fields } : {}) }, 400);
}
