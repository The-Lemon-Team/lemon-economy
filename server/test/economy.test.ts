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
