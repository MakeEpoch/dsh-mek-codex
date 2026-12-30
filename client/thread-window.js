export function startThreadWindow(result, source = result.observation?.source) {
  return { turns: [...result.turns].reverse(), cursor: result.nextCursor, source };
}

export function mergeThreadWindow(previous, result) {
  const latest = startThreadWindow(result, result.source ?? result.observation?.source);
  const oldest = latest.turns[0];
  if (!previous || !oldest) return latest;
  const boundary = previous.turns.findIndex(turn => turn.id === oldest.id);
  if (boundary < 0) return latest;
  const saved = previous.turns[boundary];
  const first = oldest.items[0]?.id;
  const overlap = first == null ? 0 : saved.items.findIndex(item => item.id === first);
  // If the entire live window moved past the loaded history, restart from the
  // new cursor. Joining disconnected sections would leave an invisible gap.
  if (overlap < 0) return latest;
  return { ...previous, turns: [...previous.turns.slice(0, boundary), {
    ...oldest, beforeItemId: saved.beforeItemId, items: [...saved.items.slice(0, overlap), ...oldest.items],
  }, ...latest.turns.slice(1)] };
}

export function prependThreadWindow(previous, result) {
  const older = [...result.turns].reverse();
  const existing = previous.turns[0];
  if (existing && older.at(-1)?.id === existing.id) {
    const overlap = older.pop();
    const seen = new Set(existing.items.map(item => item.id));
    const prefix = overlap.items.filter(item => !seen.has(item.id));
    return { ...previous, cursor: result.nextCursor, turns: [...older, {
      ...existing, beforeItemId: prefix.length ? overlap.beforeItemId : existing.beforeItemId, items: [...prefix, ...existing.items],
    }, ...previous.turns.slice(1)] };
  }
  return { ...previous, cursor: result.nextCursor, turns: [...older, ...previous.turns] };
}
