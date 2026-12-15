// Settings of "AI check" (see ../ai_check.js).
//
// `provider` selects which AI is used. To switch, change it and redeploy functions.
// Model of the chosen provider must be set.
// API keys are not stored here but in Firebase secrets, for example:
//   firebase functions:secrets:set ANTHROPIC_API_KEY
// For the emulator put them into functions/.secret.local (ANTHROPIC_API_KEY=...).
module.exports = {
  provider: "openai",

  providers: {
    anthropic: {
      model: "claude-opus-5-5",
      effort: "medium",
      maxTokens: 32000,
      secret: "ANTHROPIC_API_KEY",
    },
    openai: {
      model: "gpt-6.3-astra", // set OpenAI model id before use
      maxTokens: 16000,
      secret: "OPENAI_API_KEY",
    },
    google: {
      model: "", // set Gemini model id before use
      maxTokens: 16000,
      secret: "GEMINI_API_KEY",
    },
    // any server with OpenAI-compatible chat completions API (Ollama, vLLM...)
    openai_compatible: {
      baseURL: "http://localhost:11434/v1",
      model: "", // set model name before use
      maxTokens: 16000,
      secret: "", // name of the secret with API key, if the server needs one
    },
  },

  // node content longer than this is not checked
  maxContentLength: 30000,
  // AI checks per user per day
  dailyLimitPerUser: 20,
  timeoutSeconds: 300,
};
