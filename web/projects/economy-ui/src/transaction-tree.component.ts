import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { TransactionTreeNode } from '@lemon/economy-sdk';

@Component({
  selector: 'lemon-economy-tx-tree',
  standalone: true,
  imports: [],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transaction-tree.component.html',
})
export class EconomyTransactionTreeComponent {
  readonly nodes = input.required<TransactionTreeNode[]>();
  readonly depth = input<number>(0);

  private readonly collapsedIds = signal<Set<string>>(new Set());

  isCollapsed(txId: string): boolean {
    return this.collapsedIds().has(txId);
  }

  toggleNode(txId: string): void {
    this.collapsedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(txId)) next.delete(txId);
      else next.add(txId);
      return next;
    });
  }

  formatDate(iso: string): string {
    try {
      return new Date(iso).toLocaleString('ru-RU', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }
}
