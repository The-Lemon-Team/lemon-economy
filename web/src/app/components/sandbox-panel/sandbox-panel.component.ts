import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import {
  EconomyRealm,
  SandboxSimulationReport,
  SandboxStatusView,
  TransactionTreeNode,
} from '@lemon/economy-sdk';
import { EconomyTransactionTreeComponent } from '@lemon/economy-ui';

@Component({
  selector: 'app-sandbox-panel',
  standalone: true,
  imports: [EconomyTransactionTreeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sandbox-panel.component.html',
})
export class SandboxPanelComponent {
  readonly activeRealm = input.required<EconomyRealm>();
  readonly status = input<SandboxStatusView | null>(null);
  readonly simulation = input<SandboxSimulationReport | null>(null);
  readonly liveTree = input<TransactionTreeNode[]>([]);
  readonly sandboxTree = input<TransactionTreeNode[]>([]);

  readonly cloneClicked = output<boolean>();
  readonly resetClicked = output<void>();
  readonly simulateClicked = output<'full' | 'split_rounding' | 'escrow_and_lot' | 'overdraft_guard'>();
  readonly switchRealmClicked = output<EconomyRealm>();

  currencyEntries(totals: Record<string, number> | undefined): Array<[string, number]> {
    return Object.entries(totals ?? {}).filter(([, val]) => Number(val) !== 0);
  }
}
