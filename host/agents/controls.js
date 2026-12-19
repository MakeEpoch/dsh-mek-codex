import { badRequest } from '../helpers.js';

const label = (value, fallback) => (typeof value === 'string' && value ? value : fallback);
const unsafe =
  /^(yolo|bypass[-_ ]?permissions|dangerously[-_ ]?skip[-_ ]?permissions|unrestricted|full[-_ ]?access)$/i;
function control(id, name, category, current, values, method = 'config') {
  const seen = new Set();
  const options = [];
  for (const row of values) {
    const value = row?.value;
    if (typeof value !== 'string' || seen.has(value)) continue;
    seen.add(value);
    if (category === 'mode' && unsafe.test(value)) continue;
    options.push({ value, name: label(row.name, value), description: label(row.description, '') });
  }
  return { id, name, category, current, options, method };
}

export function acpControls(info) {
  const controls = [];
  for (const item of info.configOptions || []) {
    if (!item?.id || typeof item.id !== 'string') continue;
    const category = item.category || item.id;
    const name = label(item.name, item.id);
    if (item.type === 'boolean' && typeof item.currentValue === 'boolean') {
      if (!unsafe.test(item.id))
        controls.push({
          id: item.id,
          name,
          category,
          current: item.currentValue,
          method: 'config',
          options: [
            { value: false, name: '关' },
            { value: true, name: '开' },
          ],
        });
    } else if (Array.isArray(item.options)) {
      const rows = item.options.flatMap((o) => o.options ?? [o]);
      controls.push(control(item.id, name, category, item.currentValue, rows));
    }
  }
  // Do not duplicate deprecated modes: Pi also exposes thinking levels there.
  if (!info.configOptions?.length) {
    if (info.models?.availableModels)
      controls.push(
        control(
          'model',
          'Model',
          'model',
          info.models.currentModelId,
          info.models.availableModels.map((m) => ({ ...m, value: m.modelId })),
          'model',
        ),
      );
    if (info.modes?.availableModes)
      controls.push(
        control(
          'mode',
          'Mode',
          'mode',
          info.modes.currentModeId,
          info.modes.availableModes.map((m) => ({ ...m, value: m.id })),
          'mode',
        ),
      );
  }
  return controls.filter((c) => c.options.length);
}

export function claudeControls(models, choices = {}) {
  const select = (id, category, values) =>
    control(
      id,
      id,
      category,
      choices[id] || '',
      Object.entries(values).map(([value, name]) => ({ value, name })),
      'claude',
    );
  return [
    select('model', 'model', {
      '': '默认模型',
      ...Object.fromEntries((models || ['sonnet', 'opus', 'haiku']).map((m) => [m, m])),
    }),
    select('effort', 'thought_level', {
      '': '默认',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      xhigh: 'Extra',
      max: 'Max',
    }),
    select('mode', 'mode', { '': 'Default', plan: 'Plan', acceptEdits: 'Accept edits' }),
  ];
}

export function checkOption(controls, id, value) {
  const item = controls?.find((c) => c.id === id);
  if (!item?.options.some((o) => o.value === value)) throw badRequest('选项已变化或不可用，请重新选择');
  return item;
}
