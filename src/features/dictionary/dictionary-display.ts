import type { DictionaryEntry, TokenAnalysis } from "./types";

function glossKey(gloss: string): string {
  return gloss.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function displaySenses(definitions: DictionaryEntry[]): DictionaryEntry[] {
  const senses = new Map<string, DictionaryEntry>();
  for (const definition of definitions) {
    const glosses = new Map<string, string>();
    for (const gloss of definition.glosses) {
      const key = glossKey(gloss);
      if (key && !glosses.has(key)) glosses.set(key, gloss.trim());
    }

    // Prefer the qualified gloss when this sense also lists the same bare term.
    for (const key of glosses.keys()) {
      const qualifier = key.match(/^(.+) \([^()]+\)$/u);
      if (qualifier) glosses.delete(qualifier[1]);
    }
    if (glosses.size === 0) continue;

    const key = JSON.stringify([
      [...glosses.keys()].sort(), [...definition.pos].sort(), definition.field, [...definition.misc].sort(),
    ]);
    if (!senses.has(key)) senses.set(key, { ...definition, glosses: [...glosses.values()] });
  }
  return [...senses.values()];
}

export function groupDictionaryResults(tokens: TokenAnalysis[]) {
  const entries = new Map<string, { token: TokenAnalysis; definitions: DictionaryEntry[] }>();
  for (const token of tokens) {
    if (!token.definitions.length) continue;
    const headword = token.dictionary_form || token.surface;
    const reading = token.dictionary_reading || (token.surface === headword ? token.reading.hiragana : "");
    const key = JSON.stringify([headword, reading]);
    const entry = entries.get(key);
    if (entry) entry.definitions.push(...token.definitions);
    else entries.set(key, { token, definitions: [...token.definitions] });
  }

  return [...entries].flatMap(([key, { token, definitions }]) => {
    const senses = displaySenses(definitions);
    return senses.length ? [{ key, token, senses }] : [];
  });
}
