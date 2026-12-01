import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTransactionForest } from '@lemon/economy-sdk';
import { DatabaseService } from '../src/database/database.service';
import { RealmContext } from '../src/database/realm-context';
import { EconomyBusService } from '../src/economy/economy-bus.service';
import { LedgerService } from '../src/economy/ledger.service';
import { SandboxService } from '../src/economy/sandbox.service';
import { EconomyMcpExecutor } from '../src/mcp/economy-mcp.executor';
import { SpaceShardMigratorService } from '../src/space/space-shard-migrator.service';
import { SpaceService } from '../src/space/space.service';

function createFixture() {
  const db = new DatabaseService();
  const bus = new EconomyBusService();
  const ledger = new LedgerService(db, bus);
  const space = new SpaceService(db, ledger, bus);
  const sandbox = new SandboxService(db, ledger, space, bus);
  const migrator = new SpaceShardMigratorService(ledger, space);
  const mcp = new EconomyMcpExecutor(ledger, space, migrator, sandbox);
  return { ledger, space, sandbox, mcp, bus };
}

test('LedgerService records balanced double-entry splits and builds hierarchical transaction tree', async () => {
  const { ledger, space } = createFixture();

  // Mint initial treasury to Emitter
  const rootMint = await ledger.recordTransaction({
    kind: 'MINT',
    currency: 'AP',
    amount: 5000,
    toAccountId: 'acc:emitter',
    towerElement: 'GENESIS',
    taskId: 'bounty-11',
    reason: 'Initial mint for Bounty #11',
    idempotencyKey: 'test-mint-1',
  });

  // Idempotency replay returns identical tx without double-minting
  const replayMint = await ledger.recordTransaction({
    kind: 'MINT',
    currency: 'AP',
    amount: 5000,
    toAccountId: 'acc:emitter',
    idempotencyKey: 'test-mint-1',
  });
  assert.equal(replayMint.id, rootMint.id);

  // Split 1000 AP reward across 2 characters (4000 bps each) + 2000 bps Tower reserve under rootMint
  const splitTx = await ledger.recordTransaction({
    kind: 'SPLIT',
    currency: 'AP',
    amount: 1000,
    fromAccountId: 'acc:emitter',
    parentTxId: rootMint.id,
    towerElement: 'WATER',
    taskId: 'bounty-11',
    reason: 'Split bounty-11 Water tower share',
    participants: [
      { actorId: 'actor-berkhoven', shareBps: 4000, role: 'FLOW_ARCHITECT', user: 'ПК-1' },
      { actorId: 'actor-poseidon', shareBps: 4000, role: 'EMPATH_BRIDGE', user: 'ПК-1' },
    ],
  });

  const deltaSum = splitTx.entries.reduce((s, e) => s + e.delta, 0);
  assert.equal(deltaSum, 0, 'Double-entry ledger entries must sum to 0');
  assert.equal(splitTx.rootTxId, rootMint.id);
  assert.ok(splitTx.treePath.startsWith(rootMint.treePath));

  // Downstream lot purchase by Berkhoven under splitTx
  await ledger.recordTransaction({
    kind: 'LOT_PURCHASE',
    currency: 'AP',
    amount: 150,
    fromAccountId: 'acc:char:actor-berkhoven',
    toAccountId: 'acc:char:actor-alisa',
    parentTxId: splitTx.id,
    towerElement: 'WATER',
    reason: 'Order wet-cloud UI mockups',
  });

  const overview = await space.getOverview();
  const waterCard = overview.towers.find((t) => t.towerElement === 'WATER')!;
  assert.equal(waterCard.ownBalances['AP'], 200);
  assert.equal(waterCard.membersBalances['AP'], 250 + 400);
  assert.equal(waterCard.totalBalances['AP'], 850);

  const forest = buildTransactionForest(overview.recentTransactions);
  assert.equal(forest.length, 1);
  assert.equal(forest[0].children.length, 1);
  assert.equal(forest[0].children[0].children.length, 1);
});

test('LedgerService prevents negative overdrafts on regular transfers', async () => {
  const { ledger } = createFixture();
  await assert.rejects(
    () =>
      ledger.recordTransaction({
        kind: 'TRANSFER',
        currency: 'AP',
        amount: 500,
        fromAccountId: 'acc:char:actor-akin',
        toAccountId: 'acc:char:actor-hades',
      }),
    /Insufficient AP balance/,
  );
});

test('SpaceService & EconomyMcpExecutor manage tasks, lots, achievements, and tower assets', async () => {
  const { space, mcp } = createFixture();

  const initRes: any = await mcp.handleJsonRpc({ id: 1, method: 'tools/list' });
  assert.ok(initRes.result.tools.some((t: any) => t.name === 'space_award_achievement'));

  await mcp.executeTool('space_create_task', {
    title: 'Build Vibe-Roomer Stream',
    towerElement: 'AIR',
    rewardAmount: 600,
    currency: 'AP',
    assigneeActorId: 'actor-yunosha',
  });

  await mcp.executeTool('space_publish_lot', {
    towerElement: 'FIRE',
    title: 'SpotDrop Black-Market Express Audit',
    kind: 'SERVICE',
    priceAmount: 250,
    currency: 'AP',
    ownerActorId: 'actor-hades',
  });

  await mcp.executeTool('space_award_achievement', {
    title: 'First Live MCP Achievement',
    description: 'Verified MCP award pipeline',
    imageUrl: 'https://example.com/badge.png',
    towerElement: 'FIRE',
    recipientActorIds: ['actor-akin', 'actor-hades'],
  });

  await mcp.executeTool('space_attach_asset', {
    towerElement: 'EARTH',
    title: 'Wet Clouds Concept Art',
    kind: 'IMAGE',
    mediaUrl: 'https://example.com/wet-clouds.png',
    actorId: 'actor-alisa',
  });

  const fireCard = await space.getTowerCard('FIRE');
  assert.equal(fireCard.lots.length, 1);
  assert.ok(fireCard.achievements.some((a) => a.title === 'First Live MCP Achievement'));

  const earthCard = await space.getTowerCard('EARTH');
  assert.equal(earthCard.assets.length, 1);

  const airCard = await space.getTowerCard('AIR');
  assert.ok(airCard.tasks.some((t) => t.title === 'Build Vibe-Roomer Stream'));
});

test('SandboxService & RealmContext isolate sandbox simulations, snapshot clone, and diff without touching live', async () => {
  const { ledger, sandbox, mcp, bus } = createFixture();

  // Record a live mint for real character Alice
  await ledger.recordTransaction({
    kind: 'MINT',
    currency: 'AP',
    amount: 1000,
    toAccountId: 'acc:char:actor-alisa',
    towerElement: 'EARTH',
    reason: 'Live initial balance for Alice',
  });

  const suppressedBefore = bus.suppressedNatsCount;

  // Clone live snapshot into sandbox via MCP
  const cloned: any = await mcp.executeTool('economy_sandbox_clone', { copyHistory: false });
  assert.equal(cloned.realm, 'sandbox');
  assert.equal(cloned.diffs.length, 0);

  // Run full simulation inside sandbox vacuum
  const report = await sandbox.simulateScenario('full');
  assert.ok(report.createdTransactionIds.length >= 5);
  assert.equal(report.negativeChecksPassed.length, 2);
  assert.equal(report.status.brokenTxCount, 0);
  assert.equal(report.status.zeroSumOk, true);
  assert.ok(report.status.diffs.length > 0, 'Sandbox balances should diverge cleanly from live');
  assert.ok(bus.suppressedNatsCount > suppressedBefore, 'Sandbox emissions must suppress NATS relays');

  // Verify live Alice balance remained strictly untouched at 1000 AP
  const liveAccounts = await RealmContext.run('live', () => ledger.listAccounts());
  const liveAlice = liveAccounts.find((a) => a.id === 'acc:char:actor-alisa')!;
  assert.equal(liveAlice.balances['AP'], 1000);

  // Also test MCP transaction directly scoped to sandbox
  await mcp.executeTool('economy_record_transaction', {
    realm: 'sandbox',
    kind: 'MINT',
    currency: 'GAP',
    amount: 250,
    toAccountId: 'acc:char:actor-berkhoven',
    towerElement: 'WATER',
    reason: 'MCP direct sandbox mint',
  });

  const liveBerkhoven = (await RealmContext.run('live', () => ledger.listAccounts())).find(
    (a) => a.id === 'acc:char:actor-berkhoven',
  )!;
  assert.equal(liveBerkhoven.balances['GAP'] ?? 0, 0);

  const resetState = await sandbox.resetSandbox(false);
  assert.equal(resetState.transactionsCount, 0);
});

test('LedgerService routes GENESIS partial-BPS reserve, splits across towers by actorId, and supports post-tx topups on task handover', async () => {
  const { ledger, space } = createFixture();

  await RealmContext.run('sandbox', async () => {
    const task = await space.upsertTask({
      title: 'Cross-Tower Sandbox Handover',
      towerElement: 'EARTH',
      rewardAmount: 1000,
      currency: 'AP',
      assigneeActorId: 'actor-yunosha',
      participants: ['actor-yunosha', 'actor-alisa'],
    });

    const mintTx = await ledger.recordTransaction({
      kind: 'MINT',
      currency: 'AP',
      amount: 2000,
      toAccountId: 'acc:emitter',
      towerElement: 'GENESIS',
      taskId: task.id,
    });

    // Partial BPS (6000) under GENESIS must keep 400 AP on acc:emitter reserve, NOT give it to targets[0]
    const partialGenesis = await ledger.recordTransaction({
      kind: 'SPLIT',
      currency: 'AP',
      amount: 1000,
      fromAccountId: 'acc:emitter',
      parentTxId: mintTx.id,
      towerElement: 'GENESIS',
      taskId: task.id,
      participants: [
        { actorId: 'actor-akin', shareBps: 3000 },
        { actorId: 'actor-hades', shareBps: 3000 },
      ],
    });
    const akinEntry = partialGenesis.entries.find((e) => e.accountId === 'acc:char:actor-akin')!;
    const emitterReserve = partialGenesis.entries.find(
      (e) => e.accountId === 'acc:emitter' && e.role === 'TOWER_RESERVE',
    )!;
    assert.equal(akinEntry.delta, 300);
    assert.equal(emitterReserve.delta, 400);

    // Split across towers using tower actorIds directly (EARTH & WATER) + post-tx topup
    const towerSplit = await ledger.recordTransaction({
      kind: 'SPLIT',
      currency: 'AP',
      amount: 600,
      fromAccountId: 'acc:emitter',
      parentTxId: mintTx.id,
      towerElement: 'GENESIS',
      taskId: task.id,
      participants: [
        { actorId: 'EARTH', shareBps: 5000 },
        { actorId: 'WATER', shareBps: 5000 },
      ],
    });
    assert.equal(towerSplit.entries.find((e) => e.accountId === 'acc:tower:EARTH')?.delta, 300);
    assert.equal(towerSplit.entries.find((e) => e.accountId === 'acc:tower:WATER')?.delta, 300);

    // Complete task + post-tx topup for WATER before larger transfer
    await space.updateTaskStatus(task.id, { status: 'COMPLETED', assigneeActorId: 'actor-yunosha' });
    const topup = await ledger.recordTransaction({
      kind: 'TRANSFER',
      currency: 'AP',
      amount: 200,
      fromAccountId: 'acc:emitter',
      toAccountId: 'acc:tower:WATER',
      parentTxId: towerSplit.id,
      taskId: task.id,
      reason: 'Post-review bonus top-up before payout',
    });
    assert.equal(topup.entries.find((e) => e.accountId === 'acc:tower:WATER')?.balanceAfter, 500);

    const payout = await ledger.recordTransaction({
      kind: 'REWARD',
      currency: 'AP',
      amount: 450,
      fromAccountId: 'acc:tower:WATER',
      toAccountId: 'acc:char:actor-yunosha',
      parentTxId: topup.id,
      taskId: task.id,
    });
    assert.equal(payout.entries.find((e) => e.accountId === 'acc:tower:WATER')?.balanceAfter, 50);
    assert.equal(payout.entries.find((e) => e.accountId === 'acc:char:actor-yunosha')?.balanceAfter, 450);
  });
});

test('SpaceService persists multi-currency rewards & source links and SpaceShardMigrator preserves :3020 SSoT', async () => {
  const { space, ledger, mcp } = createFixture();
  const migrator = new SpaceShardMigratorService(ledger, space);

  const created = await space.upsertTask({
    id: 'bounty-32-timelines-chat-windows-desktop',
    title: 'timelines-chat',
    towerElement: 'GENESIS',
    rewards: [
      { currency: 'AP', amount: 2200 },
      { currency: 'GAP', amount: 400 },
    ],
    status: 'IN_PROGRESS',
    assigneeActorId: 'actor-alisa',
    participants: ['actor-alisa', 'actor-ginny'],
    sourceBoardId: 'board-lemon-space',
    sourceNoteId: 'note-1795988002235-pest',
  });
  assert.equal(created.status, 'IN_PROGRESS');
  assert.equal(created.rewardAmount, 2200);
  assert.equal(created.rewards.length, 2);
  assert.equal(created.sourceBoardId, 'board-lemon-space');
  assert.equal(created.sourceNoteId, 'note-1795988002235-pest');

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify([
        {
          id: 'flow-emitter',
          name: 'Emitter',
          config: { cardRole: 'EMITTER_MINT_AND_REGISTRY' },
          state: {
            projectionState: {
              emitterTasks: [
                {
                  taskId: 'bounty-29-ansy-alisa-visual-cards-and-vibe-art',
                  title: 'Visual cards',
                  reward: 1800,
                  currency: 'ancient_point',
                  status: 'IN_PROGRESS',
                  claimedByTower: 'FIRE',
                  assigneeActorId: 'actor-ansy',
                },
                {
                  taskId: 'bounty-32-timelines-chat-windows-desktop',
                  title: 'Stale overwrite attempt',
                  reward: 999,
                  currency: 'ancient_point',
                  status: 'OPEN',
                },
              ],
            },
          },
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  try {
    const report = await migrator.importFromSpaceShard('http://mock-shard/api');
    assert.equal(report.tasksImported, 1);
    const tasks = await space.listTasks();
    assert.ok(tasks.some((t) => t.id === 'bounty-34-ansy-alisa-visual-cards-and-vibe-art'));
    assert.ok(!tasks.some((t) => t.id === 'bounty-29-ansy-alisa-visual-cards-and-vibe-art'));
    const b32 = tasks.find((t) => t.id === 'bounty-32-timelines-chat-windows-desktop')!;
    assert.equal(b32.title, 'timelines-chat');
    assert.equal(b32.status, 'IN_PROGRESS');

    const preview = await space.getNextBountyId('Очередной квест');
    assert.equal(preview.nextNumber, 35);
    assert.equal(preview.id, 'bounty-35-ocherednoy-kvest');

    const autoCreated = await space.upsertTask({
      title: 'Storage fee test',
      towerElement: 'WATER',
      rewardAmount: 300,
    });
    assert.equal(autoCreated.id, 'bounty-35-storage-fee-test');

    const mcpNext: any = await mcp.executeTool('space_next_task_id', { title: 'Next Lot' });
    assert.equal(mcpNext.nextNumber, 36);
    assert.equal(mcpNext.id, 'bounty-36-next-lot');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Towers expose attached tasksBoardId and migrateTasksToBoards posts SpaceTasks to Lemon Tasks', async () => {
  const { space, mcp } = createFixture();

  const overview = await space.getOverview();
  const byTower = new Map(overview.towers.map((t) => [t.towerElement, t]));
  assert.equal(byTower.get('GENESIS')?.tasksBoardId, 'board-tower-genesis');
  assert.equal(byTower.get('FIRE')?.tasksBoardId, 'board-tower-fire');
  assert.equal(byTower.get('WATER')?.tasksBoardId, 'board-tower-water');
  assert.equal(byTower.get('AIR')?.tasksBoardId, 'board-tower-air');
  assert.equal(byTower.get('EARTH')?.tasksBoardId, 'board-tower-earth');

  await space.upsertTask({
    id: 'bounty-42-water-board',
    title: 'Migrate Water Task',
    towerElement: 'WATER',
    rewardAmount: 250,
    currency: 'AP',
  });

  const updatedCard = (await mcp.executeTool('space_attach_tasks_board', {
    tower: 'WATER',
    tasksBoardId: 'board-tower-water',
  })) as any;
  assert.equal(updatedCard.tasksBoardId, 'board-tower-water');

  let capturedUrl = '';
  let capturedBody: any = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
    return new Response(
      JSON.stringify({
        sourceUrl: 'http://mock-tasks/api/boards/migrate/economy',
        boardsEnsured: [],
        tasksScanned: 1,
        tasksMigrated: 1,
        tasksSkipped: 0,
        boardMapping: { WATER: 'board-tower-water' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const report: any = await mcp.executeTool('space_migrate_to_tasks_boards', {
      tasksApiUrl: 'http://mock-tasks/api',
    });
    assert.equal(capturedUrl, 'http://mock-tasks/api/boards/migrate/economy');
    assert.ok(Array.isArray(capturedBody?.tasks));
    assert.ok(capturedBody.tasks.some((t: any) => t.id === 'bounty-42-water-board'));
    assert.equal(report.tasksMigrated, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
