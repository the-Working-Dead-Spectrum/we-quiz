import { Test, type TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { PetitBacResultController } from './petit-bac-result.controller';
import { PetitBacResultService } from './petit-bac-result.service';
import * as request from 'supertest';

describe('PetitBacResultController', () => {
  let app: INestApplication;
  let service: { getResults: jest.Mock };

  beforeEach(async () => {
    service = { getResults: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PetitBacResultController],
      providers: [{ provide: PetitBacResultService, useValue: service }],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers 200 with the results of a finished game', async () => {
    const results = {
      pin: 'ABC123',
      status: 'FINISHED' as const,
      leaderboard: [],
      podium: [],
      rounds: [],
    };
    service.getResults.mockResolvedValue(results);

    const response = await request(app.getHttpServer()).get('/petit-bac/abc123/results');

    expect(response.status).toBe(200);
    expect(response.body).toEqual(results);
    // The pipe trims and upper-cases the pin before it reaches the service.
    expect(service.getResults).toHaveBeenCalledWith('ABC123');
  });

  it('answers 404 for an unknown pin', async () => {
    service.getResults.mockResolvedValue(null);

    const response = await request(app.getHttpServer()).get('/petit-bac/ZZZ999/results');

    expect(response.status).toBe(404);
  });

  it('answers 404 while the game is running (indistinguishable from an unknown pin)', async () => {
    service.getResults.mockResolvedValue(null);

    const response = await request(app.getHttpServer()).get('/petit-bac/ABC123/results');

    expect(response.status).toBe(404);
  });

  it('answers 400 for a malformed pin', async () => {
    const response = await request(app.getHttpServer()).get('/petit-bac/ab/results');

    expect(response.status).toBe(400);
  });
});
