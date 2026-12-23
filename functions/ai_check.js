const functions = require("firebase-functions/v1");
const {logger} = functions;
const config = require("./ai/config");
const ai = require("./ai");

// [START GetOnAiCheckRequest]
// Listens for /ai_check/{uid}/request (written by client when user pushes "AI check" button),
// asks AI to correct node content and writes the result to /ai_check/{uid}/result.
// Client recognises its result by requestID.
exports.GetOnAiCheckRequest = (db) => functions
    .runWith({
      secrets: ai.secrets,
      timeoutSeconds: config.timeoutSeconds,
      memory: "512MB",
    })
    .database.ref("/ai_check/{uid}/request")
    .onWrite(async (change, context) => {
      const request = change.after.val();
      if (!request) {
        return null;
      }
      const uid = context.params.uid;
      const {nodeID, requestID, provider, model} = request;
      // what to check: "facts" (facts and formulas) or "language" (spelling, grammar, punctuation)
      const mode = request.mode || "facts";
      const resultRef = db.ref(`ai_check/${uid}/result`);
      const fail = (error) => resultRef.set({
        requestID: requestID || "",
        nodeID: nodeID || "",
        status: "error",
        error,
        finishedAt: Date.now(),
      });

      if (typeof nodeID !== "string" || !nodeID ||
          typeof requestID !== "string" || !requestID ||
          !ai.MODES.includes(mode)) {
        return fail("Bad request.");
      }
      if (!ai.validSelection(provider, model)) {
        return fail("This provider and model are unavailable. Please choose another model.");
      }
      const selection = {provider, model};

      // database rules check it too, but AI calls cost money - check again
      const editor = await db.ref(`user_data/${uid}/map_editor`).get();
      if (editor.val() !== "true") {
        return fail("AI check is available only for map editors.");
      }

      const day = new Date().toISOString().slice(0, 10);
      const usage = await db.ref(`ai_check/${uid}/usage/${day}`)
          .transaction((count) => {
            if ((count || 0) >= config.dailyLimitPerUser) {
              return; // abort
            }
            return (count || 0) + 1;
          });
      if (!usage.committed) {
        return fail(`You have used all ${config.dailyLimitPerUser} AI checks for today. Please try again tomorrow.`);
      }

      const contentSnap = await db.ref(`node_content/${nodeID}/content`).get();
      const content = contentSnap.val() || "";
      if (!content.trim()) {
        return fail("There is no text to check.");
      }
      if (content.length > config.maxContentLength) {
        return fail("The text is too long for AI check.");
      }

      await resultRef.set({requestID, nodeID, status: "running", startedAt: Date.now()});
      const processCtx = {uid, nodeID, requestID, mode, model: ai.modelFor(mode, selection)};
      logger.info("GetOnAiCheckRequest: started", processCtx);
      try {
        const {aiContent, explanations} = await ai.improveText(content, mode, selection);
        if (!aiContent.trim()) {
          throw new Error("empty answer");
        }
        await resultRef.set({
          requestID,
          nodeID,
          status: "done",
          mode,
          baseContent: content,
          aiContent,
          ...(explanations && explanations.length ? {explanations} : {}),
          finishedAt: Date.now(),
        });
        logger.info("GetOnAiCheckRequest: finished", processCtx);
      } catch (e) {
        logger.error("GetOnAiCheckRequest: AI call failed", {...processCtx, error: e.message});
        await fail("AI could not check the text. Please try again later.");
      }
      return null;
    });
// [END GetOnAiCheckRequest]
