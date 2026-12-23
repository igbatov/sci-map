import { Commit, Dispatch } from "vuex";
import firebase from "firebase/compat";
import api from "@/api/api";
import { AiModel } from "@/api/types";
import catalog from "../../../functions/ai/models.json";
import {
  AiDiff,
  Applied,
  Explanation,
  applyAllEdits,
  applyChanges,
  computeAiDiff,
  toggleChange
} from "@/tools/ai_diff";
import { createMarkdown } from "@/tools/markdown";
import { actions as nodeContentActions } from "@/store/node_content";
import { State as NodeContentState } from "@/store/node_content";
import { State as UserState } from "@/store/user";

// loading - waiting for AI, ready - changes can be applied,
// stale - node content was changed by someone else, AI result is outdated
export type AiCheckStatus = "idle" | "loading" | "ready" | "error" | "stale";

// what AI checks: facts and formulas, or spelling, grammar and punctuation
export type AiCheckMode = "facts" | "language";

export const providers: Record<string, { label: string; models: string[] }> =
  catalog.providers;
export const defaults = catalog.defaults;

// what backend writes to ai_check/{userID}/result (see functions/ai_check.js)
export type AiCheckResult = {
  requestID: string;
  nodeID: string;
  status: "running" | "done" | "error";
  mode?: AiCheckMode;
  baseContent?: string;
  aiContent?: string;
  explanations?: Explanation[];
  error?: string;
};

export interface State {
  open: boolean;
  nodeID: string;
  mode: AiCheckMode;
  // Explicit selection persists across checks. Otherwise use the mode default.
  selection: AiModel | null;
  lastModel: AiModel | null;
  requestID: string;
  status: AiCheckStatus;
  error: string;
  diff: AiDiff | null;
  applied: Applied;
  hoverId: number;
  // content we saved last time, used to detect edits made by others
  lastWrittenContent: string;
}

type RootState = {
  user: UserState;
  nodeContent: NodeContentState;
};

type Context = {
  commit: Commit;
  dispatch: Dispatch;
  state: State;
  rootState: RootState;
};

export const mutations = {
  OPEN: "OPEN",
  SET_SELECTION: "SET_SELECTION",
  START: "START",
  SET_REQUEST: "SET_REQUEST",
  READY: "READY",
  SET_ERROR: "SET_ERROR",
  SET_STALE: "SET_STALE",
  SET_APPLIED: "SET_APPLIED",
  SET_LAST_WRITTEN: "SET_LAST_WRITTEN",
  SET_HOVER: "SET_HOVER",
  CLOSE: "CLOSE"
};

export const actions = {
  runCheck: "runCheck",
  toggleChange: "toggleChange",
  toggleEdit: "toggleEdit",
  applyAll: "applyAll",
  close: "close",
  contentChanged: "contentChanged"
};

// markdown-it is used only to parse content into blocks here
const md = createMarkdown();

let resultPath = "";
let resultCallback:
  | ((snap: firebase.database.DataSnapshot) => void)
  | null = null;

function unsubscribeResult() {
  if (resultCallback) {
    api.unsubscribeDBChange(resultPath, resultCallback);
    resultCallback = null;
  }
}

async function saveApplied(
  { commit, dispatch, state }: Context,
  applied: Applied
) {
  if (!state.diff || state.status !== "ready") {
    return;
  }
  commit(mutations.SET_APPLIED, applied);
  const content = applyChanges(state.diff, applied);
  commit(mutations.SET_LAST_WRITTEN, content);
  const err = await dispatch(
    `nodeContent/${nodeContentActions.setNodeContent}`,
    { nodeID: state.nodeID, content },
    { root: true }
  );
  if (err) {
    commit(mutations.SET_ERROR, "Could not save the change. Please try again.");
  }
}

export const store = {
  namespaced: true,
  state: {
    open: false,
    nodeID: "",
    mode: "facts",
    selection: null,
    lastModel: null,
    requestID: "",
    status: "idle",
    error: "",
    diff: null,
    applied: {},
    hoverId: 0,
    lastWrittenContent: ""
  } as State,
  actions: {
    /**
     * runCheck asks AI to check node content and opens "AI edits" sidebar
     */
    async [actions.runCheck](
      ctx: Context,
      v: { nodeID: string; mode: AiCheckMode }
    ) {
      const { nodeID, mode } = v;
      const { commit, state, rootState } = ctx;
      const user = rootState.user.user;
      if (!user || user.isAnonymous) {
        return;
      }
      unsubscribeResult();
      const selection = state.selection || defaults[mode];
      commit(mutations.START, { nodeID, mode, selection });

      // backend checks content from DB, so send postponed edits first
      await api.flushUpdates();

      const [requestID, err] = await api.requestAiCheck(
        user.uid,
        nodeID,
        mode,
        selection
      );
      if (err) {
        commit(
          mutations.SET_ERROR,
          "Could not start AI check. It is available only for map editors."
        );
        return;
      }
      commit(mutations.SET_REQUEST, requestID);

      resultPath = `ai_check/${user.uid}/result`;
      resultCallback = (snap: firebase.database.DataSnapshot) => {
        const result = snap.val() as AiCheckResult | null;
        if (!result || result.requestID !== state.requestID || !state.open) {
          return;
        }
        if (result.status === "error") {
          unsubscribeResult();
          commit(mutations.SET_ERROR, result.error || "AI check failed.");
          return;
        }
        if (result.status !== "done") {
          return;
        }
        unsubscribeResult();
        const base = result.baseContent || "";
        commit(mutations.READY, {
          diff: computeAiDiff(
            md,
            base,
            result.aiContent || "",
            mode === "facts" ? result.explanations : undefined
          ),
          base
        });
        const current = rootState.nodeContent.nodeContents[nodeID];
        if ((current ? current.content : "") !== base) {
          commit(mutations.SET_STALE);
        }
      };
      api.subscribeDBChange(resultPath, resultCallback);
    },

    /**
     * toggleChange applies all edits of one change (arrow button),
     * or reverts them if all are applied, and saves node content
     */
    async [actions.toggleChange](ctx: Context, id: number) {
      if (!ctx.state.diff) {
        return;
      }
      await saveApplied(
        ctx,
        toggleChange(ctx.state.diff, ctx.state.applied, id)
      );
    },

    /**
     * toggleEdit applies or reverts one edit (click on highlighted piece) and saves node content
     */
    async [actions.toggleEdit](ctx: Context, editID: number) {
      await saveApplied(ctx, {
        ...ctx.state.applied,
        [editID]: !ctx.state.applied[editID]
      });
    },

    /**
     * applyAll applies all changes and saves node content
     */
    async [actions.applyAll](ctx: Context) {
      if (!ctx.state.diff) {
        return;
      }
      await saveApplied(ctx, applyAllEdits(ctx.state.diff));
    },

    /**
     * close closes "AI edits" sidebar, not applied changes are dropped
     */
    async [actions.close]({ commit, state }: Context) {
      if (!state.open) {
        return;
      }
      unsubscribeResult();
      commit(mutations.CLOSE);
      await api.flushUpdates();
    },

    /**
     * contentChanged must be called on every change of node content
     * to detect edits made by others while "AI edits" is open
     */
    [actions.contentChanged](
      { commit, state }: Context,
      v: { nodeID: string; content: string }
    ) {
      if (
        state.open &&
        state.status === "ready" &&
        v.nodeID === state.nodeID &&
        v.content !== state.lastWrittenContent
      ) {
        commit(mutations.SET_STALE);
      }
    }
  },
  mutations: {
    [mutations.OPEN](state: State, nodeID: string) {
      state.open = true;
      state.nodeID = nodeID;
      state.mode = "facts";
    },
    [mutations.SET_SELECTION](state: State, selection: AiModel) {
      state.selection = selection;
    },
    [mutations.START](
      state: State,
      v: { nodeID: string; mode: AiCheckMode; selection: AiModel }
    ) {
      state.open = true;
      state.nodeID = v.nodeID;
      state.mode = v.mode;
      state.lastModel = v.selection;
      state.requestID = "";
      state.status = "loading";
      state.error = "";
      state.diff = null;
      state.applied = {};
      state.hoverId = 0;
      state.lastWrittenContent = "";
    },
    [mutations.SET_REQUEST](state: State, requestID: string) {
      state.requestID = requestID;
    },
    [mutations.READY](state: State, v: { diff: AiDiff; base: string }) {
      state.status = "ready";
      state.diff = v.diff;
      state.lastWrittenContent = v.base;
    },
    [mutations.SET_ERROR](state: State, error: string) {
      state.status = "error";
      state.error = error;
    },
    [mutations.SET_STALE](state: State) {
      state.status = "stale";
    },
    [mutations.SET_APPLIED](state: State, applied: Applied) {
      state.applied = applied;
    },
    [mutations.SET_LAST_WRITTEN](state: State, content: string) {
      state.lastWrittenContent = content;
    },
    [mutations.SET_HOVER](state: State, id: number) {
      state.hoverId = id;
    },
    [mutations.CLOSE](state: State) {
      state.open = false;
      state.status = "idle";
      state.diff = null;
      state.applied = {};
      state.hoverId = 0;
    }
  }
};
