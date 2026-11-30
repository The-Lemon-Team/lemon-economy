import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from './database/database.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: 'Service & PostgreSQL readiness check' })
  check() {
    return {
      status: 'ok',
      service: 'lemon-economy-api',
      database: this.db.isAvailable ? 'connected' : 'in-memory',
      timestamp: new Date().toISOString(),
    };
  }
}
