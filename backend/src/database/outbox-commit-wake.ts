import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";
import { GoogleAuth } from "google-auth-library";

export const OUTBOX_WAKE_NOTICE_CODE = "TC001";
export const OUTBOX_WAKE_NOTICE_MESSAGE = "thatcampus accepted outbox wake";

interface WakeSavepoint { name: string; pending: boolean; failed: boolean }
export interface OutboxWakeMarker {
  pending: boolean;
  committed: boolean;
  transaction: boolean;
  failed: boolean;
  savepoints: WakeSavepoint[];
}

/** The database trigger emits a content-free, transaction-local mark. The
 * routed driver promotes it only after a successful commit and publishes only
 * after putting the connection back in the pool. No read-side SQL is added. */
export class OutboxCommitWake {
  private readonly acquisition = new AsyncLocalStorage<OutboxWakeMarker>();
  private readonly active = new WeakMap<PoolClient, OutboxWakeMarker>();
  private readonly observed = new WeakSet<PoolClient>();

  constructor(private readonly publish: () => Promise<void>) {}

  marker(): OutboxWakeMarker {
    return { pending: false, committed: false, transaction: false, failed: false, savepoints: [] };
  }

  acquire<T>(marker: OutboxWakeMarker, acquire: () => Promise<T>): Promise<T> {
    return this.acquisition.run(marker, acquire);
  }

  attach(client: PoolClient): void {
    const marker = this.acquisition.getStore();
    if (marker) this.active.set(client, marker);
    if (this.observed.has(client)) return;
    this.observed.add(client);
    client.on("notice", notice => {
      if (notice.code !== OUTBOX_WAKE_NOTICE_CODE || notice.message !== OUTBOX_WAKE_NOTICE_MESSAGE) return;
      const active = this.active.get(client);
      if (active) active.pending = true;
    });
  }

  detach(client: PoolClient): void { this.active.delete(client); }

  begin(marker: OutboxWakeMarker): void {
    marker.transaction = true;
    marker.failed = false;
    marker.pending = false;
    marker.savepoints = [];
  }

  querySucceeded(marker: OutboxWakeMarker): void {
    if (!marker.transaction && marker.pending) {
      marker.committed = true;
      marker.pending = false;
    }
  }

  queryFailed(marker: OutboxWakeMarker, pendingBefore: boolean): void {
    marker.pending = pendingBefore;
    marker.failed = marker.transaction;
  }

  commit(marker: OutboxWakeMarker): void {
    marker.committed ||= marker.pending && !marker.failed;
    this.rollback(marker);
  }

  rollback(marker: OutboxWakeMarker): void {
    marker.transaction = false;
    marker.pending = false;
    marker.failed = false;
    marker.savepoints = [];
  }

  savepoint(marker: OutboxWakeMarker, name: string): void {
    marker.savepoints.push({ name, pending: marker.pending, failed: marker.failed });
  }

  rollbackTo(marker: OutboxWakeMarker, name: string): void {
    const index = marker.savepoints.findLastIndex(savepoint => savepoint.name === name);
    const saved = marker.savepoints[index];
    if (!saved) return;
    marker.pending = saved.pending;
    marker.failed = saved.failed;
    marker.savepoints.length = index + 1;
  }

  releaseSavepoint(marker: OutboxWakeMarker, name: string): void {
    const index = marker.savepoints.findLastIndex(savepoint => savepoint.name === name);
    if (index >= 0) marker.savepoints.length = index;
  }

  async afterRelease(marker: OutboxWakeMarker): Promise<void> {
    if (marker.committed) await this.publish();
  }
}

/** The managed message contains only a fixed wake hint; PostgreSQL remains
 * authoritative. Concurrent commits before publication share one hint. Later
 * commits get a new hint even while a previous network request is in flight. */
export class ManagedOutboxWakePublisher {
  private queued: Promise<void> | undefined;
  private readonly auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/pubsub"] });

  constructor(private readonly topic: string, private readonly onFailure: () => void) {}

  wake(): Promise<void> {
    if (!this.queued) {
      this.queued = new Promise<void>(resolve => {
        setTimeout(() => {
          this.queued = undefined;
          void this.send().finally(resolve);
        }, 10);
      });
    }
    return this.queued;
  }

  private async send(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const request = async () => {
        const client = await this.auth.getClient();
        await client.request({
          url: `https://pubsub.googleapis.com/v1/${this.topic}:publish`,
          method: "POST", timeout: 2000,
          data: { messages: [{ data: "d2FrZQ==" }] },
        });
      };
      await Promise.race([request(), new Promise<never>((_resolve,reject) => {
        timer = setTimeout(() => reject(new Error("Outbox wake deadline exceeded")), 3000);
      })]);
    } catch {
      this.onFailure();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
