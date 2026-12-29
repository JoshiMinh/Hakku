import { useCallback, useEffect, useRef, useState } from "react";
import { Languages, RefreshCw, Trash2, Volume2 } from "lucide-react";
import { analyzeLocal } from "./background-analysis";
import { translateInBrowser } from "./browser-translation";
import { groupDictionaryResults } from "./dictionary-display";
import { FuriganaText } from "./furigana-text";
import { googleTranslateService } from "./google-translate";
import { ttsService } from "~/shared/browser/tts-service";
import { getLanguageConfig, t as translateLabel, useTranslation } from "~/shared/locales";
import { resolveHanViet } from "~/shared/japanese/hanviet-dict";
import type { AnalyzeResponse, TokenAnalysis } from "./types";

interface TranslateResult extends AnalyzeResponse {
  translation: string;
  targetLanguage: string;
}

async function requestTranslation(text: string, language: string): Promise<string> {
  const localTranslation = await translateInBrowser(text.trim(), language);
  if (localTranslation) return localTranslation;
  const result = await googleTranslateService.requestTranslation(text, getLanguageConfig(language).googleTranslateCode);
  return result.translation;
}

export function LoadingSpinner({ text = "Analyzing..." }: { text?: string }) {
  return (
    <div className="hk-loading">
      <RefreshCw
        size={22}
        className="hk-loading__spinner hk-spin"
        style={{ color: "var(--hk-accent-primary)" }}
      />
      <span>{text}</span>
    </div>
  );
}

export function TranslateQuickView() {
  const { t, lang, showHanViet } = useTranslation();
  const [inputText, setInputText] = useState("");
  const [result, setResult] = useState<TranslateResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const shortcut =
    typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
      ? "⌘+Enter"
      : "Ctrl+Enter";
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const handleTranslate = useCallback(
    async (text?: string) => {
      const textToAnalyze = text ?? inputText;
      if (!textToAnalyze.trim()) return;

      const requestId = ++requestIdRef.current;
      setLoading(true);
      setRetrying(false);
      setError(null);
      setResult(null);

      try {
        const [analysis, translation] = await Promise.all([
          analyzeLocal(textToAnalyze, true, lang),
          requestTranslation(textToAnalyze, lang),
        ]);
        if (requestId === requestIdRef.current) {
          setResult({ ...analysis, translation, targetLanguage: lang });
        }
      } catch (e) {
        if (requestId === requestIdRef.current) {
          setError(e instanceof Error ? e.message : translateLabel("popup_error_generic", lang));
        }
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [inputText, lang],
  );

  useEffect(() => {
    const listener = (message: { type: string; payload: { text: string } }) => {
      if (message.type === "TEXT_SELECTED" && message.payload?.text) {
        setInputText(message.payload.text);
        void handleTranslate(message.payload.text);
      }
    };
    chrome.runtime?.onMessage?.addListener(listener);
    return () => chrome.runtime?.onMessage?.removeListener(listener);
  }, [handleTranslate]);

  const retryTranslation = async () => {
    if (!result || retrying) return;
    const requestId = ++requestIdRef.current;
    setRetrying(true);
    try {
      const translation = await requestTranslation(result.text, result.targetLanguage);
      if (requestId === requestIdRef.current) setResult({ ...result, translation });
    } finally {
      if (requestId === requestIdRef.current) setRetrying(false);
    }
  };

  const tokens = result?.tokens ?? [];
  const chips = new Map<string, TokenAnalysis>();
  for (const token of tokens) {
    if (!token.is_japanese || !token.surface) continue;
    const key = JSON.stringify([token.surface, token.dictionary_form || token.surface, token.reading.hiragana, token.dictionary_reading]);
    if (!chips.has(key)) chips.set(key, token);
  }
  const dictionaryResults = groupDictionaryResults(tokens);

  return (
    <div className="hk-content hk-fade-in hk-translate-view">
      <div className="hk-translate-editor">
        <label className="hk-sr-only" htmlFor="popup-text">
          {t("popup_input_label")}
        </label>
        <textarea
          id="popup-text"
          rows={4}
          className="hk-translate-editor__input"
          ref={inputRef}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={t("popup_input_placeholder")}
          aria-describedby="popup-translate-shortcut"
          spellCheck={false}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.ctrlKey || e.metaKey) &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              if (!loading) void handleTranslate();
            }
          }}
        />

        <div className="hk-translate-editor__actions">
          <div className="hk-translate-editor__tools">
            <kbd
              id="popup-translate-shortcut"
              className="hk-translate-editor__shortcut"
            >
              {shortcut}
            </kbd>
            {inputText && (
              <button
                type="button"
                onClick={() => {
                  requestIdRef.current += 1;
                  setInputText("");
                  setResult(null);
                  setError(null);
                  setLoading(false);
                  setRetrying(false);
                  inputRef.current?.focus();
                }}
                className="hk-translate-editor__clear"
                title={t("popup_clear_text")}
                aria-label={t("popup_clear_text")}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleTranslate()}
            disabled={loading || !inputText.trim()}
            className="hk-btn hk-btn--primary hk-translate-editor__submit"
          >
            {loading ? (
              <RefreshCw size={15} className="hk-spin" aria-hidden="true" />
            ) : (
              <Languages size={15} aria-hidden="true" />
            )}
            {loading ? t("popup_analyzing") : t("popup_btn_translate")}
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: "10px 12px",
            background: "rgba(232, 93, 117, 0.1)",
            borderLeft: "3px solid var(--hk-accent-crimson)",
            color: "var(--hk-text-primary)",
            fontSize: 13,
            borderRadius: "8px",
            marginBottom: "16px",
          }}
          role="alert"
        >
          <div>{error}</div>
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-live="polite"
          style={{
            textAlign: "center",
            padding: "28px 0",
            color: "var(--hk-text-muted)",
          }}
        >
          <RefreshCw
            size={22}
            className="hk-spin"
            style={{ color: "var(--hk-accent-primary)", marginBottom: "8px" }}
          />
          <div style={{ fontSize: "13px" }}>{t("popup_analyzing")}</div>
        </div>
      )}

      {result && (
        <div className="hk-translate-result">
          <div className="hk-translate-result__line hk-translate-result__line--source">
            <span className="hk-translate-result__text" lang="ja">
              {result.tokens.map(token => token.surface).join("") === result.text
                ? result.tokens.map((token, index) => (
                  <FuriganaText key={index} text={token.surface} reading={token.reading.hiragana} />
                ))
                : result.text}
            </span>
            <button
              type="button"
              onClick={() => ttsService.playJapanese(result.text)}
              className="hk-btn-icon-subtle"
              title={t("def_play_audio_jp")}
            >
              <Volume2 size={14} aria-hidden="true" />
            </button>
          </div>

          <div className={`hk-translate-result__line hk-translate-result__line--${result.translation ? "translation" : "unavailable"}`}>
            {result.translation ? (
              <>
                <span className="hk-translate-result__text" lang={result.targetLanguage}>{result.translation}</span>
                <button
                  type="button"
                  onClick={() => ttsService.playTargetLanguage(result.translation, result.targetLanguage)}
                  className="hk-btn-icon-subtle"
                  title={t("def_play_audio_trans")}
                >
                  <Volume2 size={14} aria-hidden="true" />
                </button>
              </>
            ) : (
              <>
                <span role="status">{t(retrying ? "popup_analyzing" : "popup_translation_unavailable")}</span>
                <button
                  type="button"
                  className="hk-btn hk-translate-result__retry"
                  onClick={() => void retryTranslation()}
                  disabled={retrying}
                >
                  <RefreshCw size={14} className={retrying ? "hk-spin" : undefined} aria-hidden="true" />
                  {t("popup_translation_retry")}
                </button>
              </>
            )}
          </div>

          {chips.size > 0 && (
            <div className="hk-translate-result__chips" lang="ja">
              {[...chips].map(([key, token]) => (
                <div key={key} className="hk-translate-result__chip">
                  <strong>{token.surface}</strong>
                  {token.dictionary_form && token.dictionary_form !== token.surface && <span>{token.dictionary_form}</span>}
                </div>
              ))}
            </div>
          )}

          {dictionaryResults.length > 0 && (
            <section className="hk-translate-result__dictionary" aria-labelledby="translate-dictionary-heading">
              <h2 id="translate-dictionary-heading" className="hk-dict-label">{t("def_dict_label")}</h2>
              <dl>
                {dictionaryResults.map(({ key, token, senses }) => {
                  const hanViet = showHanViet && resolveHanViet(token.dictionary_form, token.vietnamese_sound, token.surface);
                  return (
                    <div key={key} className="hk-translate-result__entry">
                      <dt>
                        <strong lang="ja">{token.dictionary_form || token.surface}</strong>
                        {hanViet && <span className="hk-translate-result__hanviet"> [{hanViet}]</span>}
                      </dt>
                      <dd>
                        {senses.map((sense, index) => <div key={index}>{sense.glosses.join("; ")}</div>)}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          )}
        </div>
      )}

      {!result && !loading && !error && (
        <div className="hk-popup-empty">
          <Languages size={28} aria-hidden="true" />
          {t("popup_empty_state")}
        </div>
      )}
    </div>
  );
}
