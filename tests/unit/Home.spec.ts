/**
 * @jest-environment jsdom
 */
import { filterNodesAndLayers, findCentralNode } from "@/views/Home";
import {
  fillTreePositions,
  generateTreeSkeleton,
  skeletonToTree
} from "@/tools/utils";
import { treeToMapNodeLayers, treeToNodeRecord } from "@/tools/graphics";
import { MapNode, TreeSkeleton, Viewport } from "@/types/graphics";
import { ErrorKV } from "@/types/errorkv";

describe("filterNodesAndLayers", () => {
  const runTest = (
    treeSk: TreeSkeleton,
    rootWH: Viewport,
    viewport: Viewport
  ): [Array<Record<number, MapNode>>, ErrorKV] => {
    const tree = skeletonToTree(treeSk, true);
    fillTreePositions(tree, rootWH);
    const [layers, err] = treeToMapNodeLayers(
      tree,
      [
        { x: 0, y: 0 },
        { x: rootWH.width, y: 0 },
        { x: rootWH.width, y: rootWH.height },
        { x: 0, y: rootWH.height }
      ],
      { x: rootWH.width / 2, y: rootWH.height / 2 }
    );
    expect(err).toBeNull();
    expect(layers).not.toBeNull();
    const nodeRecord = treeToNodeRecord(tree);

    const [currNodeId, _] = findCentralNode(
      layers!,
      nodeRecord,
      viewport,
      1,
      { x: 0, y: 0 },
      { x: 0, y: 0 }
    );

    return filterNodesAndLayers(layers!, nodeRecord, currNodeId);
  };

  it("works for two layers", () => {
    const treeSk = {
      id: "0",
      children: [{ id: "1" }, { id: "2" }]
    };
    const [layers, err] = runTest(
      treeSk,
      { width: 1000, height: 1000 },
      { width: 1000, height: 1000 }
    );
    expect(err).toBeNull();
    // zoomed into leaves "1" and "2": central node must be their parent,
    // so leaves are in a titled layer
    expect(layers.length).toEqual(2);
    expect(Object.keys(layers[0])).toEqual(["0"]);
    expect(layers[0][0].title).toEqual("0");
    expect(Object.keys(layers[1])).toEqual(["1", "2"]);
    expect(layers[1][1].title).toEqual("1");
    expect(layers[1][2].title).toEqual("2");
    expect(layers[1][1].center).toEqual({ x: 250, y: 500 });
    expect(layers[1][2].center).toEqual({ x: 750, y: 500 });
  });

  it("works for 6 layers with zoom to top left node of third layer", () => {
    const treeSk = generateTreeSkeleton(6, 4);
    const [layers, err] = runTest(
      treeSk,
      { width: 1000, height: 1000 },
      { width: 250, height: 250 }
    );
    expect(err).toBeNull();
    expect(layers.length).toEqual(4);

    expect(Object.keys(layers[0]).length).toEqual(4);
    expect(Object.keys(layers[1]).length).toEqual(16);
    expect(Object.keys(layers[2]).length).toEqual(16);
    expect(Object.keys(layers[3]).length).toEqual(64);

    expect(Object.keys(layers[0])).toEqual(["5", "6", "7", "8"]);
    expect(Object.keys(layers[1])).toEqual([
      "21",
      "22",
      "23",
      "24",
      "25",
      "26",
      "27",
      "28",
      "29",
      "30",
      "31",
      "32",
      "33",
      "34",
      "35",
      "36"
    ]);
  });
});

describe("findCurrentNode", () => {
  const runTest = (
    treeSk: TreeSkeleton,
    rootWH: Viewport,
    viewport: Viewport
  ): [string, ErrorKV] => {
    const tree = skeletonToTree(treeSk, false);
    fillTreePositions(tree, rootWH);
    const [layers, err] = treeToMapNodeLayers(
      tree,
      [
        { x: 0, y: 0 },
        { x: rootWH.width, y: 0 },
        { x: rootWH.width, y: rootWH.height },
        { x: 0, y: rootWH.height }
      ],
      { x: rootWH.width / 2, y: rootWH.height / 2 }
    );
    expect(layers).not.toBeNull();
    expect(err).toBeNull();
    const nodeRecord = treeToNodeRecord(tree);
    const [nodeId, err2] = findCentralNode(
      layers!,
      nodeRecord,
      viewport,
      1,
      { x: 0, y: 0 },
      { x: 0, y: 0 }
    );
    return [nodeId, err2];
  };

  it("works for two layers", () => {
    const treeSk = {
      id: "0",
      children: [{ id: "1" }, { id: "2" }]
    };
    const [nodeId, err] = runTest(
      treeSk,
      { width: 1000, height: 1000 },
      { width: 1000, height: 1000 }
    );
    expect(err).toBeNull();
    expect(nodeId).toEqual("0");
  });

  it("works for 3 layers two nodes on second and third", () => {
    const treeSk = {
      id: "0",
      children: [
        { id: "1", children: [{ id: "3" }, { id: "4" }] },
        { id: "2", children: [{ id: "5" }, { id: "6" }] }
      ]
    };
    const [nodeId, err] = runTest(
      treeSk,
      { width: 1000, height: 1000 },
      { width: 1000, height: 1000 }
    );
    expect(err).toBeNull();
    expect(nodeId).toEqual("0");
  });

  it("works for 3 layers 3 nodes on second", () => {
    const treeSk = {
      id: "0",
      children: [
        { id: "1", children: [{ id: "5" }, { id: "6" }] },
        { id: "2", children: [{ id: "7" }, { id: "8" }] },
        { id: "3", children: [{ id: "9" }, { id: "10" }] }
      ]
    };
    const [nodeId, err] = runTest(
      treeSk,
      { width: 1000, height: 1000 },
      { width: 1000, height: 1000 }
    );
    expect(err).toBeNull();
    expect(nodeId).toEqual("0");
  });
});

describe("strong zoom into a leaf", () => {
  it("keeps titles of the last layer of nodes", () => {
    const treeSk = {
      id: "0",
      children: [
        { id: "1", children: [{ id: "3" }, { id: "4" }] },
        { id: "2", children: [{ id: "5" }, { id: "6" }] }
      ]
    };
    const rootWH = { width: 1000, height: 1000 };
    const tree = skeletonToTree(treeSk, true);
    fillTreePositions(tree, rootWH);
    const [layers, err] = treeToMapNodeLayers(
      tree,
      [
        { x: 0, y: 0 },
        { x: rootWH.width, y: 0 },
        { x: rootWH.width, y: rootWH.height },
        { x: 0, y: rootWH.height }
      ],
      { x: rootWH.width / 2, y: rootWH.height / 2 }
    );
    expect(err).toBeNull();
    const nodeRecord = treeToNodeRecord(tree);

    // zoom so much that a single leaf is many times bigger than viewport
    const [centralNodeId, err2] = findCentralNode(
      layers!,
      nodeRecord,
      { width: 1000, height: 1000 },
      100,
      { x: 0, y: 0 },
      { x: 1, y: 1 }
    );
    expect(err2).toBeNull();
    // central node must not be a leaf
    expect(["1", "2"]).toContain(centralNodeId);

    const [visibleLayers, err3] = filterNodesAndLayers(
      layers!,
      nodeRecord,
      centralNodeId
    );
    expect(err3).toBeNull();
    expect(visibleLayers.length).toEqual(2);
    // children of central node (leaves) have titles
    const centralChildren: Record<string, number[]> = {
      "1": [3, 4],
      "2": [5, 6]
    };
    for (const childId of centralChildren[centralNodeId]) {
      expect(visibleLayers[1][childId].title).toEqual(String(childId));
    }
  });
});
