import { foldText } from '../search-text.js';

export const visibleName = "(scope='global' OR (scope='user' AND user_id IS ?))";
export const aliasMatch = `id IN (SELECT target_id FROM catalog_names WHERE ${visibleName} AND fold LIKE ?)`;

export function requestLocale(value) {
  return String(value || 'en').split(/[,;]/)[0].trim().toLowerCase().replaceAll('_','-');
}

export function localeNames(names, locale) {
  const language = requestLocale(locale).split('-')[0];
  return names.filter(n => n.locale.toLowerCase().split('-')[0] === language);
}

export function namedRow(row, all, locale) {
  const names = localeNames(all,locale);
  // Every model-proposed name the owner accepted (llm, v2's llm-senior, ...)
  // ranks after the source's own translation; llm-normalized before it.
  const rank = source => source === 'llm-normalized' ? 'llm-normalized' : source.startsWith('llm') ? 'llm' : source;
  const preferred = ['owner','llm-normalized','catalog','llm']
    .map(source => names.find(n => n.kind === 'name' && rank(n.source) === source)).find(Boolean);
  return {...row,names,display_name:preferred?.text ?? row.name,
    aliases:[...new Set(all.map(n => n.text))]};
}

export function aliasInput(body) {
  if (typeof body?.text !== 'string') return null;
  const text = body.text.trim();
  const locale = requestLocale(body.locale);
  if (!text || text.length > 200 || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(locale)) return null;
  return { text, fold:foldText(text), locale };
}

export const insertAlias = `INSERT INTO exercise_names(id,exercise_id,locale,text,fold,kind,scope,user_id,source)
  VALUES(?,?,?,?,?,'alias','user',?,'user')`;
export const deleteAlias = `UPDATE exercise_names SET deleted_at=datetime('now'),updated_at=datetime('now')
  WHERE id=? AND exercise_id=? AND scope='user' AND user_id IS ? AND deleted_at IS NULL`;

export function groupNames(rows) {
  const byExercise = new Map();
  for (const {target_id, ...name} of rows) {
    if (!byExercise.has(target_id)) byExercise.set(target_id, []);
    byExercise.get(target_id).push(name);
  }
  return byExercise;
}

export function aliasId(owner, clientKey, generate) {
  const key = typeof clientKey === 'string' && /^[a-z0-9-]{8,80}$/i.test(clientKey) ? clientKey : generate();
  return `u${owner ?? 'solo'}.${key}`;
}
