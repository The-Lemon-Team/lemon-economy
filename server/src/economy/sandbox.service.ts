import { Injectable } from '@nestjs/common';
import {
  buildTransactionForest,
  EconomyAccountView,
  SandboxBalanceDiffItem,
  SandboxSimulationReport,
  SandboxStatusView,
} from '@lemon/economy-sdk';
import * as crypto from 'crypto';
import { DatabaseService } from '../database/database.service';
import { RealmContext } from '../database/realm-context';
import { SpaceService } from '../space/space.service';
import { EconomyBusService } from './economy-bus.service';
import { LedgerService } from './ledger.service';

export type SandboxScenarioName = 'full' | 'split_rounding' | 'escrow_and_lot' | 'overdraft_guard';

@Injectable()
export class SandboxService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly space: SpaceService,
    private readonly bus: EconomyBusService,
  ) {}

  async getStatus(): Promise<SandboxStatusView> {
    const [liveAccounts, sandboxAccounts, sandboxTxs] = await Promise.all([
      RealmContext.run('live', () => this.ledger.listAccounts()),
      RealmContext.run('sandbox', () => this.ledger.listAccounts()),
      RealmContext.run('sandbox', () => this.ledger.listTransactions({ limit: 500 })),
    ]);

    const totalsByCurrency: Record<string, number> = {};
    for (const acc of sandboxAccounts) {
      if (acc.ownerType === 'SYSTEM') continue;
      for (const [cur, amt] of Object.entries(acc.balances)) {
        totalsByCurrency[cur] = (totalsByCurrency[cur] ?? 0) + Number(amt || 0);
      }
    }

    const diffs = this.computeBalanceDiffs(liveAccounts, sandboxAccounts);

    if (!this.db.isAvailable) {
      const ledgerStats = this.ledger.getMemoryLedgerStats('sandbox');
      const spaceStats = this.space.getMemorySpaceCounts('sandbox');
      return {
        realm: 'sandbox',
        accountsCount: ledgerStats.accountsCount,
        transactionsCount: ledgerStats.transactionsCount,
        treeRootsCount: ledgerStats.treeRootsCount,
        entriesCount: ledgerStats.entriesCount,
        tasksCount: spaceStats.tasksCount,
        lotsCount: spaceStats.lotsCount,
        achievementsCount: spaceStats.achievementsCount,
        brokenTxCount: ledgerStats.brokenTxCount,
        zeroSumOk: ledgerStats.zeroSumOk,
        totalsByCurrency,
        diffs,
      };
    }

    const stats = await RealmContext.run('sandbox', async () => {
      const [countsRes, brokenRes, zeroRes] = await Promise.all([
        this.db.query<{
          accounts_count: string;
          tx_count: string;
          entries_count: string;
          tasks_count: string;
          lots_count: string;
          ach_count: string;
        }>(`
          SELECT
            (SELECT count(*) FROM economy_accounts) AS accounts_count,
            (SELECT count(*) FROM economy_ledger_transactions) AS tx_count,
            (SELECT count(*) FROM economy_ledger_entries) AS entries_count,
            (SELECT count(*) FROM space_tasks) AS tasks_count,
            (SELECT count(*) FROM space_lots) AS lots_count,
            (SELECT count(*) FROM space_achievements) AS ach_count
        `),
        this.db.query<{ broken: string }>(`
          SELECT count(*) AS broken FROM (
            SELECT tx_id FROM economy_ledger_entries GROUP BY tx_id HAVING SUM(delta) <> 0
          ) s
        `),
        this.db.query<{ currency: string; net: string }>(`
          SELECT currency, SUM(amount) AS net FROM economy_balances GROUP BY currency
        `),
      ]);
      return {
        counts: countsRes.rows[0],
        brokenTxCount: Number(brokenRes.rows[0]?.broken ?? 0),
        zeroSumOk: zeroRes.rows.every((r) => Number(r.net) === 0),
      };
    });

    return {
      realm: 'sandbox',
      accountsCount: Number(stats.counts?.accounts_count ?? sandboxAccounts.length),
      transactionsCount: Number(stats.counts?.tx_count ?? sandboxTxs.length),
      treeRootsCount: buildTransactionForest(sandboxTxs).length,
      entriesCount: Number(stats.counts?.entries_count ?? 0),
      tasksCount: Number(stats.counts?.tasks_count ?? 0),
      lotsCount: Number(stats.counts?.lots_count ?? 0),
      achievementsCount: Number(stats.counts?.ach_count ?? 0),
      brokenTxCount: stats.brokenTxCount,
      zeroSumOk: stats.zeroSumOk,
      totalsByCurrency,
      diffs,
    };
  }

  async cloneFromLive(copyHistory = false): Promise<SandboxStatusView> {
    if (!this.db.isAvailable) {
      this.ledger.cloneMemoryRealm('live', 'sandbox', copyHistory);
      this.space.cloneMemoryRealm('live', 'sandbox');
    } else {
      await this.db.withTransaction(async (client) => {
        await client.query(`
          TRUNCATE
            sandbox.economy_ledger_entries,
            sandbox.economy_ledger_transactions,
            sandbox.economy_balances,
            sandbox.economy_accounts,
            sandbox.space_tasks,
            sandbox.space_lots,
            sandbox.space_achievements,
            sandbox.space_tower_assets,
            sandbox.space_tower_states
          CASCADE
        `);
        await client.query(`INSERT INTO sandbox.economy_accounts SELECT * FROM public.economy_accounts`);
        await client.query(`INSERT INTO sandbox.economy_balances SELECT * FROM public.economy_balances`);
        await client.query(`INSERT INTO sandbox.space_tasks SELECT * FROM public.space_tasks`);
        await client.query(`INSERT INTO sandbox.space_lots SELECT * FROM public.space_lots`);
        await client.query(`INSERT INTO sandbox.space_achievements SELECT * FROM public.space_achievements`);
        await client.query(`INSERT INTO sandbox.space_tower_assets SELECT * FROM public.space_tower_assets`);
        await client.query(`INSERT INTO sandbox.space_tower_states SELECT * FROM public.space_tower_states`);
        if (copyHistory) {
          await client.query(
            `INSERT INTO sandbox.economy_ledger_transactions SELECT * FROM public.economy_ledger_transactions`,
          );
          await client.query(`INSERT INTO sandbox.economy_ledger_entries SELECT * FROM public.economy_ledger_entries`);
        }
      }, 'sandbox');
    }

    RealmContext.run('sandbox', () => {
      this.bus.emit('economy', 'sandbox_cloned', { copyHistory });
    });
    return this.getStatus();
  }

  async resetSandbox(cloneFromLive = false): Promise<SandboxStatusView> {
    if (cloneFromLive) {
      return this.cloneFromLive(false);
    }

    if (!this.db.isAvailable) {
      this.ledger.resetMemoryRealm('sandbox');
      this.space.resetMemoryRealm('sandbox');
    } else {
      await this.db.withTransaction(async (client) => {
        await client.query(`
          TRUNCATE
            sandbox.economy_ledger_entries,
            sandbox.economy_ledger_transactions,
            sandbox.economy_balances,
            sandbox.economy_accounts,
            sandbox.space_tasks,
            sandbox.space_lots,
            sandbox.space_achievements,
            sandbox.space_tower_assets,
            sandbox.space_tower_states
          CASCADE
        `);
      }, 'sandbox');
      await RealmContext.run('sandbox', async () => {
        await this.ledger.seedDefaultAccountsInDb();
        await this.space.seedSpaceInDb();
      });
    }

    RealmContext.run('sandbox', () => {
      this.bus.emit('economy', 'sandbox_reset', {});
    });
    return this.getStatus();
  }

  async simulateScenario(scenario: SandboxScenarioName = 'full'): Promise<SandboxSimulationReport> {
    const stepsExecuted: string[] = [];
    const createdTransactionIds: string[] = [];
    const negativeChecksPassed: string[] = [];
    const runTag = crypto.randomUUID().slice(0, 6);

    await RealmContext.run('sandbox', async () => {
      const accounts = await this.ledger.listAccounts();
      const emitter = accounts.find((a) => a.id === 'acc:emitter');
      const emitterAp = Number(emitter?.balances['AP'] ?? 0);

      if (scenario !== 'overdraft_guard' && emitterAp < 5000) {
        const mintTx = await this.ledger.recordTransaction({
          kind: 'MINT',
          currency: 'AP',
          amount: 5000,
          toAccountId: 'acc:emitter',
          towerElement: 'GENESIS',
          taskId: `sandbox-sim-${runTag}`,
          reason: `[SANDBOX] Тестовая эмиссия перед прогоном (${scenario})`,
        });
        createdTransactionIds.push(mintTx.id);
        stepsExecuted.push(`MINT 5000 AP -> Казна Главного Эмитента (${mintTx.id})`);
      }

      if (scenario === 'full' || scenario === 'split_rounding') {
        const simTask = await this.space.upsertTask({
          title: `[SANDBOX-${runTag}] Тестовое баунти сплита Башни Огня`,
          description: 'Проверка неровного деления 3333 / 3333 / 3334 bps на реальных аккаунтах в вакууме',
          towerElement: 'FIRE',
          rewardAmount: 1000,
          currency: 'AP',
          assigneeActorId: 'actor-berkhoven',
          participants: ['actor-alisa', 'actor-yunosha', 'actor-berkhoven'],
        });
        stepsExecuted.push(`Task created in sandbox: ${simTask.id}`);

        const rewardTx = await this.ledger.recordTransaction({
          kind: 'REWARD',
          currency: 'AP',
          amount: 1000,
          fromAccountId: 'acc:emitter',
          toAccountId: 'acc:tower:FIRE',
          towerElement: 'FIRE',
          taskId: simTask.id,
          reason: `[SANDBOX] Награда Башне Огня (${runTag})`,
        });
        createdTransactionIds.push(rewardTx.id);
        stepsExecuted.push(`REWARD 1000 AP -> Башня Огня (${rewardTx.id})`);

        const splitTx = await this.ledger.recordTransaction({
          kind: 'SPLIT',
          currency: 'AP',
          amount: 100,
          fromAccountId: 'acc:tower:FIRE',
          parentTxId: rewardTx.id,
          towerElement: 'FIRE',
          taskId: simTask.id,
          reason: `[SANDBOX] Неровный сплит 100 AP на 3 участников (3333/3333/3334 bps)`,
          participants: [
            { actorId: 'actor-alisa', actorName: 'Алиса', shareBps: 3333, role: 'VISUAL', user: 'ПК-1' },
            { actorId: 'actor-yunosha', actorName: 'Юноша', shareBps: 3333, role: 'ARCHITECT', user: 'ПК-1' },
            { actorId: 'actor-berkhoven', actorName: 'Берховен', shareBps: 3334, role: 'QA_ECONOMY', user: 'ПК-1' },
          ],
        });
        createdTransactionIds.push(splitTx.id);
        stepsExecuted.push(`SPLIT 100 AP -> Алиса / Юноша / Берховен (${splitTx.id})`);
      }

      if (scenario === 'full' || scenario === 'escrow_and_lot') {
        const parentTxId = createdTransactionIds[createdTransactionIds.length - 1];
        const fireAcc = (await this.ledger.listAccounts()).find((a) => a.id === 'acc:tower:FIRE');
        if (Number(fireAcc?.balances['AP'] ?? 0) < 400) {
          const topup = await this.ledger.recordTransaction({
            kind: 'TRANSFER',
            currency: 'AP',
            amount: 500,
            fromAccountId: 'acc:emitter',
            toAccountId: 'acc:tower:FIRE',
            towerElement: 'FIRE',
            reason: '[SANDBOX] Пополнение Башни Огня под Escrow',
          });
          createdTransactionIds.push(topup.id);
        }

        const lockTx = await this.ledger.recordTransaction({
          kind: 'ESCROW_LOCK',
          currency: 'AP',
          amount: 400,
          fromAccountId: 'acc:tower:FIRE',
          toAccountId: 'acc:escrow:bounty',
          parentTxId,
          towerElement: 'FIRE',
          reason: `[SANDBOX] Блокировка в Escrow (${runTag})`,
        });
        createdTransactionIds.push(lockTx.id);
        stepsExecuted.push(`ESCROW_LOCK 400 AP -> acc:escrow:bounty (${lockTx.id})`);

        const releaseTx = await this.ledger.recordTransaction({
          kind: 'ESCROW_RELEASE',
          currency: 'AP',
          amount: 400,
          fromAccountId: 'acc:escrow:bounty',
          parentTxId: lockTx.id,
          towerElement: 'FIRE',
          reason: `[SANDBOX] Раскрытие Escrow: 360 AP Юноше + 40 AP комиссия Эмитенту`,
          participants: [
            { actorId: 'actor-yunosha', actorName: 'Юноша', amount: 360, role: 'CONTRACTOR', user: 'ПК-1' },
            {
              accountId: 'acc:emitter',
              actorId: 'genesis-emitter',
              actorName: 'Казна Эмитента',
              amount: 40,
              role: 'FEE',
            },
          ],
        });
        createdTransactionIds.push(releaseTx.id);
        stepsExecuted.push(`ESCROW_RELEASE 400 AP -> Юноша (360) + Эмитент (40) (${releaseTx.id})`);

        const lot = await this.space.createLot({
          towerElement: 'EARTH',
          ownerActorId: 'actor-alisa',
          title: `[SANDBOX-${runTag}] Тестовый дизайн-лот Алисы`,
          description: 'Проверка витрины лота и списания в вакууме',
          kind: 'SERVICE',
          priceAmount: 120,
          currency: 'AP',
        });

        const buyTx = await this.ledger.recordTransaction({
          kind: 'LOT_PURCHASE',
          currency: 'AP',
          amount: lot.priceAmount,
          fromAccountId: 'acc:char:actor-yunosha',
          toAccountId: 'acc:char:actor-alisa',
          parentTxId: releaseTx.id,
          towerElement: 'EARTH',
          lotId: lot.id,
          reason: `[SANDBOX] Покупка лота ${lot.title}`,
        });
        createdTransactionIds.push(buyTx.id);
        stepsExecuted.push(`LOT_PURCHASE 120 AP: Юноша -> Алиса за ${lot.id} (${buyTx.id})`);
      }

      if (scenario === 'full' || scenario === 'overdraft_guard') {
        try {
          await this.ledger.recordTransaction({
            kind: 'TRANSFER',
            currency: 'AP',
            amount: 999_999_999,
            fromAccountId: 'acc:char:actor-alisa',
            toAccountId: 'acc:char:actor-berkhoven',
            reason: '[SANDBOX] Намеренная проверка overdraft guard',
          });
          throw new Error('Expected overdraft rejection, but transaction succeeded');
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('Insufficient')) throw err;
          negativeChecksPassed.push(`Overdraft guard blocked invalid transfer: ${msg}`);
        }

        try {
          await this.ledger.recordTransaction({
            kind: 'SPLIT',
            currency: 'AP',
            amount: 100,
            fromAccountId: 'acc:emitter',
            participants: [
              { actorId: 'actor-alisa', shareBps: 6000 },
              { actorId: 'actor-yunosha', shareBps: 5000 },
            ],
          });
          throw new Error('Expected shareBps > 10000 rejection');
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('exceeds 10000')) throw err;
          negativeChecksPassed.push(`Split BPS guard blocked >100% split: ${msg}`);
        }
      }
    });

    const status = await this.getStatus();
    return {
      scenario,
      stepsExecuted,
      createdTransactionIds,
      negativeChecksPassed,
      status,
    };
  }

  private computeBalanceDiffs(
    liveAccounts: EconomyAccountView[],
    sandboxAccounts: EconomyAccountView[],
  ): SandboxBalanceDiffItem[] {
    const liveMap = new Map(liveAccounts.map((a) => [a.id, a]));
    const sandboxMap = new Map(sandboxAccounts.map((a) => [a.id, a]));
    const allIds = Array.from(new Set([...liveMap.keys(), ...sandboxMap.keys()]));
    const diffs: SandboxBalanceDiffItem[] = [];

    for (const accId of allIds) {
      const liveAcc = liveMap.get(accId);
      const sbAcc = sandboxMap.get(accId);
      const refAcc = sbAcc ?? liveAcc!;
      if (refAcc.ownerType === 'SYSTEM') continue;

      const currencies = new Set([
        ...Object.keys(liveAcc?.balances ?? {}),
        ...Object.keys(sbAcc?.balances ?? {}),
      ]);

      for (const currency of currencies) {
        const liveAmount = Number(liveAcc?.balances[currency] ?? 0);
        const sandboxAmount = Number(sbAcc?.balances[currency] ?? 0);
        const delta = sandboxAmount - liveAmount;
        if (delta !== 0) {
          diffs.push({
            accountId: accId,
            displayName: refAcc.displayName,
            ownerType: refAcc.ownerType,
            towerElement: refAcc.towerElement,
            currency,
            liveAmount,
            sandboxAmount,
            delta,
          });
        }
      }
    }

    return diffs.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }
}
