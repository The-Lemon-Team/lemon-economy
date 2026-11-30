import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EconomyRealm } from '@lemon/economy-sdk';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { ECONOMY_EXTENSION_STATEMENTS, ECONOMY_TABLE_STATEMENTS } from './economy.schema';
import { RealmContext } from './realm-context';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool | null = null;
  private available = false;

  get isAvailable(): boolean {
    return this.available && this.pool !== null;
  }

  async onModuleInit(): Promise<void> {
    const connectionString =
      process.env.DATABASE_URL || 'postgresql://lemon:lemon_dev_password@localhost:5443/lemon_economy_db';
    try {
      this.pool = new Pool({ connectionString, max: 12, idleTimeoutMillis: 30_000 });
      await this.pool.query('SELECT 1');

      for (const stmt of ECONOMY_EXTENSION_STATEMENTS) {
        await this.pool.query(stmt);
      }

      await this.withTransaction(async (client) => {
        for (const stmt of ECONOMY_TABLE_STATEMENTS) {
          await client.query(stmt);
        }
      }, 'live');

      await this.pool.query('CREATE SCHEMA IF NOT EXISTS sandbox;');
      await this.withTransaction(async (client) => {
        for (const stmt of ECONOMY_TABLE_STATEMENTS) {
          await client.query(stmt);
        }
      }, 'sandbox');

      this.available = true;
      this.logger.log('PostgreSQL (with ltree) connected; schemas `public` & `sandbox` verified.');
    } catch (err) {
      this.available = false;
      this.logger.warn(
        `PostgreSQL unavailable (${err instanceof Error ? err.message : String(err)}); services will operate on in-memory store.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
      this.available = false;
    }
  }

  async query<T extends QueryResultRow = any>(
    sql: string,
    params: unknown[] = [],
    realm?: EconomyRealm,
  ): Promise<QueryResult<T>> {
    return this.withTransaction((client) => client.query<T>(sql, params), realm);
  }

  async withTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
    realm: EconomyRealm = RealmContext.current(),
  ): Promise<T> {
    if (!this.pool) {
      throw new Error('Database pool is not initialized');
    }
    const schema = RealmContext.schemaOf(realm);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL search_path TO ${schema}, public`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
