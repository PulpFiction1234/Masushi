const dateInChile = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Santiago',
  month: 'numeric',
  day: 'numeric',
});

export const isChristmasSeason = (date: Date): boolean => {
  const parts = dateInChile.formatToParts(date);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  return month === 12 && day <= 27;
};
