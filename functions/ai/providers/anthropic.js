const {Anthropic} = require("@anthropic-ai/sdk");

/**
 * complete sends one request to Claude and returns text of the answer
 * @param {object} p
 * @return {Promise<string>}
 */
async function complete({apiKey, model, effort, maxTokens, system, prompt}) {
  const client = new Anthropic({apiKey});
  const message = await client.beta.messages
    .stream({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{role: "user", content: prompt}],
      output_config: {effort},
      // if the model declines, the request is retried on a fallback model
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    })
    .finalMessage();

  if (message.stop_reason === "refusal") {
    throw new Error("anthropic: model refused to answer");
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error("anthropic: answer is longer than maxTokens");
  }
  return message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
}

module.exports = {complete};
