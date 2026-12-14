const axios = require("axios");

/**
 * complete sends one request to Gemini API and returns text of the answer
 * @param {object} p
 * @return {Promise<string>}
 */
async function complete({apiKey, model, maxTokens, system, prompt}) {
  const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        systemInstruction: {parts: [{text: system}]},
        contents: [{role: "user", parts: [{text: prompt}]}],
        generationConfig: {maxOutputTokens: maxTokens},
      },
      {
        headers: {"Content-Type": "application/json", "x-goog-api-key": apiKey},
        timeout: 280 * 1000,
      },
  );
  const candidate = response.data.candidates && response.data.candidates[0];
  if (!candidate || !candidate.content) {
    throw new Error("google: empty answer");
  }
  if (candidate.finishReason === "MAX_TOKENS") {
    throw new Error("google: answer is longer than maxTokens");
  }
  return candidate.content.parts.map((part) => part.text || "").join("");
}

module.exports = {complete};
