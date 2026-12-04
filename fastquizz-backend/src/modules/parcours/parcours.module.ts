import { Module } from '@nestjs/common';
import { RedisModule } from '../../common/redis/redis.module';
import { GameModule } from '../game/game.module';
import { ParcoursGateway } from './parcours.gateway';
import { ParcoursEngine } from './parcours.engine';

/**
 * Parcours des défis mode (docs/adr/0004-parcours-defis-integration.md). Own module, own gateway path
 * (`/parcours`), own Redis keyspace (`pc:*`): the other modes are untouched.
 * Redis-only for the MVP (no Prisma migration): live state has a 24 h TTL.
 */
@Module({
  imports: [RedisModule, GameModule],
  providers: [ParcoursGateway, ParcoursEngine],
  exports: [ParcoursGateway],
})
export class ParcoursModule {}