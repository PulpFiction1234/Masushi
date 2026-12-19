type Input = Record<string, unknown>;

function object(value: unknown): Input {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Input
    : {};
}

function positive(value: unknown): boolean {
  return (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') && Number(value) > 0;
}

export function localOrderExtrasAndObservations(body: Input): { extras: string; observations: string } {
  let extras = '';
  if (body.extrasDetalle) {
    const detail = object(body.extrasDetalle);
    const lines: string[] = [];
    if (positive(detail.soya) || positive(detail.teriyaki)) {
      if (positive(detail.soya)) lines.push(`Soya: ${detail.soya}`);
      if (positive(detail.teriyaki)) lines.push(`Teriyaki: ${detail.teriyaki}`);
    } else {
      lines.push('Sin Soya/Teriyaki');
    }
    if (positive(detail.jengibreGratis) || positive(detail.wasabiGratis)) {
      if (positive(detail.jengibreGratis)) lines.push('Jengibre: Sí');
      if (positive(detail.wasabiGratis)) lines.push('Wasabi: Sí');
    } else {
      lines.push('Jengibre: No | Wasabi: No');
    }
    if (positive(detail.palitosGratis)) lines.push(`Palitos: ${detail.palitosGratis}`);
    if (positive(detail.palitosExtra)) lines.push(`Palitos extra: ${detail.palitosExtra}`);
    if (positive(detail.ayudaPalitos)) lines.push(`Ayuda palitos: ${detail.ayudaPalitos}`);
    extras = lines.join(' | ');
  } else if (typeof body.extras === 'string') {
    extras = body.extras;
  } else if (Array.isArray(body.extras)) {
    extras = body.extras
      .map((entry: unknown) =>
        typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean' ? String(entry) : ''
      )
      .filter(Boolean)
      .join('\n');
  } else if (typeof body.extrasText === 'string') {
    extras = body.extrasText;
  } else if (typeof body.extra_text === 'string') {
    extras = body.extra_text;
  }

  const customer = object(body.customer);
  const observations = [
    body.observaciones, body.observations, body.observation, body.notes, body.note,
    customer.observacion, customer.observations, customer.observation, customer.notes, customer.note,
  ].find((value): value is string => typeof value === 'string' && Boolean(value.trim())) || '';

  return { extras, observations };
}
