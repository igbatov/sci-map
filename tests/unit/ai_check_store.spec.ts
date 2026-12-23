/**
 * @jest-environment jsdom
 */
import { createStore } from "vuex";
import { AiModel } from "@/api/types";

const calls: string[] = [];
const selections: AiModel[] = [];
let resultCallback: ((snap: any) => void) | null = null;

jest.mock("@/api/api", () => ({
  __esModule: true,
  default: {
    flushUpdates: async () => {
      calls.push("flush");
      return null;
    },
    requestAiCheck: async (
      _uid: string,
      _nodeID: string,
      mode: string,
      selection: AiModel
    ) => {
      calls.push(`request ${mode}`);
      selections.push(selection);
      return ["req1", null];
    },
    subscribeDBChange: (path: string, cb: (snap: any) => void) => {
      calls.push(`subscribe ${path}`);
      resultCallback = cb;
    },
    unsubscribeDBChange: () => {
      calls.push("unsubscribe");
    }
  }
}));

import {
  store as aiCheckStore,
  actions,
  mutations,
  providers,
  defaults
} from "@/store/ai_check";

const BASE = "They produces most of the ATP.\n\nSecond paragraph.";
const AI =
  "They produce most of the adenosine triphosphate (ATP).\n\nSecond paragraf.";

function makeStore() {
  const saved: string[] = [];
  const s = createStore<any>({
    modules: {
      aiCheck: { ...aiCheckStore, state: { ...aiCheckStore.state } },
      user: {
        namespaced: true,
        state: { user: { uid: "u1", isAnonymous: false } }
      },
      nodeContent: {
        namespaced: true,
        state: { nodeContents: { n1: { nodeID: "n1", content: BASE } } },
        actions: {
          setNodeContent: (
            { state }: any,
            v: { nodeID: string; content: string }
          ) => {
            state.nodeContents[v.nodeID].content = v.content;
            saved.push(v.content);
            return null;
          }
        }
      }
    }
  });
  return { s, saved };
}

function sendResult(result: any) {
  resultCallback!({ val: () => result });
}

describe("aiCheck store", () => {
  beforeEach(() => {
    calls.length = 0;
    selections.length = 0;
    resultCallback = null;
  });

  it("omits Anthropic from the sidebar providers", () => {
    expect(providers).not.toHaveProperty("anthropic");
  });

  it("opens without a request and uses the selected model for both modes", async () => {
    const { s } = makeStore();
    s.commit(`aiCheck/${mutations.OPEN}`, "n1");
    const selection = {
      provider: "proxyapi",
      model: providers.proxyapi.models[0]
    };
    s.commit(`aiCheck/${mutations.SET_SELECTION}`, selection);
    expect(s.state.aiCheck.open).toBe(true);
    expect(s.state.aiCheck.status).toBe("idle");
    expect(calls).toEqual([]);

    for (const mode of ["facts", "language"]) {
      await s.dispatch(`aiCheck/${actions.runCheck}`, { nodeID: "n1", mode });
      sendResult({
        requestID: "req1",
        status: "done",
        baseContent: BASE,
        aiContent: AI
      });
    }
    expect(selections).toEqual([selection, selection]);
    s.commit(`aiCheck/${mutations.SET_SELECTION}`, defaults.facts);
    expect(s.state.aiCheck.lastModel).toEqual(selection);
    expect(s.state.aiCheck.status).toBe("ready");
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "language"
    });
    expect(selections[2]).toEqual(defaults.facts);
    await s.dispatch(`aiCheck/${actions.close}`);
  });

  it("flushes pending edits before request and loads the diff", async () => {
    const { s } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "facts"
    });
    expect(calls).toEqual([
      "flush",
      "request facts",
      "subscribe ai_check/u1/result"
    ]);
    expect(s.state.aiCheck.status).toEqual("loading");
    expect(selections).toEqual([defaults.facts]);

    // result of another request is ignored
    sendResult({
      requestID: "old",
      status: "done",
      baseContent: BASE,
      aiContent: AI
    });
    expect(s.state.aiCheck.status).toEqual("loading");

    sendResult({
      requestID: "req1",
      status: "done",
      baseContent: BASE,
      aiContent: AI
    });
    expect(s.state.aiCheck.status).toEqual("ready");
    expect(s.state.aiCheck.diff.changes.length).toEqual(2);
  });

  it("only attaches reasons to facts results and never saves them", async () => {
    const { s, saved } = makeStore();
    for (const mode of ["facts", "language"]) {
      await s.dispatch(`aiCheck/${actions.runCheck}`, { nodeID: "n1", mode });
      sendResult({
        requestID: "req1",
        status: "done",
        baseContent: BASE,
        aiContent: AI,
        explanations: [{ line: 3, text: "Reason for paragraph two" }]
      });
      const rows = s.state.aiCheck.diff.rows;
      expect(rows[0].explanation).toBeUndefined();
      expect(rows[1].explanation).toBe(
        mode === "facts" ? "Reason for paragraph two" : undefined
      );
      if (mode === "facts") {
        await s.dispatch(`aiCheck/${actions.applyAll}`);
        expect(saved[0]).toBe(AI);
        await s.dispatch(`aiCheck/${actions.toggleChange}`, 1);
        await s.dispatch(`aiCheck/${actions.toggleChange}`, 2);
      }
    }
  });

  it("applies, reverts and applies all changes", async () => {
    const { s, saved } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "facts"
    });
    sendResult({
      requestID: "req1",
      status: "done",
      baseContent: BASE,
      aiContent: AI
    });

    await s.dispatch(`aiCheck/${actions.toggleChange}`, 1);
    expect(saved[saved.length - 1]).toEqual(
      "They produce most of the adenosine triphosphate (ATP).\n\nSecond paragraph."
    );
    await s.dispatch(`aiCheck/${actions.toggleChange}`, 1);
    expect(saved[saved.length - 1]).toEqual(BASE);
    await s.dispatch(`aiCheck/${actions.applyAll}`);
    expect(saved[saved.length - 1]).toEqual(AI);
    expect(s.state.aiCheck.status).toEqual("ready");
  });

  it("applies and reverts single edits", async () => {
    const { s, saved } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "facts"
    });
    sendResult({
      requestID: "req1",
      status: "done",
      baseContent: BASE,
      aiContent: AI
    });

    // edit 2 is "ATP" -> "adenosine triphosphate (ATP)" in the first paragraph
    await s.dispatch(`aiCheck/${actions.toggleEdit}`, 2);
    expect(saved[saved.length - 1]).toEqual(
      "They produces most of the adenosine triphosphate (ATP).\n\nSecond paragraph."
    );
    // arrow of a partly applied paragraph applies the rest
    await s.dispatch(`aiCheck/${actions.toggleChange}`, 1);
    expect(saved[saved.length - 1]).toEqual(
      "They produce most of the adenosine triphosphate (ATP).\n\nSecond paragraph."
    );
    await s.dispatch(`aiCheck/${actions.toggleEdit}`, 2);
    expect(saved[saved.length - 1]).toEqual(
      "They produce most of the ATP.\n\nSecond paragraph."
    );
  });

  it("becomes stale when someone else changes the content", async () => {
    const { s } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "facts"
    });
    sendResult({
      requestID: "req1",
      status: "done",
      baseContent: BASE,
      aiContent: AI
    });

    await s.dispatch(`aiCheck/${actions.contentChanged}`, {
      nodeID: "n1",
      content: BASE
    });
    expect(s.state.aiCheck.status).toEqual("ready");
    await s.dispatch(`aiCheck/${actions.contentChanged}`, {
      nodeID: "n1",
      content: "edited"
    });
    expect(s.state.aiCheck.status).toEqual("stale");

    // changes cannot be applied to out of date suggestions
    await s.dispatch(`aiCheck/${actions.toggleChange}`, 1);
    expect(s.state.nodeContent.nodeContents.n1.content).toEqual(BASE);
  });

  it("checks spelling, grammar and punctuation separately", async () => {
    const { s } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "language"
    });
    expect(calls).toContain("request language");
    expect(selections).toEqual([defaults.language]);
    expect(s.state.aiCheck.mode).toEqual("language");
  });

  it("shows backend error and closes", async () => {
    const { s } = makeStore();
    await s.dispatch(`aiCheck/${actions.runCheck}`, {
      nodeID: "n1",
      mode: "facts"
    });
    sendResult({ requestID: "req1", status: "error", error: "Daily limit" });
    expect(s.state.aiCheck.status).toEqual("error");
    expect(s.state.aiCheck.error).toEqual("Daily limit");
    // no diff, so the content is shown read-only instead
    expect(s.state.aiCheck.diff).toBeNull();

    await s.dispatch(`aiCheck/${actions.close}`);
    expect(s.state.aiCheck.open).toBe(false);
  });
});
