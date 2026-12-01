import { formatPts } from '../lib/utils';

it('pluralises points and treats missing scores as zero', () => {
  expect(formatPts(1)).toBe('1 pt');
  expect(formatPts(0)).toBe('0 pts');
  expect(formatPts(null)).toBe('0 pts');
  expect(formatPts(1234)).toBe('1,234 pts');
});
