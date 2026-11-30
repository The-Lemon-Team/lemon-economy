import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { DatabaseModule } from './database/database.module';
import { RealmInterceptor } from './database/realm.interceptor';
import { EconomyBusService } from './economy/economy-bus.service';
import { EconomyController } from './economy/economy.controller';
import { LedgerService } from './economy/ledger.service';
import { SandboxService } from './economy/sandbox.service';
import { HealthController } from './health.controller';
import { EconomyMcpExecutor } from './mcp/economy-mcp.executor';
import { McpController } from './mcp/mcp.controller';
import { SpaceShardMigratorService } from './space/space-shard-migrator.service';
import { SpaceController } from './space/space.controller';
import { SpaceService } from './space/space.service';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, EconomyController, SpaceController, McpController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: RealmInterceptor },
    EconomyBusService,
    LedgerService,
    SpaceService,
    SandboxService,
    SpaceShardMigratorService,
    EconomyMcpExecutor,
  ],
})
export class AppModule {}
