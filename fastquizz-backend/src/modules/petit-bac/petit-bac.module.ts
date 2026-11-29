import { Module } from '@nestjs/common';
import { RedisModule } from '../../common/redis/redis.module';
import { GameModule } from '../game/game.module';
import { PetitBacGateway } from './petit-bac.gateway';
import { PetitBacRoundEngine } from './petit-bac.round-engine';
import { PetitBacResultService } from './petit-bac-result.service';
import { PetitBacResultController } from './petit-bac-result.controller';

/**
 * Petit Bac mode (ADR 0002). Lives in its own module, its own gateway path (`/petit-bac`) and its own
 * Redis keyspace (`pb:*`): the quiz mode is untouched.
 * T-032 adds the durable results: `PetitBacResultService` + `PetitBacResultController`
 * (`GET /api/petit-bac/:pin/results`).
 */
@Module({
  imports: [RedisModule, GameModule],
  providers: [PetitBacGateway, PetitBacRoundEngine, PetitBacResultService],
  controllers: [PetitBacResultController],
  exports: [PetitBacGateway],
})
export class PetitBacModule {}