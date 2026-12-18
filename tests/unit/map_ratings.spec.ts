import { effectScope, nextTick, reactive } from "vue";
import api from "@/api/api";
import { useMapRatings } from "@/components/map/useMapRatings";
import { ratingColors, ratingLabelWeight } from "@/components/ratingColors";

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
    "#FFFFFF",
    "#FFFFFF",
    "#E5E9D3",
    "#E5E9D3"
  ]);
  expect(ratingColors(3.49)).toEqual(ratingColors(3));
  expect(ratingColors(3.5)).toEqual(ratingColors(4));
});

test("bolds labels for overall ratings that round to 4 or 5", () => {
  for (const rating of [undefined, 0, 1, 2, 3, 3.49]) {
    expect(ratingLabelWeight(rating)).toBe("normal");
  }
  for (const rating of [3.5, 4, 4.5, 5]) {
    expect(ratingLabelWeight(rating)).toBe("bold");
  }
});

function layer(id: string, title = id) {
  return { [id]: { id, title, center: { x: 0, y: 0 }, border: [] } };
}

test("tracks visible labels across zoom levels without duplicate subscriptions", async () => {
  const subscribe = api.subscribeNodeRating as jest.Mock;
  const stopA = jest.fn();
  const stopB = jest.fn();
  const stopChild = jest.fn();
  subscribe
    .mockReturnValueOnce(stopA)
    .mockReturnValueOnce(stopChild)
    .mockReturnValueOnce(stopB);
  const center = layer("center", "");
  const props = reactive({
    layers: [layer("deep", ""), layer("a"), layer("child"), center]
  });
  const scope = effectScope();
  const { ratings, visibleTitleIds } = scope.run(() => useMapRatings(props))!;
  expect(visibleTitleIds.value).toEqual(["a", "child"]);
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(subscribe.mock.calls[0].slice(0, 2)).toEqual(["a", ""]);
  expect(subscribe.mock.calls[1].slice(0, 2)).toEqual(["child", ""]);
  const update = subscribe.mock.calls[0][2];
  update({ overall: 3 });
  expect(ratings.a).toBe(3);
  update({ overall: 5 });
  expect(ratings.a).toBe(5);

  props.layers = [layer("a"), layer("child"), center];
  await nextTick();
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(stopA).not.toHaveBeenCalled();

  props.layers = [layer("child"), center];
  await nextTick();
  expect(stopA).toHaveBeenCalledTimes(1);
  expect(stopChild).not.toHaveBeenCalled();
  expect(ratings).toEqual({});
  expect(subscribe).toHaveBeenCalledTimes(2);

  props.layers.unshift(layer("b"));
  await nextTick();
  expect(subscribe.mock.calls[2].slice(0, 2)).toEqual(["b", ""]);
  scope.stop();
  expect(stopChild).toHaveBeenCalledTimes(1);
  expect(stopB).toHaveBeenCalledTimes(1);
});
