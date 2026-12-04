import { Global, Module } from '@nestjs/common';
import { GameRedisService } from './game-redis.service';
import { PetitBacRedisService } from './petit-bac-redis.service';
import { TruthDareRedisService } from './truth-dare-redis.service';
import { ParcoursRedisService } from './parcours-redis.service';

@Global()
@Module({
  providers: [GameRedisService, PetitBacRedisService, TruthDareRedisService, ParcoursRedisService],
  exports: [GameRedisService, PetitBacRedisService, TruthDareRedisService, ParcoursRedisService],
})
export class RedisModule {}