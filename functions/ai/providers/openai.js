const compatible = require("./openai_compatible");

/**
 * complete sends one request to OpenAI chat completions API
 * @param {object} p
 * @return {Promise<string>}
 */
async function complete(p) {
  return compatible.complete({
    ...p,
    baseURL: "https://api.openai.com/v1",
    maxTokensField: "max_completion_tokens",
  });
}

module.exports = {complete};
