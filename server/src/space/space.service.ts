import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  AchievementView,
  buildTransactionForest,
  EconomyOverviewView,
  EconomyRealm,
  SpaceAssetView,
  SpaceLotView,
  SpaceTaskView,
  TasksBoardMigrationReport,
  TowerCardView,
  TowerElement,
} from '@lemon/economy-sdk';
import { DatabaseService } from '../database/database.service';
import { RealmContext } from '../database/realm-context';
import { EconomyBusService } from '../economy/economy-bus.service';
import {
  AttachSpaceAssetDto,
  AwardAchievementDto,
  CreateSpaceLotDto,
  CreateSpaceTaskDto,
  UpdateSpaceTaskStatusDto,
} from '../economy/economy.dto';
import { INITIAL_ACHIEVEMENTS_SEED, TOWER_DEFINITIONS } from '../economy/economy.seed';
import { LedgerService } from '../economy/ledger.service';

const BOUNTY_ID_ADVISORY_LOCK_KEY = 7703020;

const CYRILLIC_TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu',
  я: 'ya',
};

function toBountySlug(input?: string): string {
  const transliterated = (input || '')
    .toLowerCase()
    .split('')
    .map((ch) => CYRILLIC_TRANSLIT[ch] ?? ch)
    .join('');
  return (
    transliterated
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/g, '') || 'task'
  );
}

function computeNextBountyNumber(ids: Iterable<string>): number {
  let maxNum = 0;
  for (const rawId of ids) {
    const match = /^bounty-(\d+)(?:-|$)/i.exec(String(rawId || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

interface SpaceMemoryStore {
  tasks: Map<string, SpaceTaskView>;
  lots: Map<string, SpaceLotView>;
  achievements: Map<string, AchievementView>;
  assets: Map<string, SpaceAssetView>;
  towerOpen: Map<TowerElement, boolean>;
  towerTasksBoard: Map<TowerElement, string>;
}

@Injectable()
export class SpaceService implements OnModuleInit {
  private readonly logger = new Logger(SpaceService.name);
  private readonly memStores: Record<EconomyRealm, SpaceMemoryStore> = {
    live: this.createSeededSpaceStore(),
    sandbox: this.createSeededSpaceStore(),
  };

  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly bus: EconomyBusService,
  ) {}

  private get mem(): SpaceMemoryStore {
    return this.memStores[RealmContext.current()];
  }

  private createSeededSpaceStore(): SpaceMemoryStore {
    const achievements = new Map<string, AchievementView>();
    for (const ach of INITIAL_ACHIEVEMENTS_SEED) {
      achievements.set(ach.id, structuredClone(ach));
    }
    return {
      tasks: new Map<string, SpaceTaskView>(),
      lots: new Map<string, SpaceLotView>(),
      achievements,
      assets: new Map<string, SpaceAssetView>(),
      towerOpen: new Map<TowerElement, boolean>([
        ['GENESIS', true],
        ['EARTH', true],
        ['WATER', true],
        ['FIRE', true],
        ['AIR', true],
      ]),
      towerTasksBoard: new Map<TowerElement, string>(
        TOWER_DEFINITIONS.map((d) => [d.towerElement, d.tasksBoardId]),
      ),
    };
  }

  resetMemoryRealm(realm: EconomyRealm): void {
    this.memStores[realm] = this.createSeededSpaceStore();
  }

  cloneMemoryRealm(from: EconomyRealm, to: EconomyRealm): void {
    const src = this.memStores[from];
    const target: SpaceMemoryStore = {
      tasks: new Map(),
      lots: new Map(),
      achievements: new Map(),
      assets: new Map(),
      towerOpen: new Map(src.towerOpen),
      towerTasksBoard: new Map(src.towerTasksBoard),
    };
    for (const [id, v] of src.tasks.entries()) target.tasks.set(id, structuredClone(v));
    for (const [id, v] of src.lots.entries()) target.lots.set(id, structuredClone(v));
    for (const [id, v] of src.achievements.entries()) target.achievements.set(id, structuredClone(v));
    for (const [id, v] of src.assets.entries()) target.assets.set(id, structuredClone(v));
    this.memStores[to] = target;
  }

  getMemorySpaceCounts(realm: EconomyRealm) {
    const store = this.memStores[realm];
    return {
      tasksCount: store.tasks.size,
      lotsCount: store.lots.size,
      achievementsCount: store.achievements.size,
    };
  }

  async onModuleInit(): Promise<void> {
    if (!this.db.isAvailable) return;
    for (const realm of ['live', 'sandbox'] as EconomyRealm[]) {
      try {
        await RealmContext.run(realm, () => this.seedSpaceInDb());
      } catch (err) {
        this.logger.warn(`Space seed (${realm}) warning: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async seedSpaceInDb(): Promise<void> {
    for (const def of TOWER_DEFINITIONS) {
      await this.db.query(
        `INSERT INTO space_tower_states (tower_element, is_open, tasks_board_id)
         VALUES ($1, TRUE, $2)
         ON CONFLICT (tower_element) DO UPDATE SET
           tasks_board_id = COALESCE(space_tower_states.tasks_board_id, EXCLUDED.tasks_board_id)`,
        [def.towerElement, def.tasksBoardId],
      );
    }
    for (const ach of INITIAL_ACHIEVEMENTS_SEED) {
      await this.db.query(
        `INSERT INTO space_achievements
         (id, title, description, image_url, badge_icon, tower_element, awarded_by, recipient_actor_ids, recipient_names, note_ref, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)
         ON CONFLICT (id) DO NOTHING`,
        [
          ach.id,
          ach.title,
          ach.description,
          ach.imageUrl,
          ach.badgeIcon,
          ach.towerElement,
          ach.awardedBy,
          JSON.stringify(ach.recipientActorIds),
          JSON.stringify(ach.recipientNames),
          ach.noteRef,
          ach.createdAt,
        ],
      );
    }
  }

  async getOverview(): Promise<EconomyOverviewView> {
    const [accounts, recentTransactions, tasks, lots, achievements, assets, towerState] = await Promise.all([
      this.ledger.listAccounts(),
      this.ledger.listTransactions({ limit: 200 }),
      this.listTasks(),
      this.listLots(),
      this.listAchievements(),
      this.listAssets(),
      this.getTowerStateMaps(),
    ]);

    const transactionForest = buildTransactionForest(recentTransactions);

    const towers: TowerCardView[] = TOWER_DEFINITIONS.map((def) => {
      const bal = this.ledger.computeTowerBalances(accounts, def.towerElement);
      const towerTxs = recentTransactions.filter((t) => t.towerElement === def.towerElement);
      return {
        towerElement: def.towerElement,
        title: def.title,
        subtitle: def.subtitle,
        isOpen: towerState.openMap.get(def.towerElement) ?? true,
        tasksBoardId: towerState.tasksBoardMap.get(def.towerElement) ?? def.tasksBoardId,
        timelinesBoardId: def.timelinesBoardId,
        towerAccount: bal.towerAccount,
        memberAccounts: bal.memberAccounts,
        ownBalances: bal.ownBalances,
        membersBalances: bal.membersBalances,
        totalBalances: bal.totalBalances,
        tasks: tasks.filter((t) =>
          def.towerElement === 'GENESIS' ? true : t.towerElement === def.towerElement,
        ),
        lots: lots.filter((l) => l.towerElement === def.towerElement),
        achievements: achievements.filter(
          (a) =>
            a.towerElement === def.towerElement ||
            a.recipientActorIds.some((id) => bal.memberAccounts.some((m) => m.ownerId === id)),
        ),
        assets: assets.filter((as) => as.towerElement === def.towerElement),
        transactionsTree: buildTransactionForest(towerTxs),
        recentTransactionsCount: towerTxs.length,
      };
    });

    const totalsByCurrency: Record<string, number> = {};
    for (const acc of accounts) {
      if (acc.ownerType === 'SYSTEM') continue;
      for (const [cur, amt] of Object.entries(acc.balances)) {
        totalsByCurrency[cur] = (totalsByCurrency[cur] ?? 0) + Number(amt || 0);
      }
    }

    const workstationStats: Record<string, { txCount: number; totalsByCurrency: Record<string, number> }> = {};
    for (const tx of recentTransactions) {
      const pc = tx.workstationUser || 'ПК-1';
      const bucket = (workstationStats[pc] ??= { txCount: 0, totalsByCurrency: {} });
      bucket.txCount += 1;
      bucket.totalsByCurrency[tx.currency] = (bucket.totalsByCurrency[tx.currency] ?? 0) + tx.amount;
    }

    return {
      towers,
      accounts,
      recentTransactions,
      transactionForest,
      achievements,
      workstationStats,
      totalsByCurrency,
    };
  }

  async getTowerCard(towerElement: TowerElement): Promise<TowerCardView> {
    const overview = await this.getOverview();
    const card = overview.towers.find((t) => t.towerElement === towerElement);
    if (!card) throw new NotFoundException(`Tower ${towerElement} not found`);
    return card;
  }

  async listTasks(filter?: { towerElement?: string; status?: string }): Promise<SpaceTaskView[]> {
    if (!this.db.isAvailable) {
      return Array.from(this.mem.tasks.values())
        .filter((t) => {
          if (filter?.towerElement && t.towerElement !== filter.towerElement) return false;
          if (filter?.status && t.status !== filter.status) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.towerElement) {
      params.push(filter.towerElement);
      where.push(`tower_element = $${params.length}`);
    }
    if (filter?.status) {
      params.push(filter.status);
      where.push(`status = $${params.length}`);
    }
    const res = await this.db.query(
      `SELECT * FROM space_tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map((r) => this.mapTaskRow(r));
  }

  async getNextBountyId(titleOrSlug?: string): Promise<{ nextNumber: number; id: string }> {
    const slug = toBountySlug(titleOrSlug);
    if (!this.db.isAvailable) {
      const nextNumber = computeNextBountyNumber(this.mem.tasks.keys());
      return { nextNumber, id: `bounty-${nextNumber}-${slug}` };
    }
    const res = await this.db.query<{ id: string }>(`SELECT id FROM space_tasks`);
    const nextNumber = computeNextBountyNumber(res.rows.map((r) => r.id));
    return { nextNumber, id: `bounty-${nextNumber}-${slug}` };
  }

  async upsertTask(dto: CreateSpaceTaskDto): Promise<SpaceTaskView> {
    const explicitId = dto.id?.trim();
    const now = new Date().toISOString();
    const normalizedRewards = Array.isArray(dto.rewards)
      ? dto.rewards
          .map((r) => ({
            currency: r.currency,
            amount: Math.max(0, Math.floor(Number(r.amount ?? 0))),
          }))
          .filter((r) => r.amount > 0)
      : [];
    const primaryReward = normalizedRewards[0];
    const rewardAmount =
      dto.rewardAmount !== undefined
        ? Math.max(0, Math.floor(Number(dto.rewardAmount)))
        : (primaryReward?.amount ?? 0);
    const currency = dto.currency || primaryReward?.currency || 'AP';
    const rewards =
      normalizedRewards.length > 0
        ? normalizedRewards
        : rewardAmount > 0
          ? [{ currency, amount: rewardAmount }]
          : [];
    const steps = (dto.steps ?? []).map((s, i) => ({
      stepId: s.stepId || `step-${i + 1}`,
      title: s.title,
      status: s.status || 'PENDING',
      assigneeActorId: s.assigneeActorId ?? null,
    }));

    const buildTask = (id: string): SpaceTaskView => ({
      id,
      title: dto.title,
      description: dto.description ?? null,
      towerElement: (dto.towerElement as TowerElement) ?? 'GENESIS',
      issuer: 'genesis-emitter',
      rewardAmount,
      currency,
      rewards,
      status: dto.status ?? 'OPEN',
      assigneeActorId: dto.assigneeActorId ?? null,
      participants: dto.participants ?? [],
      steps,
      retainedByEmitter: true,
      projectSlug: dto.projectSlug || 'lemon-space',
      sourceBoardId: dto.sourceBoardId ?? null,
      sourceNoteId: dto.sourceNoteId ?? null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });

    let task: SpaceTaskView;
    if (!this.db.isAvailable) {
      const id = explicitId || (await this.getNextBountyId(dto.title)).id;
      task = buildTask(id);
      this.mem.tasks.set(id, task);
    } else {
      task = await this.db.withTransaction(async (client) => {
        let resolvedId = explicitId;
        if (!resolvedId) {
          await client.query(`SELECT pg_advisory_xact_lock($1)`, [BOUNTY_ID_ADVISORY_LOCK_KEY]);
          const idRes = await client.query<{ id: string }>(`SELECT id FROM space_tasks`);
          const nextNumber = computeNextBountyNumber(idRes.rows.map((r) => r.id));
          resolvedId = `bounty-${nextNumber}-${toBountySlug(dto.title)}`;
        }
        const nextTask = buildTask(resolvedId);
        await client.query(
          `INSERT INTO space_tasks
           (id, title, description, tower_element, issuer, reward_amount, currency, rewards, status, assignee_actor_id, participants, steps, retained_by_emitter, project_slug, source_board_id, source_note_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11::jsonb, $12::jsonb, TRUE, $13, $14, $15)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             description = COALESCE(EXCLUDED.description, space_tasks.description),
             tower_element = COALESCE(EXCLUDED.tower_element, space_tasks.tower_element),
             reward_amount = EXCLUDED.reward_amount,
             currency = EXCLUDED.currency,
             rewards = EXCLUDED.rewards,
             assignee_actor_id = COALESCE(EXCLUDED.assignee_actor_id, space_tasks.assignee_actor_id),
             participants = EXCLUDED.participants,
             steps = EXCLUDED.steps,
             source_board_id = COALESCE(EXCLUDED.source_board_id, space_tasks.source_board_id),
             source_note_id = COALESCE(EXCLUDED.source_note_id, space_tasks.source_note_id),
             updated_at = NOW()`,
          [
            nextTask.id,
            nextTask.title,
            nextTask.description,
            nextTask.towerElement,
            nextTask.issuer,
            nextTask.rewardAmount,
            nextTask.currency,
            JSON.stringify(nextTask.rewards),
            nextTask.status,
            nextTask.assigneeActorId,
            JSON.stringify(nextTask.participants),
            JSON.stringify(nextTask.steps),
            nextTask.projectSlug,
            nextTask.sourceBoardId,
            nextTask.sourceNoteId,
          ],
        );
        return nextTask;
      });
    }

    this.bus.emit('space', 'task_created', { task }, task.towerElement, task.projectSlug);
    return task;
  }

  async updateTaskStatus(id: string, dto: UpdateSpaceTaskStatusDto): Promise<SpaceTaskView> {
    const tasks = await this.listTasks();
    const existing = tasks.find((t) => t.id === id);
    if (!existing) throw new NotFoundException(`SpaceTask ${id} not found`);

    const completedAt = dto.status === 'COMPLETED' ? new Date().toISOString() : null;
    if (!this.db.isAvailable) {
      const next: SpaceTaskView = {
        ...existing,
        status: dto.status,
        towerElement: (dto.towerElement as TowerElement) ?? existing.towerElement,
        assigneeActorId: dto.assigneeActorId ?? existing.assigneeActorId,
        completedAt,
        updatedAt: new Date().toISOString(),
      };
      this.mem.tasks.set(id, next);
      this.bus.emit('space', 'task_updated', { task: next }, next.towerElement, next.projectSlug);
      return next;
    }

    const res = await this.db.query(
      `UPDATE space_tasks
       SET status = $2,
           tower_element = COALESCE($3, tower_element),
           assignee_actor_id = COALESCE($4, assignee_actor_id),
           completed_at = COALESCE($5::timestamptz, completed_at),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, dto.status, dto.towerElement ?? null, dto.assigneeActorId ?? null, completedAt],
    );
    const updated = this.mapTaskRow(res.rows[0]);
    this.bus.emit('space', 'task_updated', { task: updated }, updated.towerElement, updated.projectSlug);
    return updated;
  }

  async listLots(towerElement?: string): Promise<SpaceLotView[]> {
    if (!this.db.isAvailable) {
      return Array.from(this.mem.lots.values()).filter((l) => !towerElement || l.towerElement === towerElement);
    }
    const res = towerElement
      ? await this.db.query(`SELECT * FROM space_lots WHERE tower_element = $1 ORDER BY created_at DESC`, [towerElement])
      : await this.db.query(`SELECT * FROM space_lots ORDER BY created_at DESC`);
    return res.rows.map((r) => this.mapLotRow(r));
  }

  async createLot(dto: CreateSpaceLotDto): Promise<SpaceLotView> {
    const id = `lot-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const lot: SpaceLotView = {
      id,
      towerElement: dto.towerElement,
      ownerActorId: dto.ownerActorId ?? null,
      title: dto.title,
      description: dto.description ?? null,
      kind: dto.kind || 'SERVICE',
      priceAmount: Math.max(0, Math.floor(Number(dto.priceAmount))),
      currency: dto.currency || 'AP',
      status: 'OPEN',
      createdAt: now,
      updatedAt: now,
    };

    if (!this.db.isAvailable) {
      this.mem.lots.set(id, lot);
    } else {
      await this.db.query(
        `INSERT INTO space_lots (id, tower_element, owner_actor_id, title, description, kind, price_amount, currency, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [lot.id, lot.towerElement, lot.ownerActorId, lot.title, lot.description, lot.kind, lot.priceAmount, lot.currency, lot.status],
      );
    }

    this.bus.emit('space', 'lot_published', { lot }, lot.towerElement);
    return lot;
  }

  async listAchievements(): Promise<AchievementView[]> {
    if (!this.db.isAvailable) {
      return Array.from(this.mem.achievements.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const res = await this.db.query(`SELECT * FROM space_achievements ORDER BY created_at DESC`);
    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      imageUrl: r.image_url,
      badgeIcon: r.badge_icon ?? null,
      towerElement: r.tower_element ?? null,
      awardedBy: r.awarded_by || 'ThinkPad Hero',
      recipientActorIds: Array.isArray(r.recipient_actor_ids) ? r.recipient_actor_ids : [],
      recipientNames: Array.isArray(r.recipient_names) ? r.recipient_names : [],
      noteRef: r.note_ref ?? null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async awardAchievement(dto: AwardAchievementDto): Promise<AchievementView> {
    const id = `ach-${crypto.randomUUID().slice(0, 10)}`;
    const accounts = await this.ledger.listAccounts({ ownerType: 'CHARACTER' });
    const nameMap = new Map(accounts.map((a) => [a.ownerId, a.displayName]));
    const recipientNames =
      dto.recipientNames && dto.recipientNames.length > 0
        ? dto.recipientNames
        : dto.recipientActorIds.map((aid) => nameMap.get(aid) ?? aid);

    const ach: AchievementView = {
      id,
      title: dto.title.trim(),
      description: dto.description.trim(),
      imageUrl: dto.imageUrl.trim(),
      badgeIcon: dto.badgeIcon ?? '🏆',
      towerElement: (dto.towerElement as TowerElement) ?? null,
      awardedBy: dto.awardedBy?.trim() || 'ThinkPad Hero',
      recipientActorIds: dto.recipientActorIds,
      recipientNames,
      noteRef: dto.noteRef ?? null,
      createdAt: new Date().toISOString(),
    };

    if (!this.db.isAvailable) {
      this.mem.achievements.set(id, ach);
    } else {
      await this.db.query(
        `INSERT INTO space_achievements
         (id, title, description, image_url, badge_icon, tower_element, awarded_by, recipient_actor_ids, recipient_names, note_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)`,
        [
          ach.id,
          ach.title,
          ach.description,
          ach.imageUrl,
          ach.badgeIcon,
          ach.towerElement,
          ach.awardedBy,
          JSON.stringify(ach.recipientActorIds),
          JSON.stringify(ach.recipientNames),
          ach.noteRef,
        ],
      );
    }

    this.bus.emit('space', 'achievement_awarded', { achievement: ach }, ach.towerElement);
    return ach;
  }

  async listAssets(towerElement?: string): Promise<SpaceAssetView[]> {
    if (!this.db.isAvailable) {
      return Array.from(this.mem.assets.values()).filter((a) => !towerElement || a.towerElement === towerElement);
    }
    const res = towerElement
      ? await this.db.query(`SELECT * FROM space_tower_assets WHERE tower_element = $1 ORDER BY created_at DESC`, [towerElement])
      : await this.db.query(`SELECT * FROM space_tower_assets ORDER BY created_at DESC`);
    return res.rows.map((r) => ({
      id: r.id,
      towerElement: r.tower_element,
      title: r.title,
      description: r.description ?? null,
      kind: r.kind,
      mediaUrl: r.media_url,
      thumbnailUrl: r.thumbnail_url ?? null,
      actorId: r.actor_id ?? null,
      tags: Array.isArray(r.tags) ? r.tags : [],
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async attachAsset(dto: AttachSpaceAssetDto): Promise<SpaceAssetView> {
    const id = `asset-${crypto.randomUUID().slice(0, 10)}`;
    const asset: SpaceAssetView = {
      id,
      towerElement: dto.towerElement,
      title: dto.title.trim(),
      description: dto.description ?? null,
      kind: dto.kind || 'IMAGE',
      mediaUrl: dto.mediaUrl.trim(),
      thumbnailUrl: dto.thumbnailUrl ?? null,
      actorId: dto.actorId ?? null,
      tags: dto.tags ?? [],
      createdAt: new Date().toISOString(),
    };

    if (!this.db.isAvailable) {
      this.mem.assets.set(id, asset);
    } else {
      await this.db.query(
        `INSERT INTO space_tower_assets (id, tower_element, title, description, kind, media_url, thumbnail_url, actor_id, tags)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          asset.id,
          asset.towerElement,
          asset.title,
          asset.description,
          asset.kind,
          asset.mediaUrl,
          asset.thumbnailUrl,
          asset.actorId,
          JSON.stringify(asset.tags),
        ],
      );
    }

    this.bus.emit('space', 'asset_attached', { asset }, asset.towerElement);
    return asset;
  }

  async attachTowerBoard(towerElement: TowerElement, tasksBoardId: string): Promise<TowerCardView> {
    const normalized = String(towerElement || '').trim().toUpperCase() as TowerElement;
    const def = TOWER_DEFINITIONS.find((d) => d.towerElement === normalized);
    if (!def) throw new NotFoundException(`Tower ${towerElement} not found`);
    const cleanBoardId = tasksBoardId.trim() || def.tasksBoardId;

    if (!this.db.isAvailable) {
      this.mem.towerTasksBoard.set(normalized, cleanBoardId);
    } else {
      await this.db.query(
        `INSERT INTO space_tower_states (tower_element, is_open, tasks_board_id)
         VALUES ($1, TRUE, $2)
         ON CONFLICT (tower_element) DO UPDATE SET
           tasks_board_id = EXCLUDED.tasks_board_id,
           updated_at = NOW()`,
        [normalized, cleanBoardId],
      );
    }

    this.bus.emit('space', 'tower_board_attached', { towerElement: normalized, tasksBoardId: cleanBoardId }, normalized);
    return this.getTowerCard(normalized);
  }

  async migrateTasksToBoards(
    tasksApiUrl = process.env.LEMON_TASKS_API_URL || 'http://127.0.0.1:3030/api',
  ): Promise<TasksBoardMigrationReport> {
    const cleanBase = tasksApiUrl.replace(/\/+$/, '');
    const tasks = await this.listTasks();
    const res = await fetch(`${cleanBase}/boards/migrate/economy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tasks }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Failed to migrate tasks to lemon-tasks (${res.status}): ${body}`);
    }
    return (await res.json()) as TasksBoardMigrationReport;
  }

  private async getTowerStateMaps(): Promise<{
    openMap: Map<TowerElement, boolean>;
    tasksBoardMap: Map<TowerElement, string>;
  }> {
    const openMap = new Map<TowerElement, boolean>(this.mem.towerOpen);
    const tasksBoardMap = new Map<TowerElement, string>(this.mem.towerTasksBoard);
    if (!this.db.isAvailable) {
      return { openMap, tasksBoardMap };
    }
    const res = await this.db.query(`SELECT tower_element, is_open, tasks_board_id FROM space_tower_states`);
    for (const r of res.rows) {
      const el = r.tower_element as TowerElement;
      openMap.set(el, Boolean(r.is_open));
      if (typeof r.tasks_board_id === 'string' && r.tasks_board_id.trim()) {
        tasksBoardMap.set(el, r.tasks_board_id.trim());
      }
    }
    return { openMap, tasksBoardMap };
  }

  private mapTaskRow(r: any): SpaceTaskView {
    return {
      id: r.id,
      title: r.title,
      description: r.description ?? null,
      towerElement: r.tower_element ?? null,
      issuer: r.issuer || 'genesis-emitter',
      rewardAmount: Number(r.reward_amount ?? 0),
      currency: r.currency || 'AP',
      rewards: Array.isArray(r.rewards) ? r.rewards : [],
      status: r.status,
      assigneeActorId: r.assignee_actor_id ?? null,
      participants: Array.isArray(r.participants) ? r.participants : [],
      steps: Array.isArray(r.steps) ? r.steps : [],
      retainedByEmitter: Boolean(r.retained_by_emitter),
      projectSlug: r.project_slug || 'lemon-space',
      sourceBoardId: r.source_board_id ?? null,
      sourceNoteId: r.source_note_id ?? null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
      completedAt: r.completed_at ? (r.completed_at instanceof Date ? r.completed_at.toISOString() : String(r.completed_at)) : null,
    };
  }

  private mapLotRow(r: any): SpaceLotView {
    return {
      id: r.id,
      towerElement: r.tower_element,
      ownerActorId: r.owner_actor_id ?? null,
      title: r.title,
      description: r.description ?? null,
      kind: r.kind,
      priceAmount: Number(r.price_amount ?? 0),
      currency: r.currency || 'AP',
      status: r.status,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  }
}
