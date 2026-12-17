import { createStore } from "vuex";
import { State as RootState } from "@/store";
import { store as nodeRating } from "@/store/node_rating";

const flush = jest.fn();
const save = jest.fn();
jest.mock("@/api/api", () => ({
  __esModule: true,
  default: {
    flushUpdates: () => flush(),
    saveNodeRating: (...args: unknown[]) => save(...args)
  }
}));

function makeStore(uid = "u1", editor = true) {
  const store = createStore({
    state: ({
      user: { user: uid ? { uid } : null },
      nodeContent: {
        nodeContents: { n1: { nodeID: "n1", content: "**draft**" } }
      }
    } as unknown) as RootState,
    modules: { nodeRating }
  });
  store.commit("nodeRating/select", { nodeID: "n1", uid });
  store.commit("nodeRating/update", { editor });
  return store;
}

beforeEach(() => {
  flush.mockReset();
  flush.mockResolvedValue(null);
  save.mockReset();
  save.mockResolvedValue(undefined);
});

test("flushes changes and sends the editor's current Markdown snapshot", async () => {
  const store = makeStore();
  await store.dispatch("nodeRating/submit", 4);
  expect(flush.mock.invocationCallOrder[0]).toBeLessThan(
    save.mock.invocationCallOrder[0]
  );
  expect(save).toHaveBeenCalledWith("n1", "u1", 4, "**draft**");
  await store.dispatch("nodeRating/submit", 2);
  expect(save).toHaveBeenLastCalledWith("n1", "u1", 2, "**draft**");
});

test("denies guests and non-editors before writing", async () => {
  expect(await makeStore("", false).dispatch("nodeRating/submit", 2)).toBe(
    "Please authorize to use rating"
  );
  expect(
    await makeStore("reader", false).dispatch("nodeRating/submit", 5)
  ).toBe("Only map editors can change rating.");
  expect(flush).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

test("rejects invalid scores and failed content saves", async () => {
  const store = makeStore();
  for (const bad of [0, 6, 1.5, "4", NaN]) {
    await store.dispatch("nodeRating/submit", bad);
  }
  expect(flush).not.toHaveBeenCalled();
  flush.mockResolvedValueOnce(new Error("offline"));
  expect(await store.dispatch("nodeRating/submit", 2)).toMatch(/node text/);
  expect(save).not.toHaveBeenCalled();
});

test("discards a pending vote when the selection changes during flush", async () => {
  const store = makeStore();
  const pending = store.dispatch("nodeRating/submit", 4);
  store.commit("nodeRating/select", { nodeID: "n2", uid: "u1" });
  await pending;
  expect(save).not.toHaveBeenCalled();
  store.commit("nodeRating/update", { editor: true });
  await store.dispatch("nodeRating/submit", 1);
  expect(save).toHaveBeenCalledWith("n2", "u1", 1, "");
});

test("allows retry after a rejected write", async () => {
  const store = makeStore();
  save.mockRejectedValueOnce(new Error("permission denied"));
  expect(await store.dispatch("nodeRating/submit", 3)).toMatch(/try again/);
  await store.dispatch("nodeRating/submit", 4);
  expect(save).toHaveBeenCalledTimes(2);
});
