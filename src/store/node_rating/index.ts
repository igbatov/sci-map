import { ActionContext } from "vuex";
import api from "@/api/api";
import { State as RootState } from "@/store";

function selection(nodeID = "", uid = "") {
  return {
    nodeID,
    uid,
    mine: 0,
    overall: 0,
    editor: null as boolean | null,
    saving: false,
    error: ""
  };
}

export interface State {
  current: ReturnType<typeof selection>;
}

export const store = {
  namespaced: true,
  state: (): State => ({ current: selection() }),
  mutations: {
    select(state: State, { nodeID, uid }: { nodeID: string; uid: string }) {
      state.current = selection(nodeID, uid);
    },
    update(state: State, patch: Partial<State["current"]>) {
      Object.assign(state.current, patch);
    }
  },
  actions: {
    async submit(
      { state, rootState, commit }: ActionContext<State, RootState>,
      value: number
    ) {
      const current = state.current;
      const { nodeID, uid, editor, saving } = current;
      if (saving || !Number.isInteger(value) || value < 1 || value > 5) return;
      if (!uid) return "Please authorize to use rating";
      if (editor === null) return "Checking editor permissions…";
      if (!editor) return "Only map editors can change rating.";

      const node = rootState.nodeContent.nodeContents[nodeID];
      const content = node?.content ?? "";
      commit("update", { saving: true });
      try {
        // Content changes are debounced. Save the exact Markdown being rated.
        if (await api.flushUpdates()) return "Could not save the node text.";
        if (state.current !== current || rootState.user.user?.uid !== uid)
          return;
        await api.saveNodeRating(nodeID, uid, value, content);
      } catch {
        return "Could not save rating. Please try again.";
      } finally {
        if (state.current === current) commit("update", { saving: false });
      }
    }
  }
};
