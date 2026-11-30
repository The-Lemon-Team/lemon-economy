import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { EconomyRealm, TowerElement } from '@lemon/economy-sdk';
import {
  EconomyAchievementsWallComponent,
  EconomyTowerCardComponent,
  EconomyTransactionTreeComponent,
} from '@lemon/economy-ui';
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
  readonly activeModal = signal<{ kind: ModalKind; tower: TowerElement } | null>(null);
  readonly statusMessage = signal<string | null>(null);

  readonly currencyEntries = computed(() => {
    const totals = this.api.overview()?.totalsByCurrency ?? {};
    return Object.entries(totals).filter(([, v]) => Number(v) !== 0);
  });

  ngOnInit(): void {
    void this.api.loadAll();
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

  openModal(kind: ModalKind, tower: TowerElement = 'GENESIS'): void {
    this.activeModal.set({ kind, tower });
  }

  closeModal(): void {
    this.activeModal.set(null);
  }

  async handleModalSubmit(event: { kind: ModalKind; payload: Record<string, unknown> }): Promise<void> {
    if (event.kind === 'TX') await this.api.recordTransaction(event.payload);
    if (event.kind === 'TASK') await this.api.createTask(event.payload);
    if (event.kind === 'LOT') await this.api.createLot(event.payload);
    if (event.kind === 'ACHIEVEMENT') await this.api.awardAchievement(event.payload);
    if (event.kind === 'ASSET') await this.api.attachAsset(event.payload);
    this.activeModal.set(null);
    this.statusMessage.set(`Операция выполнена в контуре ${this.api.activeRealm().toUpperCase()}`);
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
