import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { TowerCardView, TowerElement } from '@lemon/economy-sdk';
import { BoardWorkspaceView, TaskReorderItem, TaskView } from '@lemon/tasks-sdk';
import { TasksBoardComponent } from '@lemon/tasks-ui';
import { EconomyAchievementsWallComponent } from './achievements-wall.component';
import { EconomyTransactionTreeComponent } from './transaction-tree.component';

export type TowerCardTab = 'OVERVIEW' | 'TREE' | 'TASKS' | 'LOTS' | 'ACHIEVEMENTS' | 'ASSETS' | 'TIMELINES';

export interface CompactTimelineNote {
  id: string;
  title: string;
  actorName?: string;
  dateKey?: string;
  time?: string;
}

@Component({
  selector: 'lemon-economy-tower-card',
  standalone: true,
  imports: [EconomyTransactionTreeComponent, EconomyAchievementsWallComponent, TasksBoardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tower-card.component.html',
})
export class EconomyTowerCardComponent {
  readonly card = input.required<TowerCardView>();
  readonly timelineNotes = input<CompactTimelineNote[]>([]);
  readonly tasksWorkspace = input<BoardWorkspaceView | null>(null);
  readonly tasksWebBaseUrl = input<string>('http://localhost:4230');

  readonly addTaskClicked = output<TowerElement>();
  readonly addTaskInBoardColumn = output<{ tower: TowerElement; boardId: string; columnId: string }>();
  readonly taskMovedOnBoard = output<{ boardId: string; taskId: string; status: string }>();
  readonly tasksReorderedOnBoard = output<{ boardId: string; items: TaskReorderItem[] }>();
  readonly todoToggledOnBoard = output<{ boardId: string; taskId: string; todoId: string }>();
  readonly boardTaskSelected = output<{ boardId: string; task: TaskView }>();
  readonly addLotClicked = output<TowerElement>();
  readonly awardAchievementClicked = output<TowerElement>();
  readonly attachAssetClicked = output<TowerElement>();
  readonly purchaseLotClicked = output<string>();
  readonly quickSplitClicked = output<TowerElement>();

  readonly activeTab = signal<TowerCardTab>('OVERVIEW');

  readonly tasksCount = computed(() => this.tasksWorkspace()?.tasks?.length ?? this.card().tasks.length);

  readonly attachedBoardUrl = computed(() => {
    const boardId = this.tasksWorkspace()?.board?.slug || this.card().tasksBoardId;
    if (!boardId) return null;
    const base = this.tasksWebBaseUrl().replace(/\/+$/, '');
    return `${base}/boards/${encodeURIComponent(boardId)}`;
  });

  readonly currencyList = computed(() => {
    const totals = this.card().totalBalances;
    return Object.entries(totals).filter(([, v]) => Number(v) !== 0);
  });

  readonly accentBorderClass = computed(() => {
    switch (this.card().towerElement) {
      case 'FIRE':
        return 'border-orange-500/40';
      case 'WATER':
        return 'border-cyan-500/40';
      case 'EARTH':
        return 'border-emerald-500/40';
      case 'AIR':
        return 'border-sky-400/40';
      default:
        return 'border-amber-400/50';
    }
  });

  setTab(tab: TowerCardTab): void {
    this.activeTab.set(tab);
  }
}
