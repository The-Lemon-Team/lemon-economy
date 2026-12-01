import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EconomyOverviewView } from '@lemon/economy-sdk';
import { AppComponent } from './app.component';

const MOCK_OVERVIEW: EconomyOverviewView = {
  towers: [
    {
      towerElement: 'WATER',
      title: 'Башня Воды (Water)',
      subtitle: 'Потоки и Mediators',
      isOpen: true,
      tasksBoardId: 'board-tower-water',
      timelinesBoardId: 'board-tower-water',
      towerAccount: {
        id: 'acc:tower:WATER',
        ownerType: 'TOWER',
        ownerId: 'WATER',
        displayName: 'Казна Воды',
        towerElement: 'WATER',
        workstationUser: null,
        avatarIcon: null,
        roleLabel: null,
        balances: { AP: 200 },
      },
      memberAccounts: [],
      ownBalances: { AP: 200 },
      membersBalances: { AP: 400 },
      totalBalances: { AP: 600 },
      tasks: [],
      lots: [],
      achievements: [],
      assets: [],
      transactionsTree: [],
      recentTransactionsCount: 0,
    },
  ],
  accounts: [],
  recentTransactions: [],
  transactionForest: [],
  achievements: [
    {
      id: 'ach-1',
      title: 'Открыватели визуальной вселенной lemon-universe',
      description: 'Юноша и Алиса',
      imageUrl: 'https://example.com/a.png',
      badgeIcon: '🌌',
      towerElement: 'EARTH',
      awardedBy: 'ThinkPad Hero',
      recipientActorIds: ['actor-yunosha', 'actor-alisa'],
      recipientNames: ['Юноша', 'Алиса'],
      noteRef: null,
      createdAt: '2026-11-29T12:00:00.000Z',
    },
  ],
  workstationStats: {},
  totalsByCurrency: { AP: 600 },
};

describe('AppComponent', () => {
  let fixture: ComponentFixture<AppComponent>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const overviewReq = httpMock.expectOne('/api/economy/overview?realm=live');
    overviewReq.flush(MOCK_OVERVIEW);
    httpMock.expectOne('/api/economy/sandbox/status').flush({
      realm: 'sandbox',
      accountsCount: 2,
      transactionsCount: 1,
      treeRootsCount: 1,
      entriesCount: 2,
      tasksCount: 0,
      lotsCount: 0,
      achievementsCount: 1,
      brokenTxCount: 0,
      zeroSumOk: true,
      totalsByCurrency: { AP: 500 },
      diffs: [],
    });
    httpMock.expectOne('/api/economy/transactions/tree?realm=live').flush([]);
    httpMock.expectOne('/api/economy/transactions/tree?realm=sandbox').flush([]);
    for (const board of [
      'board-lemon-space',
      'board-tower-earth',
      'board-tower-water',
      'board-tower-fire',
      'board-tower-air',
    ]) {
      httpMock
        .expectOne(`http://localhost:3010/api/timelines/notes?boardId=${board}&limit=8`)
        .flush([]);
    }
    await fixture.whenStable();
    for (const board of [
      'board-tower-genesis',
      'board-tower-earth',
      'board-tower-water',
      'board-tower-fire',
      'board-tower-air',
    ]) {
      for (const req of httpMock.match(`http://localhost:3030/api/boards/${board}`)) {
        req.flush({
          board: {
            id: board,
            slug: board.replace(/^board-/, ''),
            title: board,
            description: null,
            keyPrefix: 'TWR',
            columns: [{ id: 'TODO', title: 'К выполнению', color: 'sky', order: 0 }],
            towerElement: board === 'board-tower-genesis' ? 'GENESIS' : board.replace('board-tower-', '').toUpperCase(),
            seasonsStreamSlug: 'lemon-tasks',
            seasonsFeedSlug: `tasks-${board}`,
            defaultFlowId: null,
            timelineBoardId: null,
            tasksCount: 0,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          tasks: [],
          accounts: [],
        });
      }
    }
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('renders tower cards, attached task board badge, transaction totals, and sandbox switcher', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Башня Воды (Water)');
    expect(el.textContent).toContain('board-tower-water');
    expect(el.textContent).toContain('600 AP');
    expect(el.textContent).toContain('SANDBOX (Вакуум)');
  });
});
