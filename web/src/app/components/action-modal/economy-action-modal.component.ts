import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { EconomyAccountView, LedgerTransactionView, TowerElement } from '@lemon/economy-sdk';
import { ModalOverlayDirective } from '../../directives/modal-overlay.directive';

export type ModalKind = 'TX' | 'TASK' | 'LOT' | 'ACHIEVEMENT' | 'ASSET';

@Component({
  selector: 'app-economy-action-modal',
  standalone: true,
  imports: [FormsModule, ModalOverlayDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-action-modal.component.html',
})
export class EconomyActionModalComponent {
  readonly kind = input.required<ModalKind>();
  readonly defaultTower = input<TowerElement>('GENESIS');
  readonly accounts = input<EconomyAccountView[]>([]);
  readonly recentTransactions = input<LedgerTransactionView[]>([]);

  readonly closed = output<void>();
  readonly submitPayload = output<{ kind: ModalKind; payload: Record<string, unknown> }>();

  tower: TowerElement = 'GENESIS';
  txKind = 'SPLIT';
  currency = 'AP';
  amount = 300;
  fromAccountId = 'acc:emitter';
  parentTxId = '';
  participantsRaw = 'actor-berkhoven:5000, actor-akin:5000';
  workstationUser = 'ПК-1';
  reason = '';

  title = '';
  description = '';
  lotKind = 'SERVICE';
  ownerActorId = 'actor-alisa';
  imageUrl = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22128%22%20height%3D%22128%22%3E%3Crect%20width%3D%22128%22%20height%3D%22128%22%20rx%3D%2224%22%20fill%3D%22%23f59e0b%22%2F%3E%3Ctext%20x%3D%2264%22%20y%3D%2278%22%20text-anchor%3D%22middle%22%20font-size%3D%2252%22%3E%F0%9F%8F%86%3C%2Ftext%3E%3C%2Fsvg%3E';
  mediaUrl = '';
  recipientsRaw = 'actor-yunosha, actor-alisa';

  ngOnChanges(): void {
    this.tower = this.defaultTower();
  }

  close(): void {
    this.resetFields();
    this.closed.emit();
  }

  submit(): void {
    const activeKind = this.kind();
    if (activeKind === 'TX') {
      const participants = this.participantsRaw
        .split(',')
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const [actorId, shareStr] = chunk.split(':').map((s) => s.trim());
          return {
            actorId,
            ...(shareStr ? { shareBps: Number(shareStr) } : {}),
            user: this.workstationUser,
          };
        });
      this.submitPayload.emit({
        kind: 'TX',
        payload: {
          kind: this.txKind,
          currency: this.currency,
          amount: Number(this.amount),
          fromAccountId: this.fromAccountId,
          ...(this.parentTxId ? { parentTxId: this.parentTxId } : {}),
          towerElement: this.tower,
          workstationUser: this.workstationUser,
          reason: this.reason || 'Операция из холста Lemon Economy',
          ...(participants.length > 0 ? { participants } : {}),
        },
      });
    } else if (activeKind === 'TASK') {
      this.submitPayload.emit({
        kind: 'TASK',
        payload: {
          title: this.title,
          description: this.description || undefined,
          towerElement: this.tower,
          rewardAmount: Number(this.amount),
          currency: this.currency,
          assigneeActorId: this.ownerActorId || undefined,
        },
      });
    } else if (activeKind === 'LOT') {
      this.submitPayload.emit({
        kind: 'LOT',
        payload: {
          towerElement: this.tower,
          title: this.title,
          description: this.description || undefined,
          kind: this.lotKind,
          priceAmount: Number(this.amount),
          currency: this.currency,
          ownerActorId: this.ownerActorId || undefined,
        },
      });
    } else if (activeKind === 'ACHIEVEMENT') {
      const recipientActorIds = this.recipientsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      this.submitPayload.emit({
        kind: 'ACHIEVEMENT',
        payload: {
          title: this.title,
          description: this.description,
          imageUrl: this.imageUrl,
          towerElement: this.tower,
          awardedBy: 'ThinkPad Hero',
          recipientActorIds,
        },
      });
    } else if (activeKind === 'ASSET') {
      this.submitPayload.emit({
        kind: 'ASSET',
        payload: {
          towerElement: this.tower,
          title: this.title,
          description: this.description || undefined,
          mediaUrl: this.mediaUrl,
          actorId: this.ownerActorId || undefined,
        },
      });
    }
    this.resetFields();
  }

  private resetFields(): void {
    this.title = '';
    this.description = '';
    this.reason = '';
    this.parentTxId = '';
    this.mediaUrl = '';
  }
}
