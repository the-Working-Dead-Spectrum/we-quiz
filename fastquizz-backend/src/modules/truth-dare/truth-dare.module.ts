import { Module } from '@nestjs/common';
import { RedisModule } from '../../common/redis/redis.module';
import { GameModule } from '../game/game.module';
import { TruthDareGateway } from './truth-dare.gateway';
import { TruthDareEngine } from './truth-dare.engine';

/**
 * Truth or Dare mode (docs/adr/0003-truth-dare-integration.md). Own module, own gateway path
 * (`/truth-dare`), own Redis keyspace (`td:*`): the quiz and Petit Bac modes are untouched.
 * Redis-only for the MVP (no Prisma migration): live state has a 24 h TTL.
 */
@Module({
  imports: [RedisModule, GameModule],
  providers: [TruthDareGateway, TruthDareEngine],
  exports: [TruthDareGateway],
})
export class TruthDareModule {}