import { effectScope, nextTick, reactive } from "vue";
import api from "@/api/api";
import { useMapRatings } from "@/components/map/useMapRatings";
import { ratingColors } from "@/components/ratingColors";

jest.mock("@/api/api", () => ({
  __esModule: true,
  default: { subscribeNodeRating: jest.fn() }
}));

test("uses the same discrete palette for overall scores and unrated nodes", () => {
  expect(
    [undefined, 0, 1, 2, 3, 4, 5].map(n => ratingColors(n).backgroundColor)
  ).toEqual([
    "#FFFFFF",
    "#FFFFFF",
    "#FFFFFF",
    "#DCE2C4",
    "#B5C08D",
    "#8F9C5E",
    "#6B783B"
  ]);
  expect(ratingColors(3.49)).toEqual(ratingColors(3));
  expect(ratingColors(3.5)).toEqual(ratingColors(4));
});

function layer(id: string) {
  return { [id]: { id, title: id, center: { x: 0, y: 0 }, border: [] } };
}

test("tracks only grandchildren and keeps subscriptions across geometry changes", async () => {
  const subscribe = api.subscribeNodeRating as jest.Mock;
  const stopA = jest.fn();
  const stopB = jest.fn();
  subscribe.mockReturnValueOnce(stopA).mockReturnValueOnce(stopB);
  const props = reactive({
    layers: [layer("deep"), layer("a"), layer("child"), layer("center")]
  });
  const scope = effectScope();
  const { ratings } = scope.run(() => useMapRatings(props))!;
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(subscribe.mock.calls[0].slice(0, 2)).toEqual(["a", ""]);
  const update = subscribe.mock.calls[0][2];
  update({ overall: 3 });
  expect(ratings.a).toBe(3);
  update({ overall: 5 });
  expect(ratings.a).toBe(5);

  props.layers = [layer("a"), layer("child"), layer("center")];
  await nextTick();
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(stopA).not.toHaveBeenCalled();

  props.layers = [layer("child"), layer("center")];
  await nextTick();
  expect(stopA).toHaveBeenCalledTimes(1);
  expect(ratings).toEqual({});
  expect(subscribe).toHaveBeenCalledTimes(1);

  props.layers.unshift(layer("b"));
  await nextTick();
  expect(subscribe.mock.calls[1].slice(0, 2)).toEqual(["b", ""]);
  scope.stop();
  expect(stopB).toHaveBeenCalledTimes(1);
});
