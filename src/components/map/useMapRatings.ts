import { computed, onScopeDispose, reactive, watch } from "vue";
import api from "@/api/api";
import { MapNode } from "@/types/graphics";
import { getArrayDiff } from "../helpers";
import { layerRole } from "./Map";

export function useMapRatings(props: { layers?: Record<string, MapNode>[] }) {
  const grandchildren = computed(() =>
    props.layers?.find(
      (_, index, layers) => layerRole(index, layers.length) === 2
    )
  );
  const ratings = reactive<Record<string, number>>({});
  const stops = new Map<string, () => void>();

  // Panning and zooming can replace the polygons without changing the nodes.
  watch(
    () => Object.keys(grandchildren.value ?? {}),
    (ids, previous) => {
      const [added, removed] = getArrayDiff(previous ?? [], ids);
      for (const id of removed) {
        stops.get(id)?.();
        stops.delete(id);
        delete ratings[id];
      }
      for (const id of added) {
        // An empty user ID subscribes only to the public aggregate.
        const stop = api.subscribeNodeRating(
          id,
          "",
          ({ overall }) => {
            ratings[id] = overall ?? 0;
          },
          () => {
            delete ratings[id];
          }
        );
        stops.set(id, stop);
      }
    },
    { immediate: true }
  );
  onScopeDispose(() => stops.forEach(stop => stop()));
  return { grandchildren, ratings };
}
