import { Global, Module } from '@nestjs/common';
import { GameRedisService } from './game-redis.service';
import { PetitBacRedisService } from './petit-bac-redis.service';

@Global()
@Module({
  providers: [GameRedisService, PetitBacRedisService],
  exports: [GameRedisService, PetitBacRedisService],
})
export class RedisModule {}