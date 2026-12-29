/**
 * Google Translate Service for Hakku.
 * Provides instant zero-configuration translation fallback when LLM is unavailable,
 * configured with explicit target language routing.
 */

import { romajiToHiragana } from "~/shared/japanese/japanese";

export interface TranslationResult {
  translation: string;
  romaji: string;
  reading: string;
}

export class GoogleTranslateService {
  private cache: Map<string, TranslationResult> = new Map();
  private maxCacheSize = 250;

  /**
   * Translate Japanese text and retrieve its phonetic romanization and hiragana reading.
   */
  async translateWithReading(
    text: string,
    targetLang: string = "vi",
    sourceLang: string = "ja"
  ): Promise<TranslationResult> {
    const result = await this.requestTranslation(text, targetLang, sourceLang);
    return { ...result, translation: result.translation || text?.trim() || "" };
  }

  /** Fetch a translation without substituting the source when the provider fails. */
  async requestTranslation(
    text: string,
    targetLang: string = "vi",
    sourceLang: string = "ja",
  ): Promise<TranslationResult> {
    if (!text || !text.trim()) return { translation: "", romaji: "", reading: "" };
    const cleanText = text.trim();
    const cacheKey = `${sourceLang}->${targetLang}:${cleanText}`;

    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
        sourceLang
      )}&tl=${encodeURIComponent(targetLang)}&dt=t&dt=rm&q=${encodeURIComponent(cleanText)}`;

      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        throw new Error(`Google Translate error status ${res.status}`);
      }

      const json = await res.json();
      let romaji = "";
      const pieces: string[] = [];

      if (Array.isArray(json) && Array.isArray(json[0])) {
        for (const segment of json[0]) {
          if (Array.isArray(segment)) {
            if (typeof segment[0] === "string") pieces.push(segment[0]);
            if (!romaji && typeof segment[3] === "string" && segment[3].trim()) {
              romaji = segment[3].trim();
            }
          }
        }
      }

      const translation = pieces.join("").trim();
      const reading = romaji ? romajiToHiragana(romaji) : "";
      const result: TranslationResult = { translation, romaji, reading };

      if (translation) {
        if (this.cache.size >= this.maxCacheSize) {
          const firstKey = this.cache.keys().next().value;
          if (firstKey) this.cache.delete(firstKey);
        }
        this.cache.set(cacheKey, result);
      }
      return result;
    } catch (err) {
      console.warn("[Hakku] Google Translate fallback request failed:", err);
    }

    return { translation: "", romaji: "", reading: "" };
  }

  /**
   * Translate Japanese text to a specified target language (e.g., 'vi', 'en').
   */
  async translate(text: string, targetLang: string = "vi", sourceLang: string = "ja"): Promise<string> {
    const result = await this.translateWithReading(text, targetLang, sourceLang);
    return result.translation;
  }

  /**
   * Translate an array of texts in batches.
   */
  async translateBatch(
    texts: string[],
    targetLang: string = "vi",
    sourceLang: string = "ja"
  ): Promise<{ id: number; text: string }[]> {
    return Promise.all(
      texts.map(async (text, i) => {
        const trans = await this.translate(text, targetLang, sourceLang);
        return { id: i, text: trans };
      })
    );
  }
}

export const googleTranslateService = new GoogleTranslateService();
