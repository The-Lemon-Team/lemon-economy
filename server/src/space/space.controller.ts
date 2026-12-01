import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TowerElement } from '@lemon/economy-sdk';
import {
  AttachSpaceAssetDto,
  AwardAchievementDto,
  CreateSpaceLotDto,
  CreateSpaceTaskDto,
  UpdateSpaceTaskStatusDto,
} from '../economy/economy.dto';
import { LedgerService } from '../economy/ledger.service';
import { SpaceService } from './space.service';

@ApiTags('space')
@Controller('space')
export class SpaceController {
  constructor(
    private readonly space: SpaceService,
    private readonly ledger: LedgerService,
  ) {}

  @Get('towers')
  @ApiOperation({ summary: 'List all pinned Tower cards (GENESIS Emitter + 4 Elemental Towers)' })
  async listTowers() {
    const overview = await this.space.getOverview();
    return overview.towers;
  }

  @Get('towers/:tower')
  @ApiOperation({ summary: 'Get full Tower card bundle (balances, heroes, tree, tasks, lots, achievements, assets)' })
  @ApiParam({ name: 'tower', enum: ['GENESIS', 'FIRE', 'AIR', 'WATER', 'EARTH'] })
  getTowerCard(@Param('tower') tower: TowerElement) {
    return this.space.getTowerCard(tower.toUpperCase() as TowerElement);
  }

  @Patch('towers/:tower/board')
  @ApiOperation({ summary: 'Attach a Lemon Tasks board ID to a Tower' })
  @ApiParam({ name: 'tower', enum: ['GENESIS', 'FIRE', 'AIR', 'WATER', 'EARTH'] })
  attachTowerBoard(
    @Param('tower') tower: TowerElement,
    @Body() body: { tasksBoardId: string },
  ) {
    return this.space.attachTowerBoard(tower.toUpperCase() as TowerElement, body.tasksBoardId);
  }

  @Post('migrate/tasks-boards')
  @ApiOperation({ summary: 'Migrate SpaceTasks from Lemon Economy into attached Lemon Tasks tower boards' })
  migrateToTasksBoards(@Body() body?: { tasksApiUrl?: string }) {
    return this.space.migrateTasksToBoards(body?.tasksApiUrl);
  }

  @Get('tasks/next-id')
  @ApiOperation({ summary: 'Preview next sequential Bounty ID from authoritative :3020 registry' })
  @ApiQuery({ name: 'title', required: false })
  getNextTaskId(@Query('title') title?: string) {
    return this.space.getNextBountyId(title);
  }

  @Get('tasks')
  @ApiOperation({ summary: 'List tasks from Emitter and Tower showcases' })
  @ApiQuery({ name: 'towerElement', required: false })
  @ApiQuery({ name: 'status', required: false })
  listTasks(@Query('towerElement') towerElement?: string, @Query('status') status?: string) {
    return this.space.listTasks({ towerElement, status });
  }

  @Post('tasks')
  @ApiOperation({ summary: 'Add or update a task on the Emitter / Tower showcase' })
  @ApiBody({ type: CreateSpaceTaskDto })
  createTask(@Body() dto: CreateSpaceTaskDto) {
    return this.space.upsertTask(dto);
  }

  @Patch('tasks/:id/status')
  @ApiOperation({ summary: 'Update SpaceTask status and claim tower/assignee' })
  updateTaskStatus(@Param('id') id: string, @Body() dto: UpdateSpaceTaskStatusDto) {
    return this.space.updateTaskStatus(id, dto);
  }

  @Get('lots')
  @ApiOperation({ summary: 'List Tower lots showcase' })
  @ApiQuery({ name: 'towerElement', required: false })
  listLots(@Query('towerElement') towerElement?: string) {
    return this.space.listLots(towerElement);
  }

  @Post('lots')
  @ApiOperation({ summary: 'Publish a new lot on a Tower showcase' })
  @ApiBody({ type: CreateSpaceLotDto })
  createLot(@Body() dto: CreateSpaceLotDto) {
    return this.space.createLot(dto);
  }

  @Post('lots/:id/purchase')
  @ApiOperation({ summary: 'Purchase a Tower lot via Double-Entry Ledger transaction' })
  async purchaseLot(
    @Param('id') id: string,
    @Body() body: { buyerAccountId: string; parentTxId?: string; idempotencyKey?: string },
  ) {
    const lots = await this.space.listLots();
    const lot = lots.find((l) => l.id === id);
    if (!lot) throw new NotFoundException(`Lot ${id} not found`);

    const toAccountId =
      lot.ownerActorId ? `acc:char:${lot.ownerActorId}` : `acc:tower:${lot.towerElement}`;

    const tx = await this.ledger.recordTransaction({
      kind: 'LOT_PURCHASE',
      currency: lot.currency as any,
      amount: lot.priceAmount || 1,
      fromAccountId: body.buyerAccountId,
      toAccountId,
      towerElement: lot.towerElement,
      lotId: lot.id,
      parentTxId: body.parentTxId,
      reason: `Покупка лота: ${lot.title}`,
      idempotencyKey: body.idempotencyKey,
    });

    return { lot, tx };
  }

  @Get('achievements')
  @ApiOperation({ summary: 'List personal visual achievements' })
  listAchievements() {
    return this.space.listAchievements();
  }

  @Post('achievements')
  @ApiOperation({ summary: 'Award a visual achievement (image + title + description + recipients)' })
  @ApiBody({ type: AwardAchievementDto })
  awardAchievement(@Body() dto: AwardAchievementDto) {
    return this.space.awardAchievement(dto);
  }

  @Get('assets')
  @ApiOperation({ summary: 'List Tower media assets' })
  @ApiQuery({ name: 'towerElement', required: false })
  listAssets(@Query('towerElement') towerElement?: string) {
    return this.space.listAssets(towerElement);
  }

  @Post('assets')
  @ApiOperation({ summary: 'Attach a media asset to a Tower library' })
  @ApiBody({ type: AttachSpaceAssetDto })
  attachAsset(@Body() dto: AttachSpaceAssetDto) {
    return this.space.attachAsset(dto);
  }
}
