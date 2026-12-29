const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loader } = require("./load-typescript.cjs");

const { translateInBrowser } = loader()("src/features/dictionary/browser-translation.ts");

async function withTranslator(respond, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Translator");
  const calls = [];
  let sessions = 0;
  let finished = 0;
  Object.defineProperty(globalThis, "Translator", {
    configurable: true,
    value: {
      availability: async () => "available",
      async create({ sourceLanguage, targetLanguage }) {
        assert.equal(sourceLanguage, "ja");
        sessions++;
        return {
          async translate(text) {
            calls.push([targetLanguage, text]);
            return respond(text);
          },
          destroy() { finished++; },
        };
      },
    },
  });
  try {
    await run(calls);
    assert.equal(finished, sessions);
  } finally {
    if (original) Object.defineProperty(globalThis, "Translator", original);
    else Reflect.deleteProperty(globalThis, "Translator");
  }
}

test("short English UI labels use context and display only the translated quote", async () => {
  const labels = new Map([
    ["「件の新しい通知」と表示されています。", 'It says "New Notifications".'],
    ["「未読メッセージ」と表示されています。", "The screen shows “Unread messages”."],
  ]);
  await withTranslator(text => labels.get(text), async calls => {
    assert.equal(await translateInBrowser("件の新しい通知", "en"), "New Notifications");
    assert.equal(await translateInBrowser("未読メッセージ", "en"), "Unread messages");
    assert.deepEqual(calls, [...labels.keys()].map(text => ["en", text]));
  });
});

test("unclear context output falls back to translating the original text", async () => {
  await withTranslator(text => text.startsWith("「") ? "The message is shown" : "Unread comments", async calls => {
    assert.equal(await translateInBrowser("未読コメント", "en"), "Unread comments");
    assert.deepEqual(calls, [["en", "「未読コメント」と表示されています。"], ["en", "未読コメント"]]);
  });
});

test("counts, complete sentences, and other target languages go directly to the translator", async () => {
  const examples = [
    ["３件の新しい通知", "en"],
    ["田中さんからの新しいメッセージ", "en"],
    ["新しい通知があります。", "en"],
    ["「新しい通知」", "en"],
    ["未読メッセージ", "fr"],
  ];
  await withTranslator(() => "Translated", async calls => {
    for (const [text, target] of examples) assert.equal(await translateInBrowser(text, target), "Translated");
    assert.deepEqual(calls, examples.map(([text, target]) => [target, text]));
  });
});
