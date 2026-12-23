import { addDays, isSameMonth } from 'date-fns';
export { formatDateString } from '../../../utils/formatDateString';

// Closest day in the same month that passes isAllowed: the date itself first,
// then the earlier day on a tie
export function closestDayInMonth(
  date: Date,
  isAllowed: (date: Date) => boolean
): Date | null {
  for (let offset = 0; offset < 31; offset++) {
    const candidates = offset
      ? [addDays(date, -offset), addDays(date, offset)]
      : [date];
    const match = candidates.find(
      (candidate) => isSameMonth(candidate, date) && isAllowed(candidate)
    );
    if (match) return match;
  }
  return null;
}
