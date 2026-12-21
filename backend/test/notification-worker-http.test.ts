import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FastifyReply } from "fastify";
import { describe, expect, it, vi } from "vitest";
import * as configuration from "../src/config.js";
import { SpaController } from "../src/spa.controller.js";

const publicDir = resolve(import.meta.dirname, "../../mobile/public");

describe("public notification worker", () => {
  it("serves the root-scoped worker with JavaScript content and revalidation", async () => {
    const settings = vi.spyOn(configuration, "config").mockReturnValue({
      spaDistDir: publicDir,
    } as ReturnType<typeof configuration.config>);
    try {
      const reply = { header: vi.fn().mockReturnThis(), type: vi.fn().mockReturnThis(), send: vi.fn() };
      await new SpaController().notificationWorker(reply as unknown as FastifyReply);
      expect(reply.type).toHaveBeenCalledWith("application/javascript; charset=utf-8");
      expect(reply.header).toHaveBeenCalledWith("Cache-Control", "public, max-age=0");
      expect(reply.send).toHaveBeenCalledWith(readFileSync(resolve(publicDir, "notification-worker.js")));
    } finally {
      settings.mockRestore();
    }
  });
});
