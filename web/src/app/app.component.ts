import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { EconomyRealm, TowerElement } from '@lemon/economy-sdk';
import {
  EconomyAchievementsWallComponent,
  EconomyTowerCardComponent,
  EconomyTransactionTreeComponent,
} from '@lemon/economy-ui';
import { TaskReorderItem, TaskView } from '@lemon/tasks-sdk';
import { EconomyActionModalComponent, ModalKind } from './components/action-modal/economy-action-modal.component';
import { SandboxPanelComponent } from './components/sandbox-panel/sandbox-panel.component';
import { EconomyApiService } from './services/economy-api.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    EconomyTowerCardComponent,
    EconomyTransactionTreeComponent,
    EconomyAchievementsWallComponent,
    EconomyActionModalComponent,
    SandboxPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit, OnDestroy {
  protected readonly api = inject(EconomyApiService);

  readonly viewMode = signal<'CANVAS' | 'TREE' | 'ACHIEVEMENTS' | 'SANDBOX'>('CANVAS');
  readonly activeModal = signal<{ kind: ModalKind; tower: TowerElement; status?: string } | null>(null);
  readonly statusMessage = signal<string | null>(null);
  readonly tasksWebUrl =
    typeof window !== 'undefined' && window.location?.hostname
      ? `http://${window.location.hostname}:4230`
      : 'http://localhost:4230';

  readonly currencyEntries = computed(() => {
    const totals = this.api.overview()?.totalsByCurrency ?? {};
    return Object.entries(totals).filter(([, v]) => Number(v) !== 0);
  });

  ngOnInit(): void {
    void this.api.loadAll().then(() => this.api.loadTowerBoards());
    void this.api.loadCompactTimelines();
    this.api.connectStream();
  }

  ngOnDestroy(): void {
    this.api.disconnectStream();
  }

  async switchRealm(realm: EconomyRealm): Promise<void> {
    await this.api.switchRealm(realm);
    this.statusMessage.set(
      realm === 'sandbox'
        ? 'Активен контур SANDBOX (изолированная схема БД `sandbox`, без NATS)'
        : 'Активен боевой контур LIVE',
    );
  }

  openModal(kind: ModalKind, tower: TowerElement = 'GENESIS', status?: string): void {
    this.activeModal.set({ kind, tower, status });
  }

  closeModal(): void {
    this.activeModal.set(null);
  }

  async handleModalSubmit(event: { kind: ModalKind; payload: Record<string, unknown> }): Promise<void> {
    const currentModal = this.activeModal();
    if (event.kind === 'TX') await this.api.recordTransaction(event.payload);
    if (event.kind === 'TASK') {
      const targetTower = ((event.payload['towerElement'] as TowerElement) || currentModal?.tower || 'GENESIS');
      await this.api.createTask(event.payload);
      await this.api.createTowerBoardTask(targetTower, event.payload, currentModal?.status || 'TODO').catch(() => {});
    }
    if (event.kind === 'LOT') await this.api.createLot(event.payload);
    if (event.kind === 'ACHIEVEMENT') await this.api.awardAchievement(event.payload);
    if (event.kind === 'ASSET') await this.api.attachAsset(event.payload);
    this.activeModal.set(null);
    this.statusMessage.set(`Операция выполнена в контуре ${this.api.activeRealm().toUpperCase()}`);
  }

  async handleTaskMoved(event: { boardId: string; taskId: string; status: string }): Promise<void> {
    await this.api.moveTowerTask(event.boardId, event.taskId, event.status);
  }

  async handleTasksReordered(event: { boardId: string; items: TaskReorderItem[] }): Promise<void> {
    await this.api.reorderTowerTasks(event.boardId, event.items);
  }

  async handleTodoToggled(event: { boardId: string; taskId: string; todoId: string }): Promise<void> {
    await this.api.toggleTowerTaskTodo(event.taskId, event.todoId);
  }

  handleBoardTaskSelected(event: { boardId: string; task: TaskView }): void {
    if (typeof window !== 'undefined') {
      const url = `${this.tasksWebUrl}/boards/${encodeURIComponent(event.boardId)}/tasks/${encodeURIComponent(event.task.key || event.task.id)}`;
      window.open(url, '_blank', 'noopener');
    }
  }

  async runTasksMigration(): Promise<void> {
    const res = await this.api.migrateSpaceTasksToBoards();
    this.statusMessage.set(
      `Миграция в доски Lemon Tasks: проверено=${res.tasksScanned}, перенесено=${res.tasksMigrated}, пропущено=${res.tasksSkipped}`,
    );
  }

  async handlePurchaseLot(lotId: string): Promise<void> {
    await this.api.purchaseLot(lotId, 'acc:emitter');
    this.statusMessage.set(`Лот ${lotId} приобретён через Double-Entry Ledger (${this.api.activeRealm()})`);
  }

  async runShardMigration(): Promise<void> {
    const res = (await this.api.migrateFromSpaceShard()) as any;
    this.statusMessage.set(
      `Импорт из space-shard (${this.api.activeRealm()}): потоков=${res.flowsScanned ?? 0}, транзакций=${res.transactionsImported ?? 0}, задач=${res.tasksImported ?? 0}`,
    );
  }

  async cloneToSandbox(copyHistory = false): Promise<void> {
    const st = await this.api.cloneLiveToSandbox(copyHistory);
    this.statusMessage.set(
      `Слепок Live скопирован в Sandbox: счетов=${st.accountsCount}, задач=${st.tasksCount}, лотов=${st.lotsCount}`,
    );
  }

  async resetSandbox(): Promise<void> {
    await this.api.resetSandbox(false);
    this.statusMessage.set('Песочница Sandbox очищена в чистый вакуум');
  }

  async simulateSandbox(
    scenario: 'full' | 'split_rounding' | 'escrow_and_lot' | 'overdraft_guard' = 'full',
  ): Promise<void> {
    const report = await this.api.simulateSandbox(scenario);
    this.statusMessage.set(
      `Симуляция ${report.scenario} завершена: транзакций=${report.createdTransactionIds.length}, проверок защиты=${report.negativeChecksPassed.length}, zeroSumOk=${report.status.zeroSumOk}`,
    );
  }
}
