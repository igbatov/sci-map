const test = require("node:test");
const assert = require("node:assert/strict");
const {GetOnNodeRatingChange: createTrigger} = require("./node_rating");

const run = (transaction) => createTrigger({
  ref(path) {
    assert.equal(path, "node_rating/node1");
    return {transaction};
  },
}).run({}, {params: {nodeID: "node1", uid: "a"}});

test("averages just the current votes and preserves the snapshots", () => {
  return run((update) => {
    const a = {value: 1, content: "first draft", timestamp: 100};
    const b = {value: 4, content: "revision", timestamp: 200};
    const c = {value: 5, content: "revision", timestamp: 300};
    assert.deepEqual(update({a}), {a, value: 1});
    // A concurrent write causes a retry with a new snapshot.
    const votes = {a, b, c, value: 1};
    const result = update(votes);
    assert.deepEqual(result, {a, b, c, value: 10 / 3});
    assert.deepEqual(update(result), result);
    assert.equal(update({a: {value: 3}, b, c}).value, 4);
    assert.equal(update({a, b, value: 4}).value, 2.5);
  });
});

test("handles a cold transaction cache and no valid votes", () => {
  return run((update) => {
    assert.deepEqual(update(null), {value: 0});
    assert.deepEqual(update({value: 5}), {value: 0});
    const bad = [0, -1, 6, "3", 4.5, null];
    for (const value of bad) {
      assert.equal(update({a: {value}, b: {value: 4}}).value, 4);
    }
  });
});
