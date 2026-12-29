import { Fragment } from "react";
import { distributeFurigana } from "~/shared/japanese/japanese";

export function FuriganaText({ text, reading }: { text: string; reading?: string }) {
  const segments = distributeFurigana(text, reading);
  if (segments.map(segment => segment.text).join("") !== text) return text;

  return segments.map((segment, index) => segment.ruby ? (
    <ruby key={index} className="hk-ruby">
      {segment.text}<rt>{segment.ruby}</rt>
    </ruby>
  ) : <Fragment key={index}>{segment.text}</Fragment>);
}
