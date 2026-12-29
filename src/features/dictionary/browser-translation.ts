interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

interface BrowserTranslationSession {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface BrowserTranslator {
  availability(options: LanguagePair): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(options: LanguagePair & { signal: AbortSignal }): Promise<BrowserTranslationSession>;
}

const notificationLabel = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー・ 　]+(?:通知|お知らせ|メッセージ|コメント|リマインダー|アラート)$/u;

async function translateEnglishLabel(
  translator: BrowserTranslationSession,
  text: string,
  signal: AbortSignal,
): Promise<string> {
  // A short label can read like a sentence fragment without its UI context.
  // Leave counts, punctuation, and personal honorifics to the direct translation.
  if (text.length > 32 || !notificationLabel.test(text) || /(?:さん|様|氏)(?:から|への|の)/u.test(text)) return "";

  try {
    const contextual = await translator.translate(`「${text}」と表示されています。`, { signal });
    // Use only a single clearly delimited label. Never display the carrier sentence.
    const quoted = contextual.match(/^[^"“”]*["“]([^"“”]+)["”][^"“”]*$/u);
    return quoted?.[1].trim() || "";
  } catch {
    return "";
  }
}

export async function translateInBrowser(text: string, targetLanguage: string): Promise<string> {
  const api = (globalThis as typeof globalThis & { Translator?: BrowserTranslator }).Translator;
  if (!api || targetLanguage === "ja") return "";

  const pair = { sourceLanguage: "ja", targetLanguage };
  try {
    if (await api.availability(pair) === "unavailable") return "";

    // Creation may download a language pack and require a user gesture.
    const signal = AbortSignal.timeout(30_000);
    const translator = await api.create({ ...pair, signal });
    try {
      if (targetLanguage === "en") {
        const label = await translateEnglishLabel(translator, text, signal);
        if (label) return label;
      }
      return (await translator.translate(text, { signal })).trim();
    } finally {
      translator.destroy();
    }
  } catch {
    return "";
  }
}
