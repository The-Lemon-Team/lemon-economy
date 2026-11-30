import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('LemonEconomyBootstrap');
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: process.env.CORS_ORIGIN || '*' });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Lemon Economy & Space API')
    .setDescription('Double-Entry Ledger, Transaction Tree, Tower Showcases, Achievements & MCP')
    .setVersion('0.1.0')
    .build();
  const doc = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, doc);

  const port = Number(process.env.PORT || 3020);
  await app.listen(port, '0.0.0.0');
  logger.log(`Lemon Economy API + MCP + SSE listening on http://0.0.0.0:${port}/api`);
}

bootstrap();
