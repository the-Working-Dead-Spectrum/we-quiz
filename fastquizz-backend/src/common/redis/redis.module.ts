import { Global, Module } from '@nestjs/common';
import { GameRedisService } from './game-redis.service';
import { PetitBacRedisService } from './petit-bac-redis.service';
import { TruthDareRedisService } from './truth-dare-redis.service';

@Global()
@Module({
  providers: [GameRedisService, PetitBacRedisService, TruthDareRedisService],
  exports: [GameRedisService, PetitBacRedisService, TruthDareRedisService],
})
export class RedisModule {}