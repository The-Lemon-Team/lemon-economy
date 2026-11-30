import { Body, Controller, Get, MessageEvent, Param, Post, Query, Sse } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { buildTransactionForest } from '@lemon/economy-sdk';
import { normalizeRealm } from '../database/realm-context';
import { EconomyBusService } from './economy-bus.service';
import { CreateAccountDto, RecordTransactionDto } from './economy.dto';
import { LedgerService } from './ledger.service';
import { SandboxScenarioName, SandboxService } from './sandbox.service';
import { SpaceService } from '../space/space.service';
import { SpaceShardMigratorService } from '../space/space-shard-migrator.service';

@ApiTags('economy')
@Controller('economy')
export class EconomyController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly space: SpaceService,
    private readonly bus: EconomyBusService,
    private readonly migrator: SpaceShardMigratorService,
    private readonly sandbox: SandboxService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Full Economy & Space overview (towers, accounts, tree, achievements, stats)' })
  getOverview() {
    return this.space.getOverview();
  }

  @Get('accounts')
  @ApiOperation({ summary: 'List Emitter, Tower, and Character accounts with balances' })
  @ApiQuery({ name: 'towerElement', required: false })
  @ApiQuery({ name: 'ownerType', required: false })
  listAccounts(@Query('towerElement') towerElement?: string, @Query('ownerType') ownerType?: string) {
    return this.ledger.listAccounts({ towerElement, ownerType });
  }

  @Post('accounts')
  @ApiOperation({ summary: 'Create or update an account for a hero, tower, or project' })
  @ApiBody({ type: CreateAccountDto })
  ensureAccount(@Body() dto: CreateAccountDto) {
    return this.ledger.ensureAccount(dto);
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List ledger transactions (flat + tree metadata)' })
  @ApiQuery({ name: 'towerElement', required: false })
  @ApiQuery({ name: 'taskId', required: false })
  @ApiQuery({ name: 'accountId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listTransactions(
    @Query('towerElement') towerElement?: string,
    @Query('taskId') taskId?: string,
    @Query('accountId') accountId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.ledger.listTransactions({
      towerElement,
      taskId,
      accountId,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('transactions/tree')
  @ApiOperation({ summary: 'Get hierarchical transaction forest grouped by parent_tx_id / ltree' })
  async getTransactionTree(@Query('towerElement') towerElement?: string) {
    const txs = await this.ledger.listTransactions({ towerElement, limit: 300 });
    return buildTransactionForest(txs);
  }

  @Get('transactions/subtree/:prefix')
  @ApiOperation({ summary: 'Query a specific ltree transaction subtree (e.g. tx.bounty_11)' })
  getSubtree(@Param('prefix') prefix: string) {
    return this.ledger.getSubtree(prefix);
  }

  @Post('transactions')
  @ApiOperation({ summary: 'Post a balanced Double-Entry transaction with optional participant split and parentTxId' })
  @ApiBody({ type: RecordTransactionDto })
  recordTransaction(@Body() dto: RecordTransactionDto) {
    return this.ledger.recordTransaction(dto);
  }

  @Sse('stream')
  @ApiOperation({ summary: 'Reactive SSE stream of economy transactions, tasks, lots, and achievements scoped by realm' })
  @ApiQuery({ name: 'realm', required: false, enum: ['live', 'sandbox'] })
  stream(@Query('realm') realmParam?: string): Observable<MessageEvent> {
    const realm = normalizeRealm(realmParam);
    return this.bus.events$.pipe(
      filter((evt) => evt.realm === realm),
      map((evt) => ({
        id: evt.eventId,
        type: `${evt.domain}.${evt.event}`,
        data: evt,
      })),
    );
  }

  @Post('migrate/space-shard')
  @ApiOperation({ summary: 'Idempotently import balances, tasks, and legacy transactions from lemon-core space-shard' })
  importFromSpaceShard(@Body() body?: { baseUrl?: string }) {
    return this.migrator.importFromSpaceShard(body?.baseUrl);
  }

  @Get('sandbox/status')
  @ApiOperation({ summary: 'Get Sandbox schema metrics, ledger invariants, and Live vs Sandbox balance diff' })
  getSandboxStatus() {
    return this.sandbox.getStatus();
  }

  @Post('sandbox/clone')
  @ApiOperation({ summary: 'Clone real accounts, balances, tasks, and lots from Live schema into isolated Sandbox schema' })
  cloneLiveToSandbox(@Body() body?: { copyHistory?: boolean }) {
    return this.sandbox.cloneFromLive(Boolean(body?.copyHistory));
  }

  @Post('sandbox/reset')
  @ApiOperation({ summary: 'Reset Sandbox schema to empty clean vacuum (or optionally re-clone Live)' })
  resetSandbox(@Body() body?: { cloneFromLive?: boolean }) {
    return this.sandbox.resetSandbox(Boolean(body?.cloneFromLive));
  }

  @Post('sandbox/simulate')
  @ApiOperation({ summary: 'Run end-to-end transaction scenarios & invariant checks inside Sandbox schema' })
  simulateSandbox(@Body() body?: { scenario?: SandboxScenarioName }) {
    return this.sandbox.simulateScenario(body?.scenario || 'full');
  }
}
