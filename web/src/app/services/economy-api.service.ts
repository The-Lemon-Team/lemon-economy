import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import {
  AchievementView,
  EconomyOverviewView,
  EconomyRealm,
  LedgerTransactionView,
  SandboxSimulationReport,
  SandboxStatusView,
  SpaceAssetView,
  SpaceLotView,
  SpaceTaskView,
  TowerElement,
  TransactionTreeNode,
} from '@lemon/economy-sdk';
import { CompactTimelineNote } from '@lemon/economy-ui';
import { firstValueFrom } from 'rxjs';

const TOWER_BOARDS: Record<TowerElement, string> = {
  GENESIS: 'board-lemon-space',
  EARTH: 'board-tower-earth',
  WATER: 'board-tower-water',
  FIRE: 'board-tower-fire',
  AIR: 'board-tower-air',
};

@Injectable({ providedIn: 'root' })
export class EconomyApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = '/api';

  readonly activeRealm = signal<EconomyRealm>('live');
  readonly overview = signal<EconomyOverviewView | null>(null);
  readonly sandboxStatus = signal<SandboxStatusView | null>(null);
  readonly lastSimulation = signal<SandboxSimulationReport | null>(null);
  readonly liveTree = signal<TransactionTreeNode[]>([]);
  readonly sandboxTree = signal<TransactionTreeNode[]>([]);
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly sseConnected = signal<boolean>(false);
  readonly towerNotes = signal<Record<TowerElement, CompactTimelineNote[]>>({
    GENESIS: [],
    EARTH: [],
    WATER: [],
    FIRE: [],
    AIR: [],
  });

  private sse: EventSource | null = null;

  private realmUrl(path: string, realm: EconomyRealm = this.activeRealm()): string {
    const clean = `${this.apiBase}${path}`;
    const sep = clean.includes('?') ? '&' : '?';
    return `${clean}${sep}realm=${realm}`;
  }

  async switchRealm(realm: EconomyRealm): Promise<void> {
    if (this.activeRealm() === realm) return;
    this.activeRealm.set(realm);
    this.disconnectStream();
    this.connectStream();
    await this.loadAll();
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [data, status, liveTree, sandboxTree] = await Promise.all([
        firstValueFrom(this.http.get<EconomyOverviewView>(this.realmUrl('/economy/overview'))),
        firstValueFrom(this.http.get<SandboxStatusView>(`${this.apiBase}/economy/sandbox/status`)).catch(() => null),
        firstValueFrom(this.http.get<TransactionTreeNode[]>(this.realmUrl('/economy/transactions/tree', 'live'))).catch(
          () => [],
        ),
        firstValueFrom(this.http.get<TransactionTreeNode[]>(this.realmUrl('/economy/transactions/tree', 'sandbox'))).catch(
          () => [],
        ),
      ]);
      this.overview.set(data);
      if (status) this.sandboxStatus.set(status);
      this.liveTree.set(liveTree);
      this.sandboxTree.set(sandboxTree);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Ошибка загрузки экономики');
    } finally {
      this.loading.set(false);
    }
  }

  async loadCompactTimelines(timelinesBase?: string): Promise<void> {
    const resolvedBase =
      timelinesBase ||
      (typeof window !== 'undefined' ? window.localStorage.getItem('lemon_timelines_api') : null) ||
      'http://localhost:3010/api';
    const entries = Object.entries(TOWER_BOARDS) as Array<[TowerElement, string]>;
    const next: Record<TowerElement, CompactTimelineNote[]> = {
      GENESIS: [],
      EARTH: [],
      WATER: [],
      FIRE: [],
      AIR: [],
    };
    await Promise.all(
      entries.map(async ([tower, boardId]) => {
        try {
          const notes = await firstValueFrom(
            this.http.get<any[]>(`${resolvedBase}/timelines/notes?boardId=${boardId}&limit=8`),
          );
          next[tower] = (notes || []).map((n) => ({
            id: n.id,
            title: n.title,
            actorName: n.actorName,
            dateKey: n.dateKey,
            time: n.time,
          }));
        } catch {
          next[tower] = [];
        }
      }),
    );
    this.towerNotes.set(next);
  }

  connectStream(): void {
    if (this.sse || typeof EventSource === 'undefined') return;
    this.sse = new EventSource(this.realmUrl('/economy/stream'));
    this.sse.onopen = () => this.sseConnected.set(true);
    this.sse.onerror = () => this.sseConnected.set(false);
    const refresh = () => {
      void this.loadAll();
    };
    this.sse.addEventListener('economy.transaction_posted', refresh);
    this.sse.addEventListener('economy.sandbox_cloned', refresh);
    this.sse.addEventListener('economy.sandbox_reset', refresh);
    this.sse.addEventListener('space.task_created', refresh);
    this.sse.addEventListener('space.task_updated', refresh);
    this.sse.addEventListener('space.lot_published', refresh);
    this.sse.addEventListener('space.achievement_awarded', refresh);
    this.sse.addEventListener('space.asset_attached', refresh);
  }

  disconnectStream(): void {
    if (this.sse) {
      this.sse.close();
      this.sse = null;
      this.sseConnected.set(false);
    }
  }

  async recordTransaction(body: Record<string, unknown>): Promise<LedgerTransactionView> {
    const tx = await firstValueFrom(
      this.http.post<LedgerTransactionView>(this.realmUrl('/economy/transactions'), body),
    );
    await this.loadAll();
    return tx;
  }

  async createTask(body: Record<string, unknown>): Promise<SpaceTaskView> {
    const t = await firstValueFrom(this.http.post<SpaceTaskView>(this.realmUrl('/space/tasks'), body));
    await this.loadAll();
    return t;
  }

  async createLot(body: Record<string, unknown>): Promise<SpaceLotView> {
    const l = await firstValueFrom(this.http.post<SpaceLotView>(this.realmUrl('/space/lots'), body));
    await this.loadAll();
    return l;
  }

  async purchaseLot(lotId: string, buyerAccountId: string): Promise<void> {
    await firstValueFrom(
      this.http.post(this.realmUrl(`/space/lots/${encodeURIComponent(lotId)}/purchase`), { buyerAccountId }),
    );
    await this.loadAll();
  }

  async awardAchievement(body: Record<string, unknown>): Promise<AchievementView> {
    const a = await firstValueFrom(
      this.http.post<AchievementView>(this.realmUrl('/space/achievements'), body),
    );
    await this.loadAll();
    return a;
  }

  async attachAsset(body: Record<string, unknown>): Promise<SpaceAssetView> {
    const asset = await firstValueFrom(
      this.http.post<SpaceAssetView>(this.realmUrl('/space/assets'), body),
    );
    await this.loadAll();
    return asset;
  }

  async migrateFromSpaceShard(): Promise<unknown> {
    const res = await firstValueFrom(this.http.post(this.realmUrl('/economy/migrate/space-shard'), {}));
    await this.loadAll();
    return res;
  }

  async cloneLiveToSandbox(copyHistory = false): Promise<SandboxStatusView> {
    const status = await firstValueFrom(
      this.http.post<SandboxStatusView>(`${this.apiBase}/economy/sandbox/clone`, { copyHistory }),
    );
    this.sandboxStatus.set(status);
    await this.loadAll();
    return status;
  }

  async resetSandbox(cloneFromLive = false): Promise<SandboxStatusView> {
    const status = await firstValueFrom(
      this.http.post<SandboxStatusView>(`${this.apiBase}/economy/sandbox/reset`, { cloneFromLive }),
    );
    this.sandboxStatus.set(status);
    this.lastSimulation.set(null);
    await this.loadAll();
    return status;
  }

  async simulateSandbox(
    scenario: 'full' | 'split_rounding' | 'escrow_and_lot' | 'overdraft_guard' = 'full',
  ): Promise<SandboxSimulationReport> {
    const report = await firstValueFrom(
      this.http.post<SandboxSimulationReport>(`${this.apiBase}/economy/sandbox/simulate`, { scenario }),
    );
    this.lastSimulation.set(report);
    this.sandboxStatus.set(report.status);
    await this.loadAll();
    return report;
  }
}
