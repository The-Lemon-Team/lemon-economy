import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { SpaceShardMigratorService } from '../space/space-shard-migrator.service';

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    const migrator = app.get(SpaceShardMigratorService);
    const report = await migrator.importFromSpaceShard();
    console.log('Migration Report:', JSON.stringify(report, null, 2));
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
