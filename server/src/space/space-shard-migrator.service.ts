import { Injectable, Logger } from '@nestjs/common';
import { EconomyCurrency, TowerElement } from '@lemon/economy-sdk';
import { LedgerService } from '../economy/ledger.service';
import { SpaceService } from './space.service';

const CURRENCY_MAP: Record<string, EconomyCurrency> = {
  ancient_point: 'AP',
  golden_ancient_point: 'GAP',
  fire_point: 'FP',
  AP: 'AP',
  GAP: 'GAP',
  FP: 'FP',
  CLAY: 'CLAY',
  DEW: 'DEW',
  EMBER: 'EMBER',
  BREEZE: 'BREEZE',
};

const LEGACY_TASK_ID_ALIASES: Record<string, string> = {
  // Resolved #29 collision: skills portfolio kept #29; visual cards moved to #34.
  'bounty-29-ansy-alisa-visual-cards-and-vibe-art': 'bounty-34-ansy-alisa-visual-cards-and-vibe-art',
};

export interface ShardImportReport {
  sourceUrl: string;
  flowsScanned: number;
  accountsEnsured: number;
  transactionsImported: number;
  tasksImported: number;
  reconciledTowers: string[];
}

/**
 * Idempotently imports live balances, legacy transaction ledger records, participants,
 * and Emitter tasks from lemon-core's space-shard (`:4328/api/flows`) into lemon-economy.
 */
@Injectable()
export class SpaceShardMigratorService {
  private readonly logger = new Logger(SpaceShardMigratorService.name);

  constructor(
    private readonly ledger: LedgerService,
    private readonly space: SpaceService,
  ) {}

  async importFromSpaceShard(
    baseUrl = process.env.SPACE_SHARD_URL || 'http://localhost:4328/api',
  ): Promise<ShardImportReport> {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/flows`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch space-shard flows (${res.status})`);
    }
    const flows = (await res.json()) as any[];

    let accountsEnsured = 0;
    let transactionsImported = 0;
    let tasksImported = 0;
    const reconciledTowers: string[] = [];

    for (const flow of flows) {
      const cfg = flow.config ?? {};
      const proj = flow.state?.projectionState ?? cfg.projectionState;
      if (!proj || typeof proj !== 'object') continue;

      const role = cfg.cardRole;
      const towerElement: TowerElement =
        role === 'EMITTER_MINT_AND_REGISTRY'
          ? 'GENESIS'
          : ((cfg.towerElement as TowerElement) || 'GENESIS');

      // 1. Ensure attached participants exist cleanly in economy_accounts
      if (Array.isArray(proj.participants)) {
        for (const p of proj.participants) {
          if (!p?.actorId) continue;
          await this.ledger.ensureAccount({
            ownerType: 'CHARACTER',
            ownerId: p.actorId,
            displayName: p.actorName || p.actorId,
            towerElement,
            roleLabel: p.role || 'MEMBER',
          });
          accountsEnsured++;
        }
      }

      // 2. Import missing Emitter tasks without overwriting authoritative :3020 state
      if (Array.isArray(proj.emitterTasks)) {
        const existingIds = new Set((await this.space.listTasks()).map((task) => task.id));
        for (const t of proj.emitterTasks) {
          if (!t?.taskId) continue;
          const canonicalId = LEGACY_TASK_ID_ALIASES[t.taskId] ?? t.taskId;
          if (existingIds.has(canonicalId)) continue;
          const currency = CURRENCY_MAP[String(t.currency || 'ancient_point')] ?? 'AP';
          const created = await this.space.upsertTask({
            id: canonicalId,
            title: t.title || canonicalId,
            towerElement: (t.claimedByTower as TowerElement) || 'GENESIS',
            rewardAmount: Number(t.reward ?? 0),
            currency,
            assigneeActorId: t.assigneeActorId || undefined,
            participants: Array.isArray(t.assignedParticipants) ? t.assignedParticipants : [],
            steps: Array.isArray(t.steps) ? t.steps : [],
            projectSlug: 'lemon-space',
          });
          if (t.status && t.status !== 'OPEN') {
            await this.space.updateTaskStatus(created.id, {
              status: t.status,
              towerElement: (t.claimedByTower as TowerElement) || undefined,
            });
          }
          existingIds.add(canonicalId);
          tasksImported++;
        }
      }

      // 3. Import legacy transactions into the tree with deterministic idempotency keys
      const toAccountId = towerElement === 'GENESIS' ? 'acc:emitter' : `acc:tower:${towerElement}`;
      if (Array.isArray(proj.transactions)) {
        for (const tx of proj.transactions) {
          const amount = Math.floor(Number(tx?.amount ?? 0));
          if (amount <= 0) continue;
          const currency = CURRENCY_MAP[String(tx.currency || 'ancient_point')] ?? 'AP';
          const txKey = `legacy:${flow.id}:${tx.txId || tx.timestamp}`;

          await this.ledger.recordTransaction({
            kind: 'LEGACY_IMPORT',
            currency,
            amount,
            fromAccountId: tx.direction === 'DEBIT' ? toAccountId : 'acc:system:mint',
            toAccountId: tx.direction === 'DEBIT' ? 'acc:system:mint' : toAccountId,
            towerElement,
            taskId: tx.taskId || undefined,
            workstationUser: tx.participants?.[0]?.user || 'ПК-1',
            issuer: tx.issuer || 'genesis-emitter',
            reason: tx.reason || `Imported from ${flow.name}`,
            participants: Array.isArray(tx.participants)
              ? tx.participants.map((p: any) => ({
                  accountId: toAccountId,
                  actorId: p.actorId,
                  actorName: p.actorName,
                  user: p.user,
                  role: p.role || 'HISTORICAL_ATTRIBUTION',
                }))
              : undefined,
            idempotencyKey: txKey,
            allowNegative: true,
          });
          transactionsImported++;
        }
      }

      // 4. Reconcile exact current balance snapshot on each Tower/Emitter if historical tx logs omitted opening mints
      const existingAccounts = await this.ledger.listAccounts();
      const targetAcc = existingAccounts.find((a) => a.id === toAccountId);
      const targetBalances = proj.balances ?? {};
      for (const [rawCur, rawAmt] of Object.entries(targetBalances)) {
        const cur = CURRENCY_MAP[rawCur];
        const expected = Math.floor(Number(rawAmt ?? 0));
        if (!cur || expected <= 0) continue;
        const current = Number(targetAcc?.balances?.[cur] ?? 0);
        const diff = expected - current;
        if (diff > 0) {
          await this.ledger.recordTransaction({
            kind: 'LEGACY_IMPORT',
            currency: cur,
            amount: diff,
            fromAccountId: 'acc:system:mint',
            toAccountId,
            towerElement,
            workstationUser: 'ПК-1',
            issuer: 'genesis-emitter',
            reason: `Начальное выравнивание остатка из space-shard (${flow.name})`,
            idempotencyKey: `legacy-reconcile:${flow.id}:${cur}:${expected}`,
            allowNegative: true,
          });
          transactionsImported++;
        }
      }

      reconciledTowers.push(towerElement);
    }

    this.logger.log(
      `Space-shard import complete: flows=${flows.length}, accounts=${accountsEnsured}, txs=${transactionsImported}, tasks=${tasksImported}`,
    );

    return {
      sourceUrl: baseUrl,
      flowsScanned: flows.length,
      accountsEnsured,
      transactionsImported,
      tasksImported,
      reconciledTowers: Array.from(new Set(reconciledTowers)),
    };
  }
}
