import { TEXTS } from "./texts.gen";

/** Текст з texts/uk.md з підстановками {{var}}. Немає ключа — помилка (ловлять тести). */
export function t(key: string, vars: Record<string, string | number> = {}): string {
  const s = TEXTS[key];
  if (s === undefined) throw new Error(`missing text: ${key}`);
  return s.replace(/\{\{(\w+)\}\}/g, (_, v) => (v in vars ? String(vars[v]) : `{{${v}}}`));
}

export const has = (key: string) => key in TEXTS;
