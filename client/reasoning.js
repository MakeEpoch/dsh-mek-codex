// Summary and raw reasoning are distinct protocol fields, each with indexed parts.
export function reasoningText(parts) {
  if (typeof parts === 'string') return parts;
  return Array.isArray(parts) ? parts.map(part => typeof part === 'string' ? part : part?.text ?? '').filter(text => text.trim()).join('\n\n') : '';
}

export function reasoningHeading(summary) {
  const firstLine = reasoningText(summary).trim().split('\n', 1)[0];
  return firstLine.replace(/^#{1,6}\s+/, '').replace(/^\*\*(.+)\*\*$/, '$1').trim();
}

export function appendReasoningDelta(previous, params, field) {
  const parts = [...(previous?.[field] ?? [])];
  const index = field === 'summary' ? params.summaryIndex : params.contentIndex;
  const position = Number.isInteger(index) && index >= 0 ? index : 0;
  parts[position] = (parts[position] ?? '') + (params.delta ?? '');
  return { ...previous, [field]: parts };
}
