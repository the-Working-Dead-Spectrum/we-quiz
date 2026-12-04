import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';

import { configuration, redisConfig, jwtConfig, databaseConfig } from './config/configuration';
import { configValidationSchema } from './config/config.validation';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { AuthModule } from './modules/auth/auth.module';
import { QuizModule } from './modules/quiz/quiz.module';
import { GameModule } from './modules/game/game.module';
import { PetitBacModule } from './modules/petit-bac/petit-bac.module';
import { TruthDareModule } from './modules/truth-dare/truth-dare.module';
import { ParcoursModule } from './modules/parcours/parcours.module';
import { PlayerModule } from './modules/player/player.module';
import { HealthModule } from './modules/health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration, redisConfig, jwtConfig, databaseConfig],
      validationSchema: configValidationSchema,
      envFilePath: ['.env.local', '.env'],
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),
    PrismaModule,
    RedisModule,
    AuthModule,
    QuizModule,
    GameModule,
    PetitBacModule,
    TruthDareModule,
    ParcoursModule,
    PlayerModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}