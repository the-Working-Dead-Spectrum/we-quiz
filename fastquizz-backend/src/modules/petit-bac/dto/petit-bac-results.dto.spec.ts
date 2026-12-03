import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PetitBacResultsParamsDto } from './petit-bac-results.dto';

describe('PetitBacResultsParamsDto', () => {
  it('trims and upper-cases the pin', async () => {
    const dto = plainToInstance(PetitBacResultsParamsDto, { pin: ' abc123 ' });
    expect(dto.pin).toBe('ABC123');
    expect(await validate(dto)).toEqual([]);
  });

  it('rejects a pin that is too short after trimming', async () => {
    const dto = plainToInstance(PetitBacResultsParamsDto, { pin: ' ab ' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects a pin with forbidden characters', async () => {
    const dto = plainToInstance(PetitBacResultsParamsDto, { pin: 'ABC-123' });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });
});
