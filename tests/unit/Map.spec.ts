import { layerStyle } from "@/components/map/Map";

describe("layerStyle", () => {
  it("gives visible font to titled layers for any layers count", () => {
    for (const wide of [true, false]) {
      for (let count = 1; count <= 4; count++) {
        for (let index = 0; index < count; index++) {
          const style = layerStyle(index, count, wide);
          expect(style.fontSize).toBeGreaterThan(0);
          expect(style.fontOpacity).toBeGreaterThan(0);
          expect(style.fontColor).toMatch(/^rgb\(/);
          expect(style.borderColor).toMatch(/^rgb\(/);
        }
      }
    }
  });

  it("does not dim children titles when they are the last titled layer", () => {
    // layers are reversed: [children of central node, central node with siblings]
    expect(layerStyle(0, 2, true).fontOpacity).toEqual(1);
  });

  it("keeps previous styles for 3 and 4 layers", () => {
    expect(layerStyle(0, 4, true)).toEqual({
      fontSize: 0.4,
      fontOpacity: 1,
      fontColor: "rgb(200,200,200)",
      borderColor: "rgb(240,240,240)"
    });
    expect(layerStyle(2, 4, true).fontOpacity).toEqual(0.2);
    expect(layerStyle(1, 3, true).fontOpacity).toEqual(0.2);
    expect(layerStyle(0, 3, true).fontSize).toEqual(0.73);
    expect(layerStyle(0, 3, false).fontSize).toBeCloseTo(1.8 * 0.73);
    expect(layerStyle(3, 4, true).borderColor).toEqual("rgb(90,90,90)");
  });
});
