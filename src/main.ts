import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // Disable global body-parser so chunk routes can read raw binary streams
    bodyParser: false,
  });

  // Re-enable JSON body parsing selectively (skip for chunk upload route)
  const expressApp = app.getHttpAdapter().getInstance();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jsonParser = require('express').json({ limit: '1mb' });
  expressApp.use((req: any, res: any, next: any) => {
    if (req.url && req.url.includes('/chunks/')) return next();
    jsonParser(req, res, next);
  });

  // ── CORS ──────────────────────────────────────────
  app.enableCors({
    origin: process.env.FRONTEND_URL || 'http://localhost:4200',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Accept',
      'X-Chunk-Hash',
      'X-Requested-With',
    ],
    exposedHeaders: ['Content-Length'],
    credentials: false,
  });

  // ── Global Validation ─────────────────────────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // ── Swagger / OpenAPI ─────────────────────────────
  const config = new DocumentBuilder()
    .setTitle('Chunked File Upload API')
    .setDescription(
      'REST API for chunked, resumable file uploads up to 1 GB. ' +
        'Each HTTP request is bounded to complete within 10 seconds by splitting files into ≤8 MB chunks.',
    )
    .setVersion('1.0.0')
    .addTag('uploads')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = process.env.PORT || 3000;
  await app.listen(port);

  console.log(`\n🚀 Backend running on http://localhost:${port}`);
  console.log(`📖 Swagger docs: http://localhost:${port}/api/docs\n`);
}

bootstrap();
