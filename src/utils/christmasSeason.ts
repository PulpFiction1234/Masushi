const monthInChile = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Santiago',
  month: 'numeric',
});

export const isChristmasSeason = (date: Date): boolean => monthInChile.format(date) === '12';
