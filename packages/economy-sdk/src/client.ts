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
  TasksBoardMigrationReport,
  TowerCardView,
  TowerElement,
} from './types';

export class LemonEconomyClient {
  constructor(
    private readonly baseUrl: string,
    private readonly realm: EconomyRealm = 'live',
  ) {}

  withRealm(realm: EconomyRealm): LemonEconomyClient {
    return new LemonEconomyClient(this.baseUrl, realm);
  }

  private url(path: string): string {
    const clean = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    const sep = clean.includes('?') ? '&' : '?';
    return `${clean}${sep}realm=${this.realm}`;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.url(path), {
      headers: {
        'Content-Type': 'application/json',
        'x-economy-realm': this.realm,
        ...(init?.headers ?? {}),
      },
      ...init,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as any)?.message || `HTTP ${res.status}`);
    }
    return data as T;
  }

  getOverview(): Promise<EconomyOverviewView> {
    return this.request('/economy/overview');
  }

  getTowerCard(tower: TowerElement): Promise<TowerCardView> {
    return this.request(`/space/towers/${encodeURIComponent(tower)}`);
  }

  attachTowerBoard(tower: TowerElement, tasksBoardId: string): Promise<TowerCardView> {
    return this.request(`/space/towers/${encodeURIComponent(tower)}/board`, {
      method: 'PATCH',
      body: JSON.stringify({ tasksBoardId }),
    });
  }

  migrateToTasksBoards(tasksApiUrl?: string): Promise<TasksBoardMigrationReport> {
    return this.request('/space/migrate/tasks-boards', {
      method: 'POST',
      body: JSON.stringify(tasksApiUrl ? { tasksApiUrl } : {}),
    });
  }

  createTransaction(body: Record<string, unknown>): Promise<LedgerTransactionView> {
    return this.request('/economy/transactions', { method: 'POST', body: JSON.stringify(body) });
  }

  createTask(body: Record<string, unknown>): Promise<SpaceTaskView> {
    return this.request('/space/tasks', { method: 'POST', body: JSON.stringify(body) });
  }

  createLot(body: Record<string, unknown>): Promise<SpaceLotView> {
    return this.request('/space/lots', { method: 'POST', body: JSON.stringify(body) });
  }

  awardAchievement(body: Record<string, unknown>): Promise<AchievementView> {
    return this.request('/space/achievements', { method: 'POST', body: JSON.stringify(body) });
  }

  attachAsset(body: Record<string, unknown>): Promise<SpaceAssetView> {
    return this.request('/space/assets', { method: 'POST', body: JSON.stringify(body) });
  }

  getSandboxStatus(): Promise<SandboxStatusView> {
    return this.request('/economy/sandbox/status');
  }

  cloneLiveToSandbox(copyHistory = false): Promise<SandboxStatusView> {
    return this.request('/economy/sandbox/clone', {
      method: 'POST',
      body: JSON.stringify({ copyHistory }),
    });
  }

  resetSandbox(cloneFromLive = false): Promise<SandboxStatusView> {
    return this.request('/economy/sandbox/reset', {
      method: 'POST',
      body: JSON.stringify({ cloneFromLive }),
    });
  }

  simulateSandbox(scenario = 'full'): Promise<SandboxSimulationReport> {
    return this.request('/economy/sandbox/simulate', {
      method: 'POST',
      body: JSON.stringify({ scenario }),
    });
  }
}
