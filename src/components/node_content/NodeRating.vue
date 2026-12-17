<template>
  <div class="node-rating">
    <div class="caption">
      <span v-show="!description">Text quality</span>
      <span v-show="!description">You / Overall</span>
      <div v-show="description" ref="line" class="description">
        <span
          ref="label"
          :class="{ warning: message }"
          :role="message ? 'alert' : undefined"
          >{{ description }}</span
        >
      </div>
    </div>
    <div class="row">
      <div
        role="group"
        aria-label="Rate the quality of this text"
        :aria-busy="rating.saving"
        class="scale"
        @pointerleave="leave"
      >
        <button
          v-for="(text, index) in labels"
          :key="index"
          type="button"
          :aria-label="index + 1 + '. ' + text"
          :aria-pressed="rating.mine === index + 1"
          :aria-disabled="rating.saving"
          :class="{ past: index + 1 < shown, current: index + 1 === shown }"
          @pointerenter="preview(index + 1, $event)"
          @focus="focus(index + 1, $event)"
          @blur="clearPreview(index + 1)"
          @click="submit(index + 1, $event)"
        >
          {{ index + 1 }}
        </button>
      </div>
      <span class="score" aria-hidden="true">
        <b>{{ shown }}</b
        ><span>/</span>{{ overall }}
      </span>
      <span class="sr-only" aria-live="polite">
        Your rating {{ rating.mine }}. Overall rating {{ overall }}.
      </span>
    </div>
    <div class="actions"><slot /></div>
  </div>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  onMounted,
  onUnmounted,
  ref,
  watch
} from "vue";
import api from "@/api/api";
import { useStore } from "@/store";

const labels = [
  "Little to no content, or the accuracy is highly questionable",
  "A rough draft; significant additions and accuracy checks are required",
  "About halfway complete; there is still work to be done",
  "Excellent completeness and accuracy; no major revisions needed",
  "Perfect content - an ideal standard"
];

export default defineComponent({
  name: "NodeRating",
  props: { nodeID: { type: String, required: true } },
  setup(props) {
    const store = useStore();
    const rating = computed(() => store.state.nodeRating.current);
    const uid = computed(() => {
      const user = store.state.user.user;
      return user && !user.isAnonymous ? user.uid : "";
    });
    const hover = ref(0);
    const notice = ref("");
    let timer: number;
    const message = computed(() => notice.value || rating.value.error);
    const description = computed(
      () => message.value || labels[hover.value - 1]
    );
    const shown = computed(() => hover.value || rating.value.mine);
    const overall = computed(() => Math.round(rating.value.overall * 10) / 10);

    function preview(value: number, event?: PointerEvent) {
      if (event?.pointerType === "touch") return;
      window.clearTimeout(timer);
      notice.value = "";
      hover.value = value;
    }

    watch(
      [() => props.nodeID, uid],
      ([nodeID, userID], _, cleanup) => {
        preview(0);
        store.commit("nodeRating/select", { nodeID, uid: userID });
        const current = rating.value;
        const update = (patch: Partial<typeof current>) => {
          if (rating.value === current)
            store.commit("nodeRating/update", patch);
        };
        const stop = api.subscribeNodeRating(nodeID, userID, update, () =>
          update({ error: "Could not load rating." })
        );
        cleanup(() => {
          stop();
          window.clearTimeout(timer);
        });
      },
      { immediate: true }
    );

    async function submit(value: number, event: PointerEvent) {
      if (rating.value.saving) return;
      const current = rating.value;
      const error = await store.dispatch("nodeRating/submit", value);
      if (rating.value !== current) return;
      if (error || event.pointerType === "touch") {
        preview(error ? 0 : value);
        notice.value = error || "";
        timer = window.setTimeout(() => preview(0), 3200);
      }
    }

    // Use the entire action row for the single-line description, including
    // the space above the icons. Measure again when the sidebar resizes.
    const line = ref<HTMLElement>();
    const label = ref<HTMLElement>();
    function fit() {
      if (!line.value || !label.value || !line.value.clientWidth) return;
      label.value.style.fontSize = "13px";
      const ratio = (line.value.clientWidth - 1) / label.value.scrollWidth;
      if (ratio < 1) label.value.style.fontSize = 13 * ratio + "px";
    }
    watch(description, fit, { flush: "post" });
    const observer = new ResizeObserver(fit);
    onMounted(() => observer.observe(line.value!));
    onUnmounted(() => observer.disconnect());

    return {
      labels,
      rating,
      shown,
      overall,
      description,
      message,
      line,
      label,
      hover,
      preview,
      submit,
      clearPreview(value: number) {
        if (hover.value === value) hover.value = 0;
      },
      focus(value: number, event: FocusEvent) {
        if ((event.target as HTMLElement).matches(":focus-visible"))
          preview(value);
      },
      leave(event: PointerEvent) {
        if (event.pointerType !== "touch") hover.value = 0;
      }
    };
  }
});
</script>

<style scoped>
.node-rating {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: var(--rating-layout, "caption actions" "rating actions");
  gap: 5px 12px;
  position: relative;
  color: var(--rating-text, #5f6368);
}
.caption {
  grid-area: caption;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 18px;
  font-size: 12px;
  font-weight: 500;
}
.caption > span + span {
  font-size: 11px;
  font-weight: 400;
}
.description {
  position: absolute;
  left: 0;
  right: 0;
  white-space: nowrap;
  font-weight: 400;
  pointer-events: none;
}
.description span {
  display: inline-block;
}
.warning {
  color: var(--rating-text, #a1360c);
  font-weight: 600;
}
.actions {
  grid-area: actions;
  display: flex;
  align-self: end;
  justify-self: end;
  height: 49px;
}
.row {
  grid-area: rating;
  display: flex;
  align-items: center;
  gap: 12px;
}
.scale {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
}
.scale button {
  height: 34px;
  padding: 0;
  border: solid white;
  border-width: 0 1.5px;
  border-radius: 4px;
  background: #f0f2f5;
  color: #5f6368;
  font: 500 14px Roboto, Arial, sans-serif;
  cursor: pointer;
}
.scale button:first-child {
  border-left: none;
  border-radius: 8px 4px 4px 8px;
}
.scale button:last-child {
  border-right: none;
  border-radius: 4px 8px 8px 4px;
}
.scale .past {
  background: #dce7ff;
  color: #234eae;
}
.scale .current {
  background: #315fe0;
  color: white;
  font-weight: 700;
}
.score {
  font-variant-numeric: tabular-nums;
  display: flex;
  width: 62px;
  justify-content: center;
  gap: 5px;
  font-size: 16px;
  font-weight: 500;
  color: var(--rating-text, #202124);
}
.score b {
  color: var(--rating-text, #315fe0);
}
.score span {
  color: var(--rating-text, #5f6368);
  font-weight: 400;
}
.sr-only {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
@container (max-width: 300px) {
  .node-rating {
    --rating-layout: "actions actions" "caption caption" "rating rating";
  }
}
@media (pointer: coarse) {
  .scale button {
    height: 44px;
  }
  @container (max-width: 400px) {
    .node-rating {
      --rating-layout: "actions actions" "caption caption" "rating rating";
    }
  }
}
</style>
