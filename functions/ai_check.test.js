const test = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

// stub Anthropic SDK before anything requires it
const anthropicCalls = [];
let anthropicAnswer = null;
require.cache[require.resolve("@anthropic-ai/sdk")] = {
  id: require.resolve("@anthropic-ai/sdk"),
  filename: require.resolve("@anthropic-ai/sdk"),
  loaded: true,
  exports: {
    Anthropic: class {
      constructor(opts) {
        this.beta = {messages: {stream: (params) => {
          anthropicCalls.push({opts, params});
          return {finalMessage: async () => anthropicAnswer};
        }}};
      }
    },
  },
};

const {cleanResponse, buildUserPrompt, systemPrompt, parseFacts} = require("./ai/prompt");
const anthropic = require("./ai/providers/anthropic");
const openai = require("./ai/providers/openai");
const google = require("./ai/providers/google");
const compatible = require("./ai/providers/openai_compatible");
const ai = require("./ai");
const config = require("./ai/config");
const catalog = require("./ai/models.json");
const {GetOnAiCheckRequest} = require("./ai_check");

const P = {apiKey: "key", model: "m", maxTokens: 100, system: "sys", prompt: "text"};

let axiosCalls = [];
let axiosAnswer = null;
axios.post = async (url, body, opts) => {
  axiosCalls.push({url, body, opts});
  return {data: axiosAnswer};
};

test("cleanResponse removes code fences and article tags", () => {
  assert.strictEqual(cleanResponse("```markdown\n# A\ntext\n```"), "# A\ntext");
  assert.strictEqual(cleanResponse("<article>\nabc\n</article>"), "abc");
  assert.strictEqual(cleanResponse("  plain $x$ \n"), "plain $x$");
  assert.ok(buildUserPrompt("abc").includes("abc"));
});

const correction = {line: 1, original: "text", corrected: "fixed", explanation: "Reason"};
const factsAnswer = JSON.stringify({corrections: [correction]});

test("facts corrections preserve Markdown, repeated lines and original offsets", () => {
  const source = "text\r\n\r\ntext and $x$\r\n";
  assert.ok(buildUserPrompt(source, "facts").includes("3\ttext and $x$"));
  const json = JSON.stringify({corrections: [
    {line: 3, original: "$x$", corrected: "$\\sqrt{x}$", explanation: "Formula"},
    {...correction, line: 3},
  ]});
  assert.deepStrictEqual(parseFacts(source, "```json\n" + json + "\n```"), {
    aiContent: "text\r\n\r\nfixed and $\\sqrt{x}$\r\n",
    explanations: [{line: 3, text: "Reason"}, {line: 3, text: "Formula"}],
  });
  assert.deepStrictEqual(parseFacts(source, '{"corrections":[]}'), {aiContent: source, explanations: []});
});

test("invalid or ambiguous facts answers cannot become article text", () => {
  assert.throws(() => parseFacts("text", "not JSON"));
  assert.throws(() => parseFacts("text text", factsAnswer));
  for (const edits of [
    [correction, correction],
    [{...correction, original: "missing"}],
    [{...correction, line: 0}],
    [{...correction, explanation: " "}],
    [{...correction, corrected: "another\nline"}],
  ]) {
    assert.throws(() => parseFacts("text", JSON.stringify({corrections: edits})));
  }
});

test("anthropic adapter returns text and fails on refusal", async () => {
  anthropicAnswer = {stop_reason: "end_turn", content: [{type: "text", text: "fixed"}]};
  assert.strictEqual(await anthropic.complete({...P, effort: "medium"}), "fixed");
  const call = anthropicCalls[anthropicCalls.length - 1];
  assert.strictEqual(call.opts.apiKey, "key");
  assert.strictEqual(call.params.model, "m");
  assert.strictEqual(call.params.system, "sys");
  assert.deepStrictEqual(call.params.output_config, {effort: "medium"});

  anthropicAnswer = {stop_reason: "refusal", content: []};
  await assert.rejects(anthropic.complete(P));
  anthropicAnswer = {stop_reason: "max_tokens", content: [{type: "text", text: "cut"}]};
  await assert.rejects(anthropic.complete(P));
});

test("openai adapters send chat completions request", async () => {
  axiosCalls = [];
  axiosAnswer = {choices: [{finish_reason: "stop", message: {content: "fixed"}}]};
  assert.strictEqual(await openai.complete(P), "fixed");
  assert.strictEqual(axiosCalls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.strictEqual(axiosCalls[0].body.max_completion_tokens, 100);
  assert.strictEqual(axiosCalls[0].opts.headers.Authorization, "Bearer key");
  assert.deepStrictEqual(axiosCalls[0].body.messages.map((m) => m.role), ["system", "user"]);

  assert.strictEqual(await compatible.complete({...P, apiKey: "", baseURL: "http://h/v1/"}), "fixed");
  assert.strictEqual(axiosCalls[1].url, "http://h/v1/chat/completions");
  assert.strictEqual(axiosCalls[1].body.max_tokens, 100);
  assert.strictEqual(axiosCalls[1].opts.headers.Authorization, undefined);

  axiosAnswer = {choices: [{finish_reason: "length", message: {content: "cut"}}]};
  await assert.rejects(openai.complete(P));
});

test("proxyapi sends chat completions with its own key", async () => {
  const selection = {provider: "proxyapi", model: "openai/gpt-6.2-sol"};
  assert.ok(ai.validSelection(selection.provider, selection.model));
  assert.ok(ai.secrets.includes("PROXYAPI_API_KEY"));
  const saved = process.env.PROXYAPI_API_KEY;
  try {
    process.env.PROXYAPI_API_KEY = "proxy-key";
    axiosAnswer = {choices: [{message: {content: factsAnswer}}]};
    const result = await ai.improveText("text", "facts", selection);
    assert.strictEqual(result.aiContent, "fixed");
    const {url, body, opts} = axiosCalls.at(-1);
    assert.strictEqual(url, "https://api.proxyapi.ru/v1/chat/completions");
    assert.strictEqual(opts.headers.Authorization, "Bearer proxy-key");
    assert.strictEqual(body.model, selection.model);
    const {maxTokens} = config.providers.proxyapi;
    assert.strictEqual(body.max_completion_tokens, maxTokens);
  } finally {
    if (saved === undefined) {
      delete process.env.PROXYAPI_API_KEY;
    } else {
      process.env.PROXYAPI_API_KEY = saved;
    }
  }
});

test("google adapter sends generateContent request", async () => {
  axiosCalls = [];
  axiosAnswer = {candidates: [{finishReason: "STOP", content: {parts: [{text: "fi"}, {text: "xed"}]}}]};
  assert.strictEqual(await google.complete(P), "fixed");
  assert.ok(axiosCalls[0].url.endsWith("/models/m:generateContent"));
  assert.strictEqual(axiosCalls[0].opts.headers["x-goog-api-key"], "key");
  assert.strictEqual(axiosCalls[0].body.generationConfig.maxOutputTokens, 100);
});

test("every check has a model and secrets of all used providers are requested", () => {
  assert.ok(!ai.secrets.includes("ANTHROPIC_API_KEY"));
  const expected = new Set();
  for (const [name, provider] of Object.entries(catalog.providers)) {
    assert.ok(provider.models.length);
    const secret = config.providers[name].secret;
    if (secret) {
      expected.add(secret);
    }
  }
  for (const mode of ai.MODES) {
    const {providerName, settings} = ai.settingsFor(mode);
    assert.ok(config.providers[providerName], `provider of ${mode}`);
    assert.ok(settings.model, `model of ${mode}`);
    assert.ok(ai.validSelection(providerName, settings.model));
    assert.deepStrictEqual(catalog.defaults[mode], {provider: providerName, model: settings.model});
    if (settings.secret) {
      expected.add(settings.secret);
    }
  }
  assert.deepStrictEqual(new Set(ai.secrets), expected);
});

test("check settings override provider settings", () => {
  const saved = config.modes;
  try {
    config.modes = {
      facts: {},
      language: {model: "small-model", effort: "low", maxTokens: ""},
    };
    const base = config.providers[config.provider];
    assert.deepStrictEqual(ai.settingsFor("facts").settings, base);
    const language = ai.settingsFor("language");
    assert.strictEqual(language.providerName, config.provider);
    assert.strictEqual(language.settings.model, "small-model");
    assert.strictEqual(language.settings.effort, "low");
    // empty value is taken from provider settings
    assert.strictEqual(language.settings.maxTokens, base.maxTokens);

    // another provider for one check
    config.modes = {language: {provider: "anthropic", model: "claude-haiku-5-5"}};
    const other = ai.settingsFor("language");
    assert.strictEqual(other.providerName, "anthropic");
    assert.strictEqual(other.settings.model, "claude-haiku-5-5");
    assert.strictEqual(other.settings.secret, config.providers.anthropic.secret);
    assert.strictEqual(ai.modelFor("language"), "anthropic/claude-haiku-5-5");
  } finally {
    config.modes = saved;
  }
});

test("language check is sent with its own model", async () => {
  const saved = config.modes;
  anthropicAnswer = {stop_reason: "end_turn", content: [{type: "text", text: "ok"}]};
  try {
    config.modes = {language: {provider: "anthropic", model: "claude-haiku-5-5", effort: "low"}};
    await ai.improveText("text", "language");
    const call = anthropicCalls[anthropicCalls.length - 1];
    assert.strictEqual(call.params.model, "claude-haiku-5-5");
    assert.deepStrictEqual(call.params.output_config, {effort: "low"});
    assert.strictEqual(call.params.system, systemPrompt("language"));
  } finally {
    config.modes = saved;
  }
});

/**
 * fakeDB imitates the part of realtime database API used by the trigger
 * @param {object} data path => value
 * @return {object}
 */
function fakeDB(data) {
  return {
    data,
    ref(path) {
      return {
        get: async () => ({val: () => (data[path] === undefined ? null : data[path])}),
        set: async (v) => {
          data[path] = v;
        },
        transaction: async (fn) => {
          const v = fn(data[path] === undefined ? null : data[path]);
          if (v === undefined) {
            return {committed: false};
          }
          data[path] = v;
          return {committed: true};
        },
      };
    },
  };
}

const run = (db, request) => GetOnAiCheckRequest(db).run(
    {after: {val: () => request}},
    {params: {uid: "u1"}},
);

test("trigger uses the selected provider and model with the requested check prompt", async () => {
  const db = fakeDB({
    "user_data/u1/map_editor": "true",
    "node_content/n1/content": "text",
  });
  const selection = {provider: "proxyapi", model: catalog.providers.proxyapi.models[0]};
  axiosAnswer = {choices: [{finish_reason: "stop", message: {content: "fixed"}}]};
  await run(db, {nodeID: "n1", requestID: "r1", mode: "language", ...selection});
  assert.strictEqual(db.data["ai_check/u1/result"].aiContent, "fixed");
  assert.strictEqual(db.data["ai_check/u1/result"].explanations, undefined);
  const {body} = axiosCalls.at(-1);
  assert.strictEqual(body.model, selection.model);
  assert.strictEqual(body.messages[0].content, systemPrompt("language"));
  assert.strictEqual(body.max_completion_tokens, config.providers.proxyapi.maxTokens);
  assert.strictEqual(ai.modelFor("language", selection), "proxyapi/" + selection.model);

  axiosAnswer = {choices: [{finish_reason: "stop", message: {content: factsAnswer}}]};
  await run(db, {nodeID: "n1", requestID: "r2", mode: "facts", ...catalog.defaults.language});
  assert.strictEqual(db.data["ai_check/u1/result"].aiContent, "fixed");
  assert.deepStrictEqual(db.data["ai_check/u1/result"].explanations, [{line: 1, text: "Reason"}]);
  assert.strictEqual(axiosCalls.at(-1).body.model, catalog.defaults.language.model);
  assert.strictEqual(axiosCalls.at(-1).body.messages[0].content, systemPrompt("facts"));
});

test("trigger rejects invalid selections before spending quota", async () => {
  const db = fakeDB({"user_data/u1/map_editor": "true", "node_content/n1/content": "text"});
  for (const selection of [
    {provider: "openai"},
    {model: "gpt-6.3-astra"},
    {provider: "openai", model: "claude-opus-5-5"},
    {provider: "anthropic", model: "claude-opus-5-5"},
    {provider: "google", model: "unconfigured"},
    {provider: "constructor", model: "unknown"},
    {provider: ["openai"], model: "gpt-6.3-astra"},
  ]) {
    await run(db, {nodeID: "n1", requestID: "r1", ...selection});
    assert.strictEqual(db.data["ai_check/u1/result"].status, "error");
  }
  assert.ok(!Object.keys(db.data).some((path) => path.startsWith("ai_check/u1/usage/")));
});

test("trigger writes AI result for map editor", async () => {
  const origImprove = ai.improveText;
  ai.improveText = async (content) => ({aiContent: content.replace("produces", "produce")});
  try {
    const db = fakeDB({
      "user_data/u1/map_editor": "true",
      "node_content/n1/content": "They produces ATP.",
    });
    await run(db, {nodeID: "n1", requestID: "r1"});
    const result = db.data["ai_check/u1/result"];
    assert.strictEqual(result.status, "done");
    assert.strictEqual(result.requestID, "r1");
    assert.strictEqual(result.baseContent, "They produces ATP.");
    assert.strictEqual(result.aiContent, "They produce ATP.");
  } finally {
    ai.improveText = origImprove;
  }
});

test("trigger refuses non editors and enforces daily limit", async () => {
  const origImprove = ai.improveText;
  ai.improveText = async (content) => ({aiContent: content});
  try {
    const db = fakeDB({"node_content/n1/content": "text"});
    await run(db, {nodeID: "n1", requestID: "r1"});
    assert.strictEqual(db.data["ai_check/u1/result"].status, "error");

    db.data["user_data/u1/map_editor"] = "true";
    const day = new Date().toISOString().slice(0, 10);
    db.data[`ai_check/u1/usage/${day}`] = config.dailyLimitPerUser;
    await run(db, {nodeID: "n1", requestID: "r2"});
    assert.strictEqual(db.data["ai_check/u1/result"].status, "error");
    assert.strictEqual(db.data["ai_check/u1/result"].requestID, "r2");
  } finally {
    ai.improveText = origImprove;
  }
});

test("trigger reports AI failure as error result", async () => {
  const origImprove = ai.improveText;
  ai.improveText = async () => {
    throw new Error("network");
  };
  try {
    const db = fakeDB({
      "user_data/u1/map_editor": "true",
      "node_content/n1/content": "text",
    });
    await run(db, {nodeID: "n1", requestID: "r3"});
    assert.strictEqual(db.data["ai_check/u1/result"].status, "error");
  } finally {
    ai.improveText = origImprove;
  }
});

test("facts and language checks have separate prompts", () => {
  const facts = systemPrompt("facts");
  const language = systemPrompt("language");
  assert.ok(facts.includes("LaTeX formula"));
  assert.ok(facts.includes("Do not fix spelling, grammar, punctuation"));
  assert.ok(language.includes("Fix only spelling, grammar and punctuation"));
  assert.ok(language.includes("do not touch formulas"));
  assert.ok(facts.includes("explanation"));
  assert.ok(language.includes("Reply with the full corrected article"));
  for (const p of [facts, language]) {
    assert.ok(p.includes("Keep all Markdown as it is"));
  }
  assert.throws(() => systemPrompt("style"));
});

test("improveText sends prompt of the chosen mode", async () => {
  anthropicAnswer = {stop_reason: "end_turn", content: [{type: "text", text: factsAnswer}]};
  axiosAnswer = {
    choices: [{finish_reason: "stop", message: {content: factsAnswer}}],
    candidates: [{finishReason: "STOP", content: {parts: [{text: factsAnswer}]}}],
  };
  const settings = config.providers[config.provider];
  if (!settings.model) {
    return; // provider is not configured
  }
  const lastSystem = () => {
    if (config.provider === "anthropic") {
      return anthropicCalls[anthropicCalls.length - 1].params.system;
    }
    const body = axiosCalls[axiosCalls.length - 1].body;
    return body.messages ? body.messages[0].content : body.systemInstruction.parts[0].text;
  };
  await ai.improveText("text", "language");
  assert.strictEqual(lastSystem(), systemPrompt("language"));
  await ai.improveText("text");
  assert.strictEqual(lastSystem(), systemPrompt("facts"));
});

test("trigger passes check mode to AI and refuses unknown modes", async () => {
  const origImprove = ai.improveText;
  const modes = [];
  ai.improveText = async (content, mode) => {
    modes.push(mode);
    return {aiContent: content + " fixed"};
  };
  try {
    const db = fakeDB({
      "user_data/u1/map_editor": "true",
      "node_content/n1/content": "text",
    });
    await run(db, {nodeID: "n1", requestID: "r1", mode: "language"});
    assert.strictEqual(db.data["ai_check/u1/result"].mode, "language");
    await run(db, {nodeID: "n1", requestID: "r2"});
    assert.strictEqual(db.data["ai_check/u1/result"].mode, "facts");
    assert.deepStrictEqual(modes, ["language", "facts"]);

    await run(db, {nodeID: "n1", requestID: "r3", mode: "style"});
    assert.strictEqual(db.data["ai_check/u1/result"].status, "error");
    assert.strictEqual(modes.length, 2);
  } finally {
    ai.improveText = origImprove;
  }
});
