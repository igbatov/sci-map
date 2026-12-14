const config = require("./config");
const {SYSTEM_PROMPT, buildUserPrompt, cleanResponse} = require("./prompt");

// every provider exports complete({apiKey, model, maxTokens, system, prompt, ...settings}) => text
const providers = {
  anthropic: require("./providers/anthropic"),
  openai: require("./providers/openai"),
  google: require("./providers/google"),
  openai_compatible: require("./providers/openai_compatible"),
};

const settings = config.providers[config.provider];

// Firebase secrets the function needs (only the chosen provider's key)
const secrets = settings && settings.secret ? [settings.secret] : [];

/**
 * improveText asks the configured AI provider to correct node content
 * @param {string} content markdown
 * @return {Promise<string>} corrected markdown
 */
async function improveText(content) {
  const provider = providers[config.provider];
  if (!provider || !settings) {
    throw new Error(`unknown AI provider "${config.provider}" in functions/ai/config.js`);
  }
  if (!settings.model) {
    throw new Error(`model of AI provider "${config.provider}" is not set in functions/ai/config.js`);
  }
  const text = await provider.complete({
    ...settings,
    apiKey: settings.secret ? process.env[settings.secret] : "",
    system: SYSTEM_PROMPT,
    prompt: buildUserPrompt(content),
  });
  return cleanResponse(text);
}

module.exports = {improveText, secrets};
