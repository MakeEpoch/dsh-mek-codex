// Codex inlines the generated image bytes in result. The chat renders the operation metadata.
export function withoutGeneratedImageResult(item) {
  if (item?.type !== 'imageGeneration' || item.result == null) return item;
  const { result: _result, ...metadata } = item;
  return metadata;
}

export function withoutGeneratedImageResults(turn) {
  if (!Array.isArray(turn?.items) || !turn.items.some(item => item?.type === 'imageGeneration' && item.result != null)) return turn;
  return { ...turn, items: turn.items.map(withoutGeneratedImageResult) };
}
