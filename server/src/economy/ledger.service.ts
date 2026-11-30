import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  AccountOwnerType,
  buildTransactionForest,
  EconomyAccountView,
  EconomyRealm,
  LedgerEntryView,
  LedgerTransactionView,
  LedgerTxKind,
  TowerElement,
  TransactionTreeNode,
  TxParticipantShare,
} from '@lemon/economy-sdk';
import { DatabaseService } from '../database/database.service';
import { RealmContext } from '../database/realm-context';
import { EconomyBusService } from './economy-bus.service';
import { CreateAccountDto, RecordTransactionDto } from './economy.dto';
import {
  CHARACTER_ACCOUNTS_SEED,
  SYSTEM_AND_TOWER_ACCOUNTS_SEED,
} from './economy.seed';

interface NormalizedCreditTarget {
  accountId: string;
  actorId?: string;
  actorName?: string;
  user?: string;
  role?: string;
  shareBps?: number;
  amount: number;
}

interface LedgerMemoryStore {
  accounts: Map<string, Omit<EconomyAccountView, 'balances'>>;
  balances: Map<string, Record<string, number>>;
  txs: Map<string, LedgerTransactionView>;
  idempotency: Map<string, string>;
}

@Injectable()
export class LedgerService implements OnModuleInit {
  private readonly logger = new Logger(LedgerService.name);
  private readonly memStores: Record<EconomyRealm, LedgerMemoryStore> = {
    live: this.createSeededMemoryStore(),
    sandbox: this.createSeededMemoryStore(),
  };

  constructor(
    private readonly db: DatabaseService,
    private readonly bus: EconomyBusService,
  ) {}

  private get mem(): LedgerMemoryStore {
    return this.memStores[RealmContext.current()];
  }

  async onModuleInit(): Promise<void> {
    if (!this.db.isAvailable) return;
    for (const realm of ['live', 'sandbox'] as EconomyRealm[]) {
      try {
        await RealmContext.run(realm, () => this.seedDefaultAccountsInDb());
      } catch (err) {
        this.logger.warn(
          `Default accounts seed (${realm}) warning: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  private createSeededMemoryStore(): LedgerMemoryStore {
    const accounts = new Map<string, Omit<EconomyAccountView, 'balances'>>();
    const balances = new Map<string, Record<string, number>>();
    for (const acc of [...SYSTEM_AND_TOWER_ACCOUNTS_SEED, ...CHARACTER_ACCOUNTS_SEED]) {
      accounts.set(acc.id, { ...acc });
      balances.set(acc.id, {});
    }
    return {
      accounts,
      balances,
      txs: new Map<string, LedgerTransactionView>(),
      idempotency: new Map<string, string>(),
    };
  }

  resetMemoryRealm(realm: EconomyRealm): void {
    this.memStores[realm] = this.createSeededMemoryStore();
  }

  cloneMemoryRealm(from: EconomyRealm, to: EconomyRealm, copyHistory: boolean): void {
    const src = this.memStores[from];
    const target: LedgerMemoryStore = {
      accounts: new Map(),
      balances: new Map(),
      txs: new Map(),
      idempotency: new Map(),
    };
    for (const [id, acc] of src.accounts.entries()) {
      target.accounts.set(id, structuredClone(acc));
    }
    for (const [id, bal] of src.balances.entries()) {
      target.balances.set(id, { ...bal });
    }
    if (copyHistory) {
      for (const [id, tx] of src.txs.entries()) {
        target.txs.set(id, structuredClone(tx));
      }
      for (const [key, txId] of src.idempotency.entries()) {
        target.idempotency.set(key, txId);
      }
    }
    this.memStores[to] = target;
  }

  getMemoryLedgerStats(realm: EconomyRealm) {
    const store = this.memStores[realm];
    const txs = Array.from(store.txs.values());
    const entriesCount = txs.reduce((s, t) => s + t.entries.length, 0);
    const brokenTxCount = txs.filter((t) => t.entries.reduce((s, e) => s + e.delta, 0) !== 0).length;
    const zeroSums: Record<string, number> = {};
    for (const bal of store.balances.values()) {
      for (const [cur, amt] of Object.entries(bal)) {
        zeroSums[cur] = (zeroSums[cur] ?? 0) + Number(amt || 0);
      }
    }
    const zeroSumOk = Object.values(zeroSums).every((v) => v === 0);
    return {
      accountsCount: store.accounts.size,
      transactionsCount: txs.length,
      treeRootsCount: buildTransactionForest(txs).length,
      entriesCount,
      brokenTxCount,
      zeroSumOk,
    };
  }

  async seedDefaultAccountsInDb(): Promise<void> {
    for (const acc of [...SYSTEM_AND_TOWER_ACCOUNTS_SEED, ...CHARACTER_ACCOUNTS_SEED]) {
      await this.db.query(
        `INSERT INTO economy_accounts (id, owner_type, owner_id, display_name, tower_element, workstation_user, avatar_icon, role_label)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          acc.id,
          acc.ownerType,
          acc.ownerId,
          acc.displayName,
          acc.towerElement,
          acc.workstationUser,
          acc.avatarIcon,
          acc.roleLabel,
        ],
      );
    }
  }

  async listAccounts(filter?: { towerElement?: string; ownerType?: string }): Promise<EconomyAccountView[]> {
    if (!this.db.isAvailable) {
      return Array.from(this.mem.accounts.values())
        .filter((a) => {
          if (filter?.towerElement && a.towerElement !== filter.towerElement) return false;
          if (filter?.ownerType && a.ownerType !== filter.ownerType) return false;
          return true;
        })
        .map((a) => ({ ...a, balances: { ...(this.mem.balances.get(a.id) ?? {}) } }));
    }

    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.towerElement) {
      params.push(filter.towerElement);
      where.push(`a.tower_element = $${params.length}`);
    }
    if (filter?.ownerType) {
      params.push(filter.ownerType);
      where.push(`a.owner_type = $${params.length}`);
    }

    const sql = `
      SELECT a.*, COALESCE(json_object_agg(b.currency, b.amount) FILTER (WHERE b.currency IS NOT NULL), '{}'::json) AS balances
      FROM economy_accounts a
      LEFT JOIN economy_balances b ON b.account_id = a.id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      GROUP BY a.id
      ORDER BY a.owner_type, a.display_name
    `;
    const res = await this.db.query(sql, params);
    return res.rows.map((r) => this.mapAccountRow(r));
  }

  async ensureAccount(dto: CreateAccountDto): Promise<EconomyAccountView> {
    const id = this.resolveCanonicalAccountId(dto.ownerType, dto.ownerId);
    if (!this.db.isAvailable) {
      const existing = this.mem.accounts.get(id);
      if (!existing) {
        this.mem.accounts.set(id, {
          id,
          ownerType: dto.ownerType,
          ownerId: dto.ownerId,
          displayName: dto.displayName,
          towerElement: dto.towerElement ?? null,
          workstationUser: dto.workstationUser ?? null,
          avatarIcon: dto.avatarIcon ?? null,
          roleLabel: dto.roleLabel ?? null,
        });
        this.mem.balances.set(id, {});
      }
      return { ...this.mem.accounts.get(id)!, balances: { ...(this.mem.balances.get(id) ?? {}) } };
    }

    await this.db.query(
      `INSERT INTO economy_accounts (id, owner_type, owner_id, display_name, tower_element, workstation_user, avatar_icon, role_label)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), economy_accounts.display_name),
         tower_element = COALESCE(EXCLUDED.tower_element, economy_accounts.tower_element),
         workstation_user = COALESCE(EXCLUDED.workstation_user, economy_accounts.workstation_user),
         updated_at = NOW()`,
      [
        id,
        dto.ownerType,
        dto.ownerId,
        dto.displayName,
        dto.towerElement ?? null,
        dto.workstationUser ?? null,
        dto.avatarIcon ?? null,
        dto.roleLabel ?? null,
      ],
    );

    const accounts = await this.listAccounts();
    return accounts.find((a) => a.id === id)!;
  }

  async recordTransaction(dto: RecordTransactionDto): Promise<LedgerTransactionView> {
    const amount = Math.floor(Number(dto.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Transaction amount must be a positive integer');
    }

    const fromAccountId = this.resolveSourceAccountId(dto);
    const targets = this.resolveCreditTargets(dto, amount);
    const allowNegative =
      Boolean(dto.allowNegative) ||
      fromAccountId.startsWith('acc:system:') ||
      dto.kind === 'LEGACY_IMPORT';

    if (!this.db.isAvailable) {
      return this.recordTransactionInMemory(dto, fromAccountId, targets, amount, allowNegative);
    }

    return this.recordTransactionInDb(dto, fromAccountId, targets, amount, allowNegative);
  }

  async listTransactions(filter?: {
    towerElement?: string;
    taskId?: string;
    accountId?: string;
    rootTxId?: string;
    limit?: number;
  }): Promise<LedgerTransactionView[]> {
    const limit = Math.min(500, Math.max(1, Number(filter?.limit ?? 120)));

    if (!this.db.isAvailable) {
      let list = Array.from(this.mem.txs.values());
      if (filter?.towerElement) list = list.filter((t) => t.towerElement === filter.towerElement);
      if (filter?.taskId) list = list.filter((t) => t.taskId === filter.taskId);
      if (filter?.rootTxId) list = list.filter((t) => t.rootTxId === filter.rootTxId);
      if (filter?.accountId) {
        list = list.filter((t) => t.entries.some((e) => e.accountId === filter.accountId));
      }
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    }

    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.towerElement) {
      params.push(filter.towerElement);
      where.push(`t.tower_element = $${params.length}`);
    }
    if (filter?.taskId) {
      params.push(filter.taskId);
      where.push(`t.task_id = $${params.length}`);
    }
    if (filter?.rootTxId) {
      params.push(filter.rootTxId);
      where.push(`t.root_tx_id = $${params.length}`);
    }
    if (filter?.accountId) {
      params.push(filter.accountId);
      where.push(`EXISTS (SELECT 1 FROM economy_ledger_entries e2 WHERE e2.tx_id = t.id AND e2.account_id = $${params.length})`);
    }
    params.push(limit);

    const txRes = await this.db.query(
      `SELECT t.*, t.tree_path::text AS tree_path_text
       FROM economy_ledger_transactions t
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY t.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    if (txRes.rows.length === 0) return [];
    const txIds = txRes.rows.map((r) => r.id);
    const entriesRes = await this.db.query(
      `SELECT e.*, a.display_name AS account_name, a.owner_type, a.owner_id
       FROM economy_ledger_entries e
       JOIN economy_accounts a ON a.id = e.account_id
       WHERE e.tx_id = ANY($1::text[])
       ORDER BY e.delta ASC`,
      [txIds],
    );

    const entriesByTx = new Map<string, LedgerEntryView[]>();
    for (const r of entriesRes.rows) {
      const list = entriesByTx.get(r.tx_id) ?? [];
      list.push(this.mapEntryRow(r));
      entriesByTx.set(r.tx_id, list);
    }

    return txRes.rows.map((r) => this.mapTxRow(r, entriesByTx.get(r.id) ?? []));
  }

  async getSubtree(treePrefix: string): Promise<TransactionTreeNode[]> {
    if (!this.db.isAvailable) {
      const matched = Array.from(this.mem.txs.values()).filter(
        (tx) => tx.treePath === treePrefix || tx.treePath.startsWith(`${treePrefix}.`),
      );
      return buildTransactionForest(matched);
    }

    const txRes = await this.db.query(
      `SELECT t.*, t.tree_path::text AS tree_path_text
       FROM economy_ledger_transactions t
       WHERE t.tree_path <@ $1::ltree
       ORDER BY t.created_at ASC`,
      [treePrefix],
    );
    const txIds = txRes.rows.map((r) => r.id);
    const entriesByTx = new Map<string, LedgerEntryView[]>();
    if (txIds.length > 0) {
      const entriesRes = await this.db.query(
        `SELECT e.*, a.display_name AS account_name, a.owner_type, a.owner_id
         FROM economy_ledger_entries e
         JOIN economy_accounts a ON a.id = e.account_id
         WHERE e.tx_id = ANY($1::text[])`,
        [txIds],
      );
      for (const r of entriesRes.rows) {
        const list = entriesByTx.get(r.tx_id) ?? [];
        list.push(this.mapEntryRow(r));
        entriesByTx.set(r.tx_id, list);
      }
    }
    return buildTransactionForest(txRes.rows.map((r) => this.mapTxRow(r, entriesByTx.get(r.id) ?? [])));
  }

  computeTowerBalances(accounts: EconomyAccountView[], towerElement: TowerElement) {
    const towerAccountId = towerElement === 'GENESIS' ? 'acc:emitter' : `acc:tower:${towerElement}`;
    const towerAccount = accounts.find((a) => a.id === towerAccountId) ?? {
      id: towerAccountId,
      ownerType: (towerElement === 'GENESIS' ? 'EMITTER' : 'TOWER') as AccountOwnerType,
      ownerId: towerElement === 'GENESIS' ? 'genesis-emitter' : towerElement,
      displayName: towerElement,
      towerElement,
      workstationUser: null,
      avatarIcon: null,
      roleLabel: null,
      balances: {},
    };

    const memberAccounts = accounts.filter(
      (a) => a.ownerType === 'CHARACTER' && a.towerElement === towerElement,
    );

    const ownBalances = { ...towerAccount.balances };
    const membersBalances: Record<string, number> = {};
    for (const m of memberAccounts) {
      for (const [cur, val] of Object.entries(m.balances)) {
        membersBalances[cur] = (membersBalances[cur] ?? 0) + Number(val || 0);
      }
    }

    const totalBalances: Record<string, number> = { ...ownBalances };
    for (const [cur, val] of Object.entries(membersBalances)) {
      totalBalances[cur] = (totalBalances[cur] ?? 0) + val;
    }

    return { towerAccount, memberAccounts, ownBalances, membersBalances, totalBalances };
  }

  private resolveCanonicalAccountId(ownerType: AccountOwnerType, ownerId: string): string {
    if (ownerType === 'EMITTER') return 'acc:emitter';
    if (ownerType === 'TOWER') return `acc:tower:${ownerId}`;
    if (ownerType === 'SYSTEM') return `acc:system:${ownerId}`;
    if (ownerType === 'CHARACTER') return `acc:char:${ownerId}`;
    return `acc:${ownerType.toLowerCase()}:${ownerId}`;
  }

  private resolveSourceAccountId(dto: RecordTransactionDto): string {
    if (dto.fromAccountId) return dto.fromAccountId;
    if (dto.kind === 'MINT' || dto.kind === 'LEGACY_IMPORT') return 'acc:system:mint';
    if (dto.kind === 'REWARD' || dto.kind === 'SPLIT') return 'acc:emitter';
    if (dto.towerElement && dto.towerElement !== 'GENESIS') return `acc:tower:${dto.towerElement}`;
    return 'acc:emitter';
  }

  private resolveFallbackAccount(dto: RecordTransactionDto): string {
    return (
      dto.toAccountId ||
      (dto.towerElement && dto.towerElement !== 'GENESIS' ? `acc:tower:${dto.towerElement}` : 'acc:emitter')
    );
  }

  private resolveParticipantAccountId(p: { accountId?: string; actorId: string }): string {
    if (p.accountId) return p.accountId;
    if (p.actorId.startsWith('acc:')) return p.actorId;
    const upper = p.actorId.toUpperCase();
    if (upper === 'FIRE' || upper === 'AIR' || upper === 'WATER' || upper === 'EARTH') {
      return `acc:tower:${upper}`;
    }
    if (upper === 'GENESIS' || p.actorId === 'genesis-emitter') {
      return 'acc:emitter';
    }
    return `acc:char:${p.actorId}`;
  }

  private resolveCreditTargets(dto: RecordTransactionDto, totalAmount: number): NormalizedCreditTarget[] {
    if (!dto.participants || dto.participants.length === 0) {
      return [{ accountId: this.resolveFallbackAccount(dto), amount: totalAmount, role: 'PRIMARY' }];
    }

    const targets: NormalizedCreditTarget[] = [];
    const hasExplicitAmounts = dto.participants.some((p) => typeof p.amount === 'number' && p.amount > 0);
    const hasShares = dto.participants.some((p) => typeof p.shareBps === 'number' && p.shareBps > 0);

    let allocated = 0;
    if (hasExplicitAmounts) {
      for (const p of dto.participants) {
        const amt = Math.floor(Number(p.amount ?? 0));
        if (amt <= 0) continue;
        allocated += amt;
        targets.push({
          accountId: this.resolveParticipantAccountId(p),
          actorId: p.actorId,
          actorName: p.actorName,
          user: p.user,
          role: p.role,
          shareBps: p.shareBps,
          amount: amt,
        });
      }
      if (allocated > totalAmount) {
        throw new BadRequestException(`Participant amounts (${allocated}) exceed transaction total (${totalAmount})`);
      }
      if (allocated < totalAmount) {
        targets.push({
          accountId: this.resolveFallbackAccount(dto),
          amount: totalAmount - allocated,
          role: 'TOWER_RESERVE',
        });
      }
      return targets;
    }

    if (hasShares) {
      const sumBps = dto.participants.reduce((s, p) => s + Math.max(0, Number(p.shareBps ?? 0)), 0);
      if (sumBps > 10_000) {
        throw new BadRequestException(`Sum of participant shareBps (${sumBps}) exceeds 10000`);
      }
      dto.participants.forEach((p) => {
        const bps = Math.max(0, Number(p.shareBps ?? 0));
        const shareAmt = Math.floor((totalAmount * bps) / 10_000);
        if (shareAmt > 0) {
          allocated += shareAmt;
          targets.push({
            accountId: this.resolveParticipantAccountId(p),
            actorId: p.actorId,
            actorName: p.actorName,
            user: p.user,
            role: p.role,
            shareBps: bps,
            amount: shareAmt,
          });
        }
      });
      const remainder = totalAmount - allocated;
      if (remainder > 0) {
        if (sumBps < 10_000) {
          targets.push({
            accountId: this.resolveFallbackAccount(dto),
            amount: remainder,
            shareBps: 10_000 - sumBps,
            role: 'TOWER_RESERVE',
          });
        } else if (targets.length > 0) {
          targets[0].amount += remainder;
        }
      }
      return targets;
    }

    // Equal split across participants
    const count = dto.participants.length;
    const base = Math.floor(totalAmount / count);
    const dust = totalAmount - base * count;
    dto.participants.forEach((p, idx) => {
      const amt = base + (idx === 0 ? dust : 0);
      if (amt > 0) {
        targets.push({
          accountId: this.resolveParticipantAccountId(p),
          actorId: p.actorId,
          actorName: p.actorName,
          user: p.user,
          role: p.role,
          shareBps: Math.round((amt / totalAmount) * 10_000),
          amount: amt,
        });
      }
    });
    return targets;
  }

  private toLtreeSeg(raw: string): string {
    const cleaned = raw
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return cleaned.slice(0, 48) || 'node';
  }

  private inferOwnerType(accId: string): AccountOwnerType {
    if (accId.startsWith('acc:tower:')) return 'TOWER';
    if (accId === 'acc:emitter') return 'EMITTER';
    if (accId.startsWith('acc:system:')) return 'SYSTEM';
    if (accId.startsWith('acc:escrow:')) return 'ESCROW';
    return 'CHARACTER';
  }

  private async recordTransactionInMemory(
    dto: RecordTransactionDto,
    fromAccountId: string,
    targets: NormalizedCreditTarget[],
    totalAmount: number,
    allowNegative: boolean,
  ): Promise<LedgerTransactionView> {
    if (dto.idempotencyKey && this.mem.idempotency.has(dto.idempotencyKey)) {
      return this.mem.txs.get(this.mem.idempotency.get(dto.idempotencyKey)!)!;
    }

    const ensureMemAcc = (accId: string, actorId?: string, actorName?: string, user?: string) => {
      if (!this.mem.accounts.has(accId)) {
        const ownerType = this.inferOwnerType(accId);
        this.mem.accounts.set(accId, {
          id: accId,
          ownerType,
          ownerId: actorId || accId.split(':').slice(2).join(':') || accId,
          displayName: actorName || actorId || accId,
          towerElement: (dto.towerElement as TowerElement) ?? null,
          workstationUser: user ?? dto.workstationUser ?? null,
          avatarIcon: null,
          roleLabel: null,
        });
        this.mem.balances.set(accId, {});
      }
    };

    ensureMemAcc(fromAccountId);
    for (const t of targets) ensureMemAcc(t.accountId, t.actorId, t.actorName, t.user);

    const srcBalances = this.mem.balances.get(fromAccountId)!;
    const srcCurrent = srcBalances[dto.currency] ?? 0;
    if (!allowNegative && srcCurrent < totalAmount) {
      throw new BadRequestException(
        `Insufficient ${dto.currency} balance on ${fromAccountId}: ${srcCurrent} < ${totalAmount}`,
      );
    }

    const txId = `tx-${crypto.randomUUID().slice(0, 12)}`;
    let rootTxId = txId;
    let treePath = `tx.${this.toLtreeSeg(dto.taskId || dto.proposalId || dto.kind)}.${this.toLtreeSeg(txId)}`;

    if (dto.parentTxId) {
      const parent = this.mem.txs.get(dto.parentTxId);
      if (!parent) throw new NotFoundException(`Parent transaction ${dto.parentTxId} not found`);
      rootTxId = parent.rootTxId;
      treePath = `${parent.treePath}.${this.toLtreeSeg(txId)}`;
    }

    const entries: LedgerEntryView[] = [];
    srcBalances[dto.currency] = srcCurrent - totalAmount;
    entries.push({
      id: crypto.randomUUID(),
      txId,
      accountId: fromAccountId,
      accountName: this.mem.accounts.get(fromAccountId)!.displayName,
      ownerType: this.mem.accounts.get(fromAccountId)!.ownerType,
      ownerId: this.mem.accounts.get(fromAccountId)!.ownerId,
      currency: dto.currency,
      delta: -totalAmount,
      balanceAfter: srcBalances[dto.currency],
      shareBps: null,
      role: 'SOURCE',
    });

    for (const t of targets) {
      const destBalances = this.mem.balances.get(t.accountId)!;
      const nextBal = (destBalances[dto.currency] ?? 0) + t.amount;
      destBalances[dto.currency] = nextBal;
      entries.push({
        id: crypto.randomUUID(),
        txId,
        accountId: t.accountId,
        accountName: this.mem.accounts.get(t.accountId)!.displayName,
        ownerType: this.mem.accounts.get(t.accountId)!.ownerType,
        ownerId: this.mem.accounts.get(t.accountId)!.ownerId,
        currency: dto.currency,
        delta: t.amount,
        balanceAfter: nextBal,
        shareBps: t.shareBps ?? null,
        role: t.role ?? null,
      });
    }

    const deltaSum = entries.reduce((s, e) => s + e.delta, 0);
    if (deltaSum !== 0) throw new BadRequestException(`Unbalanced ledger entries sum=${deltaSum}`);

    const tx: LedgerTransactionView = {
      id: txId,
      parentTxId: dto.parentTxId ?? null,
      rootTxId,
      treePath,
      kind: dto.kind,
      currency: dto.currency,
      amount: totalAmount,
      towerElement: (dto.towerElement as TowerElement) ?? null,
      taskId: dto.taskId ?? null,
      proposalId: dto.proposalId ?? null,
      lotId: dto.lotId ?? null,
      projectSlug: dto.projectSlug || 'lemon-space',
      workstationUser: dto.workstationUser ?? null,
      issuer: dto.issuer || 'genesis-emitter',
      reason: dto.reason ?? null,
      participants: (dto.participants ?? []) as TxParticipantShare[],
      entries,
      createdAt: new Date().toISOString(),
    };

    this.mem.txs.set(tx.id, tx);
    if (dto.idempotencyKey) this.mem.idempotency.set(dto.idempotencyKey, tx.id);
    this.bus.emit('economy', 'transaction_posted', { tx }, tx.towerElement, tx.projectSlug);
    return tx;
  }

  private async recordTransactionInDb(
    dto: RecordTransactionDto,
    fromAccountId: string,
    targets: NormalizedCreditTarget[],
    totalAmount: number,
    allowNegative: boolean,
  ): Promise<LedgerTransactionView> {
    if (dto.idempotencyKey) {
      const existing = await this.db.query(
        `SELECT id FROM economy_ledger_transactions WHERE idempotency_key = $1 LIMIT 1`,
        [dto.idempotencyKey],
      );
      if (existing.rows[0]?.id) {
        const exact = (
          await this.db.query(
            `SELECT t.*, t.tree_path::text AS tree_path_text FROM economy_ledger_transactions t WHERE t.id = $1`,
            [existing.rows[0].id],
          )
        ).rows[0];
        if (exact) {
          const entriesRes = await this.db.query(
            `SELECT e.*, a.display_name AS account_name, a.owner_type, a.owner_id
             FROM economy_ledger_entries e JOIN economy_accounts a ON a.id = e.account_id WHERE e.tx_id = $1`,
            [exact.id],
          );
          return this.mapTxRow(
            exact,
            entriesRes.rows.map((r) => this.mapEntryRow(r)),
          );
        }
      }
    }

    const tx = await this.db.withTransaction(async (client) => {
      const ensureAccSql = async (accId: string, actorId?: string, actorName?: string, user?: string) => {
        const ownerType = this.inferOwnerType(accId);
        const ownerId = actorId || accId.split(':').slice(2).join(':') || accId;
        await client.query(
          `INSERT INTO economy_accounts (id, owner_type, owner_id, display_name, tower_element, workstation_user)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [accId, ownerType, ownerId, actorName || ownerId, dto.towerElement ?? null, user ?? dto.workstationUser ?? null],
        );
      };

      await ensureAccSql(fromAccountId);
      for (const t of targets) {
        await ensureAccSql(t.accountId, t.actorId, t.actorName, t.user);
      }

      const uniqueAccountIds = Array.from(new Set([fromAccountId, ...targets.map((t) => t.accountId)])).sort();
      for (const accId of uniqueAccountIds) {
        await client.query(
          `INSERT INTO economy_balances (account_id, currency, amount) VALUES ($1, $2, 0) ON CONFLICT DO NOTHING`,
          [accId, dto.currency],
        );
      }

      const lockedRes = await client.query<{ account_id: string; amount: string }>(
        `SELECT account_id, amount FROM economy_balances
         WHERE account_id = ANY($1::text[]) AND currency = $2
         ORDER BY account_id ASC FOR UPDATE`,
        [uniqueAccountIds, dto.currency],
      );
      const balanceMap = new Map<string, number>();
      for (const row of lockedRes.rows) {
        balanceMap.set(row.account_id, Number(row.amount));
      }

      const srcCurrent = balanceMap.get(fromAccountId) ?? 0;
      if (!allowNegative && srcCurrent < totalAmount) {
        throw new BadRequestException(
          `Insufficient ${dto.currency} balance on ${fromAccountId}: ${srcCurrent} < ${totalAmount}`,
        );
      }

      const txId = `tx-${crypto.randomUUID().slice(0, 12)}`;
      let rootTxId = txId;
      let treePath = `tx.${this.toLtreeSeg(dto.taskId || dto.proposalId || dto.kind)}.${this.toLtreeSeg(txId)}`;

      if (dto.parentTxId) {
        const parentRes = await client.query<{ root_tx_id: string; tree_path_text: string }>(
          `SELECT root_tx_id, tree_path::text AS tree_path_text FROM economy_ledger_transactions WHERE id = $1`,
          [dto.parentTxId],
        );
        if (!parentRes.rows[0]) {
          throw new NotFoundException(`Parent transaction ${dto.parentTxId} not found`);
        }
        rootTxId = parentRes.rows[0].root_tx_id;
        treePath = `${parentRes.rows[0].tree_path_text}.${this.toLtreeSeg(txId)}`;
      }

      await client.query(
        `INSERT INTO economy_ledger_transactions
         (id, parent_tx_id, root_tx_id, tree_path, kind, currency, amount, tower_element, task_id, proposal_id, lot_id, project_slug, workstation_user, issuer, reason, participants, idempotency_key)
         VALUES ($1, $2, $3, $4::ltree, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17)`,
        [
          txId,
          dto.parentTxId ?? null,
          rootTxId,
          treePath,
          dto.kind,
          dto.currency,
          totalAmount,
          dto.towerElement ?? null,
          dto.taskId ?? null,
          dto.proposalId ?? null,
          dto.lotId ?? null,
          dto.projectSlug || 'lemon-space',
          dto.workstationUser ?? null,
          dto.issuer || 'genesis-emitter',
          dto.reason ?? null,
          JSON.stringify(dto.participants ?? []),
          dto.idempotencyKey ?? null,
        ],
      );

      const postEntry = async (accountId: string, delta: number, shareBps: number | null, role: string | null) => {
        const nextBal = (balanceMap.get(accountId) ?? 0) + delta;
        balanceMap.set(accountId, nextBal);
        await client.query(
          `UPDATE economy_balances SET amount = $1, updated_at = NOW() WHERE account_id = $2 AND currency = $3`,
          [nextBal, accountId, dto.currency],
        );
        const entryId = crypto.randomUUID();
        await client.query(
          `INSERT INTO economy_ledger_entries (id, tx_id, account_id, currency, delta, balance_after, share_bps, role)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [entryId, txId, accountId, dto.currency, delta, nextBal, shareBps, role],
        );
        return { id: entryId, txId, accountId, currency: dto.currency, delta, balanceAfter: nextBal, shareBps, role };
      };

      const entries: LedgerEntryView[] = [];
      entries.push(await postEntry(fromAccountId, -totalAmount, null, 'SOURCE'));
      for (const t of targets) {
        entries.push(await postEntry(t.accountId, t.amount, t.shareBps ?? null, t.role ?? null));
      }

      const deltaSum = entries.reduce((s, e) => s + e.delta, 0);
      if (deltaSum !== 0) {
        throw new BadRequestException(`Double-entry invariant violated: delta sum=${deltaSum}`);
      }

      return {
        id: txId,
        parentTxId: dto.parentTxId ?? null,
        rootTxId,
        treePath,
        kind: dto.kind as LedgerTxKind,
        currency: dto.currency,
        amount: totalAmount,
        towerElement: (dto.towerElement as TowerElement) ?? null,
        taskId: dto.taskId ?? null,
        proposalId: dto.proposalId ?? null,
        lotId: dto.lotId ?? null,
        projectSlug: dto.projectSlug || 'lemon-space',
        workstationUser: dto.workstationUser ?? null,
        issuer: dto.issuer || 'genesis-emitter',
        reason: dto.reason ?? null,
        participants: (dto.participants ?? []) as TxParticipantShare[],
        entries,
        createdAt: new Date().toISOString(),
      };
    });

    this.bus.emit('economy', 'transaction_posted', { tx }, tx.towerElement, tx.projectSlug);
    return tx;
  }

  private mapAccountRow(r: any): EconomyAccountView {
    const rawBalances = (r.balances ?? {}) as Record<string, unknown>;
    const balances: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawBalances)) {
      balances[k] = Number(v ?? 0);
    }
    return {
      id: r.id,
      ownerType: r.owner_type,
      ownerId: r.owner_id,
      displayName: r.display_name,
      towerElement: r.tower_element ?? null,
      workstationUser: r.workstation_user ?? null,
      avatarIcon: r.avatar_icon ?? null,
      roleLabel: r.role_label ?? null,
      balances,
    };
  }

  private mapEntryRow(r: any): LedgerEntryView {
    return {
      id: r.id,
      txId: r.tx_id,
      accountId: r.account_id,
      accountName: r.account_name,
      ownerType: r.owner_type,
      ownerId: r.owner_id,
      currency: r.currency,
      delta: Number(r.delta),
      balanceAfter: Number(r.balance_after),
      shareBps: r.share_bps ?? null,
      role: r.role ?? null,
    };
  }

  private mapTxRow(r: any, entries: LedgerEntryView[]): LedgerTransactionView {
    return {
      id: r.id,
      parentTxId: r.parent_tx_id ?? null,
      rootTxId: r.root_tx_id,
      treePath: r.tree_path_text ?? String(r.tree_path),
      kind: r.kind,
      currency: r.currency,
      amount: Number(r.amount),
      towerElement: r.tower_element ?? null,
      taskId: r.task_id ?? null,
      proposalId: r.proposal_id ?? null,
      lotId: r.lot_id ?? null,
      projectSlug: r.project_slug || 'lemon-space',
      workstationUser: r.workstation_user ?? null,
      issuer: r.issuer || 'genesis-emitter',
      reason: r.reason ?? null,
      participants: Array.isArray(r.participants) ? r.participants : [],
      entries,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    };
  }
}
