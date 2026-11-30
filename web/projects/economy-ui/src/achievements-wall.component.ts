import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { AchievementView } from '@lemon/economy-sdk';

@Component({
  selector: 'lemon-economy-achievements',
  standalone: true,
  imports: [],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './achievements-wall.component.html',
})
export class EconomyAchievementsWallComponent {
  readonly achievements = input.required<AchievementView[]>();
}
