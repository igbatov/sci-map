const config = require("./config");
const catalog = require("./models.json");
const {MODES, systemPrompt, buildUserPrompt, cleanResponse, parseFacts} = require("./prompt");

// every provider exports complete({apiKey, model, maxTokens, system, prompt, ...settings}) => text
const providers = {
  anthropic: require("./providers/anthropic"),
  openai: require("./providers/openai"),
  proxyapi: require("./providers/openai_compatible"),
  google: require("./providers/google"),
  openai_compatible: require("./providers/openai_compatible"),
};

// Older clients omit both fields and use the configured default for the mode.
function validSelection(provider, model) {
  return (provider === undefined && model === undefined) ||
    (typeof provider === "string" && Object.hasOwn(catalog.providers, provider) &&
      catalog.providers[provider].models.includes(model));
}

/**
 * settingsFor returns provider and its settings for the check mode:
 * config.providers[provider] overridden by non-empty fields of config.modes[mode]
 * @param {string} mode
 * @param {object} [selection] validated provider and model from the sidebar
 * @return {{providerName: string, settings: object}}
 */
function settingsFor(mode, selection = {}) {
  const override = (config.modes && config.modes[mode]) || {};
  const defaultProvider = override.provider || config.provider;
  const providerName = selection.provider || defaultProvider;
  const settings = {...config.providers[providerName]};
  // Never carry provider-specific settings (including secrets) across providers.
  if (providerName === defaultProvider) {
    for (const [key, value] of Object.entries(override)) {
      if (key !== "provider" && value !== "" && value !== undefined && value !== null) {
        settings[key] = value;
      }
    }
  }
  if (selection.model) {
    settings.model = selection.model;
  }
  return {providerName, settings};
}

// Firebase secrets the function needs (keys of providers used by any check)
const secrets = [...new Set([
  ...MODES.map((mode) => settingsFor(mode).settings.secret),
  ...Object.keys(catalog.providers).map((name) => config.providers[name].secret),
].filter(Boolean))];

/**
 * modelFor tells which provider and model check the text in the mode (for logs)
 * @param {string} mode
 * @param {object} [selection]
 * @return {string}
 */
function modelFor(mode, selection) {
  const {providerName, settings} = settingsFor(mode, selection);
  return `${providerName}/${settings.model}`;
}

/**
 * improveText asks the configured AI provider to correct node content
 * @param {string} content markdown
 * @param {string} mode "facts" (facts and formulas) or "language" (spelling, grammar, punctuation)
 * @param {object} [selection]
 * @return {Promise<{aiContent: string, explanations?: Array<{line: number, text: string}>}>}
 */
async function improveText(content, mode = "facts", selection) {
  const {providerName, settings} = settingsFor(mode, selection);
  const provider = providers[providerName];
  if (!provider || !config.providers[providerName]) {
    throw new Error(`unknown AI provider "${providerName}" in functions/ai/config.js`);
  }
  if (!settings.model) {
    throw new Error(`model of AI provider "${providerName}" for "${mode}" check is not set in functions/ai/config.js`);
  }
  const text = await provider.complete({
    ...settings,
    apiKey: settings.secret ? process.env[settings.secret] : "",
    system: systemPrompt(mode),
    prompt: buildUserPrompt(content, mode),
  });
  return mode === "facts" ? parseFacts(content, text) : {aiContent: cleanResponse(text)};
}

module.exports = {improveText, secrets, MODES, settingsFor, modelFor, validSelection};
