import { Client as PgClient } from 'pg';

import { loadConfig } from './config.js';

/**
 * Postgres LISTEN/NOTIFY based pub/sub. Tek baglanti acariz, gelen NOTIFY'lari
 * kanal -> Set<callback> mapping ile dispatch ederiz.
 *
 * Kanal format: orkestra_bus_<sessionId>
 * Payload (JSON): { messageId, sessionId, to, kind }
 */

type NotifyCb = (payload: NotifyPayload) => void;

export interface NotifyPayload {
  messageId: string;
  sessionId: string;
  to: string;
  kind: string;
  correlationId?: string;
}

class BusListener {
  private client: PgClient | undefined = undefined;
  private subs = new Map<string, Set<NotifyCb>>();
  private connecting: Promise<void> | undefined = undefined;

  channelFor(sessionId: string): string {
    return `orkestra_bus_${sessionId.replace(/-/g, '_')}`;
  }

  private async ensureConnected(): Promise<void> {
    if (this.client) return;
    if (this.connecting) return this.connecting;
    const cfg = loadConfig();
    const c = new PgClient({ connectionString: cfg.DATABASE_URL });
    this.connecting = c
      .connect()
      .then(() => {
        this.client = c;
        c.on('notification', (msg) => {
          if (!msg.payload || !msg.channel) return;
          try {
            const payload = JSON.parse(msg.payload) as NotifyPayload;
            const set = this.subs.get(msg.channel);
            if (!set) return;
            for (const cb of set) {
              try {
                cb(payload);
              } catch (e) {
                console.warn('[bus] subscriber error', e);
              }
            }
          } catch (e) {
            console.warn('[bus] payload parse error', e);
          }
        });
        c.on('error', (e) => {
          console.error('[bus] pg client error', e);
        });
      })
      .finally(() => {
        this.connecting = undefined;
      });
    return this.connecting;
  }

  async subscribe(sessionId: string, cb: NotifyCb): Promise<() => void> {
    await this.ensureConnected();
    const channel = this.channelFor(sessionId);
    let set = this.subs.get(channel);
    if (!set) {
      set = new Set();
      this.subs.set(channel, set);
      await this.client!.query(`LISTEN ${channel}`);
    }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (set!.size === 0) {
        this.subs.delete(channel);
        this.client?.query(`UNLISTEN ${channel}`).catch(() => {});
      }
    };
  }

  async notify(sessionId: string, payload: NotifyPayload): Promise<void> {
    await this.ensureConnected();
    const channel = this.channelFor(sessionId);
    await this.client!.query('SELECT pg_notify($1, $2)', [channel, JSON.stringify(payload)]);
  }

  async shutdown(): Promise<void> {
    if (this.client) {
      await this.client.end().catch(() => {});
      this.client = undefined;
    }
  }
}

let cached: BusListener | undefined;
export function getBusListener(): BusListener {
  if (!cached) cached = new BusListener();
  return cached;
}
