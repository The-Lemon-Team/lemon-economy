import { AsyncLocalStorage } from 'async_hooks';
import { EconomyRealm } from '@lemon/economy-sdk';

export type EconomySchemaName = 'public' | 'sandbox';

const storage = new AsyncLocalStorage<EconomyRealm>();

export function normalizeRealm(value?: unknown): EconomyRealm {
  return String(value ?? '').toLowerCase() === 'sandbox' ? 'sandbox' : 'live';
}

export const RealmContext = {
  current(): EconomyRealm {
    return storage.getStore() ?? 'live';
  },

  schemaOf(realm: EconomyRealm = RealmContext.current()): EconomySchemaName {
    return realm === 'sandbox' ? 'sandbox' : 'public';
  },

  run<T>(realm: EconomyRealm, fn: () => T): T {
    return storage.run(realm, fn);
  },
};
