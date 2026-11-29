import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import {
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PetitBacResultService } from './petit-bac-result.service';
import { PetitBacResultsParamsDto, PetitBacResultsResponse } from './dto/petit-bac-results.dto';

/**
 * `GET /api/petit-bac/:pin/results` (ADR 0002 section 10).
 *
 * A running game and an unknown pin both answer 404: the endpoint never leaks whether a pin
 * exists. The payload never contains `playerToken` or `hostToken`.
 */
@ApiTags('petit-bac')
@Controller('petit-bac')
export class PetitBacResultController {
  constructor(private readonly results: PetitBacResultService) {}

  @Get(':pin/results')
  @ApiOperation({ summary: 'Get the results of a finished Petit Bac game (public, no auth)' })
  @ApiParam({ name: 'pin', description: 'Game PIN (6 to 8 uppercase letters or digits)' })
  @ApiResponse({
    status: 200,
    description: 'The game is finished: podium, leaderboard and per-round answers',
  })
  @ApiResponse({
    status: 404,
    description: 'Unknown pin, or the game is not finished yet (indistinguishable from unknown)',
  })
  async getResults(@Param() dto: PetitBacResultsParamsDto): Promise<PetitBacResultsResponse> {
    const results = await this.results.getResults(dto.pin);
    if (!results) throw new NotFoundException('Game not found or not finished yet');
    return results;
  }
}
