import { describe, expect, it } from 'vitest';
import { productionStartError } from '../../components/creative/errorMessages';

describe('productionStartError', () => {
  it('tells the creator who still needs a picture', () => {
    expect(productionStartError('CAST_NOT_APPROVED: approve the reference for Ada, Max before producing.')).toBe(
      'Approve a picture for Ada, Max in the Cast section first.',
    );
  });

  it('leaves every other reason as it is', () => {
    expect(productionStartError('Creative project not found.')).toBe('Creative project not found.');
  });
});
