import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import { EconomyRealm } from '@lemon/economy-sdk';
import { connect, NatsConnection, StringCodec } from 'nats';
import { Observable, Subject } from 'rxjs';
import { RealmContext } from '../database/realm-context';

export interface EconomyStreamEvent {
  eventId: string;
  realm: EconomyRealm;
  domain: 'economy' | 'space';
  event: string;
  projectSlug: string;
  towerElement?: string | null;
  payload: Record<string, unknown>;
  timestamp: string;
}

/**
 * Emits reactive SSE events locally (per realm) and bridges live events to NATS StackBus (`lemon.lemon-space.*`).
 * Events triggered inside the `sandbox` realm never leak out to NATS or external shards.
 */
@Injectable()
export class EconomyBusService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EconomyBusService.name);
  private readonly subject = new Subject<EconomyStreamEvent>();
  private readonly codec = StringCodec();
  private nc: NatsConnection | null = null;
  private suppressedSandboxPublishes = 0;

  get events$(): Observable<EconomyStreamEvent> {
    return this.subject.asObservable();
  }

  get suppressedNatsCount(): number {
    return this.suppressedSandboxPublishes;
  }

  async onModuleInit(): Promise<void> {
    const natsUrl = process.env.NATS_URL;
    if (!natsUrl) return;
    try {
      this.nc = await connect({ servers: natsUrl, timeout: 2500 });
      this.logger.log(`Connected Economy NATS relay to ${natsUrl}`);
    } catch (err) {
      this.logger.warn(
        `NATS relay unavailable (${err instanceof Error ? err.message : String(err)}); running local SSE only.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.nc) {
      await this.nc.close().catch(() => {});
      this.nc = null;
    }
  }

  emit(
    domain: 'economy' | 'space',
    event: string,
    payload: Record<string, unknown>,
    towerElement?: string | null,
    projectSlug = 'lemon-space',
  ): EconomyStreamEvent {
    const realm = RealmContext.current();
    const packet: EconomyStreamEvent = {
      eventId: crypto.randomUUID(),
      realm,
      domain,
      event,
      projectSlug,
      towerElement: towerElement ?? null,
      payload,
      timestamp: new Date().toISOString(),
    };

    this.subject.next(packet);

    if (realm !== 'live') {
      this.suppressedSandboxPublishes += 1;
      return packet;
    }

    if (this.nc && !this.nc.isClosed()) {
      const topic = `lemon.${projectSlug}.${domain}.${event}`;
      const envelope = {
        eventId: packet.eventId,
        topic,
        projectSlug,
        domain,
        event,
        sourceApp: 'lemon-economy',
        timestamp: packet.timestamp,
        tags: [projectSlug, domain, ...(towerElement ? [towerElement.toLowerCase()] : [])],
        payload,
      };
      try {
        this.nc.publish(topic, this.codec.encode(JSON.stringify(envelope)));
      } catch (err) {
        this.logger.debug(`NATS publish skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return packet;
  }
}
