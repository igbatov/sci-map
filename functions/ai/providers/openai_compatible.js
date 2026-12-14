const axios = require("axios");

/**
 * complete sends one request to OpenAI-compatible chat completions API
 * @param {object} p
 * @return {Promise<string>}
 */
async function complete({
  apiKey,
  baseURL,
  model,
  maxTokens,
  system,
  prompt,
  maxTokensField = "max_tokens",
}) {
  const headers = {"Content-Type": "application/json"};
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  const response = await axios.post(
      `${baseURL.replace(/\/$/, "")}/chat/completions`,
      {
        model,
        [maxTokensField]: maxTokens,
        messages: [
          {role: "system", content: system},
          {role: "user", content: prompt},
        ],
      },
      {headers, timeout: 280 * 1000},
  );
  const choice = response.data.choices && response.data.choices[0];
  if (!choice || !choice.message) {
    throw new Error("openai_compatible: empty answer");
  }
  if (choice.finish_reason === "length") {
    throw new Error("openai_compatible: answer is longer than maxTokens");
  }
  return choice.message.content || "";
}

module.exports = {complete};
