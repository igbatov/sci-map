// Settings of "AI check" (see ../ai_check.js).
//
// models.json is shared with the sidebar. Only list providers with working
// credentials there. Rebuild the client and redeploy functions after changes.
// API keys are not stored here but in Firebase secrets, for example:
//   firebase functions:secrets:set OPENAI_API_KEY
// For the emulator use functions/.secret.local (e.g. PROXYAPI_API_KEY=...).
const {providers, defaults} = require("./models.json");
const firstModel = (name) => providers[name] ? providers[name].models[0] : "";

module.exports = {
  provider: defaults.facts.provider,

  providers: {
    anthropic: {
      model: firstModel("anthropic"),
      effort: "medium",
      maxTokens: 32000,
      secret: "ANTHROPIC_API_KEY",
    },
    openai: {
      model: firstModel("openai"),
      maxTokens: 16000,
      secret: "OPENAI_API_KEY",
    },
    proxyapi: {
      baseURL: "https://api.proxyapi.ru/v1",
      model: firstModel("proxyapi"),
      maxTokens: 16000,
      maxTokensField: "max_completion_tokens",
      secret: "PROXYAPI_API_KEY",
    },
    google: {
      model: firstModel("google"),
      maxTokens: 16000,
      secret: "GEMINI_API_KEY",
    },
    // any server with OpenAI-compatible chat completions API (Ollama, vLLM...)
    openai_compatible: {
      baseURL: "http://localhost:11434/v1",
      model: firstModel("openai_compatible"),
      maxTokens: 16000,
      secret: "", // name of the secret with API key, if the server needs one
    },
  },

  // Keep provider-specific overrides on the server, e.g.
  // language: {...defaults.language, maxTokens: 8000}.
  modes: defaults,

  // node content longer than this is not checked
  maxContentLength: 30000,
  // AI checks per user per day
  dailyLimitPerUser: 20,
  timeoutSeconds: 300,
};
