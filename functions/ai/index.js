const config = require("./config");
const {MODES, systemPrompt, buildUserPrompt, cleanResponse} = require("./prompt");

// every provider exports complete({apiKey, model, maxTokens, system, prompt, ...settings}) => text
const providers = {
  anthropic: require("./providers/anthropic"),
  openai: require("./providers/openai"),
  google: require("./providers/google"),
  openai_compatible: require("./providers/openai_compatible"),
};

/**
 * settingsFor returns provider and its settings for the check mode:
 * config.providers[provider] overridden by non-empty fields of config.modes[mode]
 * @param {string} mode
 * @return {{providerName: string, settings: object}}
 */
function settingsFor(mode) {
  const override = (config.modes && config.modes[mode]) || {};
  const providerName = override.provider || config.provider;
  const settings = {...config.providers[providerName]};
  for (const [key, value] of Object.entries(override)) {
    if (key !== "provider" && value !== "" && value !== undefined && value !== null) {
      settings[key] = value;
    }
  }
  return {providerName, settings};
}

// Firebase secrets the function needs (keys of providers used by any check)
const secrets = [...new Set(MODES
    .map((mode) => settingsFor(mode).settings.secret)
    .filter(Boolean))];

/**
 * modelFor tells which provider and model check the text in the mode (for logs)
 * @param {string} mode
 * @return {string}
 */
function modelFor(mode) {
  const {providerName, settings} = settingsFor(mode);
  return `${providerName}/${settings.model}`;
}

/**
 * improveText asks the configured AI provider to correct node content
 * @param {string} content markdown
 * @param {string} mode "facts" (facts and formulas) or "language" (spelling, grammar, punctuation)
 * @return {Promise<string>} corrected markdown
 */
async function improveText(content, mode = "facts") {
  const {providerName, settings} = settingsFor(mode);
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
    prompt: buildUserPrompt(content),
  });
  return cleanResponse(text);
}

module.exports = {improveText, secrets, MODES, settingsFor, modelFor};
