<template>
  <div
    ref="root"
    :class="$style.view"
    @mouseover="onOver"
    @click="onClick"
    @mouseleave="setHover(0)"
  >
    <div
      v-for="(row, i) in rows"
      :key="i"
      :class="[$style.row, row.listItem ? 'ai-row-li' : '']"
      :data-row="i"
    >
      <div :class="[$style.left, 'ai-side']" v-html="row.left" />
      <div
        :class="$style.stripe"
        :style="{ minHeight: `${stripeHeights[i] || 0}px` }"
      >
        <button
          v-for="id in row.changeIds"
          :key="id"
          type="button"
          :class="[
            $style.arrow,
            states[id] === 'all' ? $style.done : '',
            states[id] === 'partial' ? $style.partial : '',
            hoverId === id ? $style.hover : ''
          ]"
          :style="{ top: `${positions[id] || 4}px` }"
          :aria-label="buttonLabel(id)"
          :aria-description="row.explanation"
          :title="buttonLabel(id)"
          :disabled="status !== 'ready'"
          :data-button-cid="id"
          @focus="explain(i, $event)"
          @blur="hideExplanation"
          @keydown.esc="hideExplanation"
          @click="toggle(id)"
        >
          <svg
            v-if="states[id] === 'all'"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <svg
            v-else
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
      </div>
      <div
        :class="[$style.right, 'ai-side']"
        @mouseenter="explain(i, $event)"
        @mouseleave="leaveExplanation"
        v-html="row.right"
      />
    </div>
    <Teleport to="body">
      <div
        v-if="explanation"
        ref="bubble"
        role="tooltip"
        :class="$style.bubble"
        @mouseleave="hideExplanation"
      >
        <div :class="$style.reason">{{ explanation }}</div>
      </div>
    </Teleport>
  </div>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from "vue";
import { useStore } from "@/store";
import {
  actions as aiCheckActions,
  mutations as aiCheckMutations
} from "@/store/ai_check";
import { ChangeState, changeState } from "@/tools/ai_diff";
import { createRowRenderer } from "@/tools/ai_diff";
import { createMarkdown } from "@/tools/markdown";

const md = createMarkdown();
const BUTTON_SIZE = 44;
const BUTTON_GAP = 4;

export default defineComponent({
  name: "AiDiffView",
  setup() {
    const store = useStore();
    const aiCheck = store.state.aiCheck;
    const root = ref<HTMLElement | null>(null);
    const positions = ref<Record<number, number>>({});
    const stripeHeights = ref<Record<number, number>>({});

    const renderer = computed(() =>
      aiCheck.diff ? createRowRenderer(md, aiCheck.diff) : null
    );
    // applied state of every change: none, partial (some edits applied) or all
    const states = computed(() => {
      const res: Record<number, ChangeState> = {};
      const diff = aiCheck.diff;
      if (diff) {
        diff.changes.forEach(
          c => (res[c.id] = changeState(diff, aiCheck.applied, c.id))
        );
      }
      return res;
    });
    const rows = computed(() => {
      const render = renderer.value;
      if (!render || !aiCheck.diff) {
        return [];
      }
      return aiCheck.diff.rows.map((_, i) => render(i, aiCheck.applied));
    });

    // The sidebar clips overflow. Anchor the teleported bubble to the visible
    // part of the paragraph, even when the paragraph is taller than the window.
    const bubble = ref<HTMLElement | null>(null);
    let anchor: HTMLElement | null = null;
    const explanation = ref("");
    const hideExplanation = () => {
      explanation.value = "";
      anchor = null;
    };
    const positionBubble = () => {
      const el = bubble.value;
      if (!el || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const height = window.innerHeight;
      if (rect.bottom <= 0 || rect.top >= height) return hideExplanation();
      const center =
        (Math.max(0, rect.top) + Math.min(height, rect.bottom)) / 2;
      el.style.left = `${rect.right}px`;
      const top = Math.max(
        8,
        Math.min(center - el.offsetHeight / 2, height - el.offsetHeight - 8)
      );
      el.style.top = `${top}px`;
      el.style.setProperty("--pointer", `${center - top}px`);
    };
    const explain = (i: number, event: Event) => {
      const target = event.currentTarget as HTMLElement;
      if (event.type === "focus" && !target.matches(":focus-visible")) return;
      const reason = rows.value[i].explanation;
      if (!reason) return hideExplanation();
      anchor = target.closest("[data-row]");
      explanation.value = reason;
      nextTick(positionBubble);
    };
    watch(() => aiCheck.diff, hideExplanation);

    /**
     * Put every arrow button level with the first highlighted piece of its change
     */
    const layout = () => {
      if (!root.value) {
        return;
      }
      const pos: Record<number, number> = {};
      const heights: Record<number, number> = {};
      root.value.querySelectorAll<HTMLElement>("[data-row]").forEach(rowEl => {
        const i = Number(rowEl.dataset.row);
        const row = rows.value[i];
        if (!row) {
          return;
        }
        const rowTop = rowEl.getBoundingClientRect().top;
        let prevBottom = 0;
        for (const id of row.changeIds) {
          let top = Infinity;
          rowEl
            .querySelectorAll<HTMLElement>(`[data-cid="${id}"]`)
            .forEach(el => {
              top = Math.min(top, el.getBoundingClientRect().top - rowTop);
            });
          if (!isFinite(top)) {
            top = BUTTON_GAP;
          }
          // center button on the first line of the piece
          top = Math.max(top - 12, prevBottom + BUTTON_GAP, BUTTON_GAP);
          pos[id] = Math.round(top);
          prevBottom = pos[id] + BUTTON_SIZE;
        }
        heights[i] = prevBottom ? prevBottom + BUTTON_GAP : 0;
      });
      // avoid re-render loop when nothing moved
      if (JSON.stringify(pos) !== JSON.stringify(positions.value)) {
        positions.value = pos;
      }
      if (JSON.stringify(heights) !== JSON.stringify(stripeHeights.value)) {
        stripeHeights.value = heights;
      }
      positionBubble();
    };
    let frame = 0;
    const scheduleLayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };

    /**
     * Outline both pieces of a hovered change
     */
    let hovered = 0;
    // single edit under the pointer (clicking it applies/reverts only this edit)
    let hoveredEdit = 0;
    const applyHover = () => {
      if (!root.value) {
        return;
      }
      root.value
        .querySelectorAll(".ai-hover, .ai-edit-hover")
        .forEach(el => el.classList.remove("ai-hover", "ai-edit-hover"));
      hovered = aiCheck.hoverId;
      if (hovered) {
        root.value
          .querySelectorAll(`[data-cid="${hovered}"]`)
          .forEach(el => el.classList.add("ai-hover"));
      }
      if (hoveredEdit) {
        root.value
          .querySelectorAll(`.ai-side [data-eid="${hoveredEdit}"]`)
          .forEach(el => el.classList.add("ai-edit-hover"));
      }
    };

    watch(
      rows,
      async () => {
        await nextTick();
        applyHover();
        scheduleLayout();
      },
      { flush: "post" }
    );
    watch(() => aiCheck.hoverId, applyHover);

    let resizeObserver: ResizeObserver | null = null;
    onMounted(() => {
      if (!root.value) {
        return;
      }
      // images and formulas change height after the first render
      root.value.addEventListener("load", scheduleLayout, true);
      window.addEventListener("scroll", positionBubble, true);
      window.addEventListener("resize", positionBubble);
      resizeObserver = new ResizeObserver(scheduleLayout);
      resizeObserver.observe(root.value);
      scheduleLayout();
    });
    onBeforeUnmount(() => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", positionBubble, true);
      window.removeEventListener("resize", positionBubble);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (root.value) {
        root.value.removeEventListener("load", scheduleLayout, true);
      }
    });

    const setHover = (id: number) => {
      if (aiCheck.hoverId !== id) {
        store.commit(`aiCheck/${aiCheckMutations.SET_HOVER}`, id);
      }
    };

    return {
      root,
      rows,
      bubble,
      explanation,
      explain,
      hideExplanation,
      leaveExplanation: ({ relatedTarget }: MouseEvent) => {
        if (
          !(
            relatedTarget instanceof Node &&
            bubble.value?.contains(relatedTarget)
          )
        ) {
          hideExplanation();
        }
      },
      positions,
      stripeHeights,
      hoverId: computed(() => aiCheck.hoverId),
      states,
      buttonLabel: (id: number) =>
        states.value[id] === "all"
          ? `Undo change ${id}`
          : states.value[id] === "partial"
          ? `Apply the rest of change ${id}`
          : `Apply change ${id}`,
      status: computed(() => aiCheck.status),
      setHover,
      // one handler for highlighted pieces and arrow buttons: mouseover also fires
      // when pointer moves onto the icon inside a button, so the button must be found here too
      onOver: (e: MouseEvent) => {
        const target = e.target as Element;
        // arrow button highlights all edits of its paragraph,
        // a highlighted edit highlights only itself
        const button = target.closest<HTMLElement>("[data-button-cid]");
        const el = button ? null : target.closest<HTMLElement>("[data-eid]");
        const edit = el ? Number(el.dataset.eid) : 0;
        const changed = edit !== hoveredEdit;
        hoveredEdit = edit;
        setHover(button ? Number(button.dataset.buttonCid) : 0);
        if (changed) {
          applyHover();
        }
      },
      // click on a highlighted edit applies or reverts only this edit
      onClick: (e: MouseEvent) => {
        const target = e.target as Element;
        if (target.closest("[data-button-cid]")) {
          return;
        }
        const el = target.closest<HTMLElement>(".ai-side [data-eid]");
        if (!el) {
          return;
        }
        // links inside an edit must not be followed
        e.preventDefault();
        store.dispatch(
          `aiCheck/${aiCheckActions.toggleEdit}`,
          Number(el.dataset.eid)
        );
      },
      toggle: (id: number) =>
        store.dispatch(`aiCheck/${aiCheckActions.toggleChange}`, id)
    };
  }
});
</script>

<style module>
.view {
  display: flex;
  flex-direction: column;
}
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 64px minmax(0, 1fr);
}
.left {
  background: #ffffff;
}
.right {
  background: #fbfcfe;
}
.bubble {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  right: 8px;
  max-width: 330px;
  padding-left: 14px;
  filter: drop-shadow(0 3px 10px rgba(20, 45, 78, 0.2));
}
.bubble::before {
  content: "";
  position: absolute;
  top: clamp(16px, var(--pointer), 100% - 16px);
  left: 7px;
  width: 14px;
  height: 14px;
  background: #17365b;
  transform: translateY(-50%) rotate(45deg);
}
.reason {
  position: relative;
  max-height: calc(100vh - 16px);
  box-sizing: border-box;
  overflow-y: auto;
  overflow-wrap: anywhere;
  white-space: pre-line;
  border-radius: 10px;
  padding: 12px 16px;
  background: #17365b;
  color: #fff;
  font: 14px/1.5 Roboto, Arial, sans-serif;
}
.stripe {
  position: relative;
  background: #f1f3f4;
  border-left: 1px solid #dadce0;
  border-right: 1px solid #dadce0;
}
.arrow {
  position: absolute;
  left: 9px;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 22px;
  border: 1.5px solid #1f6fd1;
  background: #ffffff;
  color: #1f6fd1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.arrow.hover,
.arrow:focus-visible {
  background: #1f6fd1;
  color: #ffffff;
}
.arrow.done {
  border-color: #2e7d45;
  background: #e3f1e6;
  color: #2e7d45;
}
.arrow.partial {
  border-color: #2e7d45;
  background: linear-gradient(90deg, #e3f1e6 50%, #ffffff 50%);
  color: #2e7d45;
}
.arrow:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>

<style>
@import "./mdTooltip.css";
@import "../../../node_modules/katex/dist/katex.min.css";

/* rendered markdown inside "AI edits" rows (html comes from ai_diff.ts) */
.ai-side {
  padding: 6px 24px;
  color: rgb(32, 33, 36);
  font-family: Roboto, Arial, sans-serif;
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
  overflow-wrap: anywhere;
}
.ai-side > :first-child,
.ai-block > :first-child {
  margin-top: 0;
}
.ai-side > :last-child,
.ai-block > :nth-last-child(2) {
  margin-bottom: 0;
}
/* items of one list are separate rows - keep them close like in a list */
.ai-row-li > .ai-side {
  padding-top: 1px;
  padding-bottom: 1px;
}
.ai-side img {
  max-width: 100%;
}
.ai-side table {
  border-spacing: 0;
  border-collapse: collapse;
}
.ai-side table td,
.ai-side table th {
  border-top: 1px solid black;
  padding: 0.3em;
}
.ai-chg {
  border-radius: 3px;
  padding: 1px 2px;
}
.ai-orig {
  background: #fce3cc;
  color: #7a3a06;
  text-decoration: line-through;
  text-decoration-color: rgba(122, 58, 6, 0.55);
}
.ai-applied {
  background: #e3f1e6;
  color: #1d5b30;
}
.ai-new {
  background: #d6e6fa;
  color: #0b4580;
}
.ai-new-applied {
  background: #edf0f3;
  color: #5f6b7a;
}
.ai-chg img {
  outline: 3px solid currentColor;
  outline-offset: -3px;
}
.ai-empty {
  display: inline-block;
  width: 0;
  height: 1.1em;
  padding: 0;
  margin: 0 2px;
  border-left: 2px solid currentColor;
  vertical-align: text-bottom;
}
.ai-block {
  display: block;
  padding: 4px 8px;
  margin: 2px 0;
}
.ai-placeholder {
  background: transparent;
  border: 1px dashed currentColor;
  font-style: italic;
  text-decoration: none;
}
.ai-orig.ai-hover {
  box-shadow: 0 0 0 2px #c2620f;
}
.ai-applied.ai-hover {
  box-shadow: 0 0 0 2px #2e7d45;
}
.ai-new.ai-hover {
  box-shadow: 0 0 0 2px #1f6fd1;
}
/* single edit can be clicked to apply/revert only it */
.ai-side [data-eid] {
  cursor: pointer;
}
.ai-orig.ai-edit-hover {
  box-shadow: 0 0 0 3px #c2620f;
  background: #f9cfa9;
}
.ai-applied.ai-edit-hover {
  box-shadow: 0 0 0 3px #2e7d45;
  background: #c9e6d0;
}
.ai-new.ai-edit-hover {
  box-shadow: 0 0 0 3px #1f6fd1;
  background: #bcd5f7;
}
.ai-num {
  display: inline-block;
  font-size: 10px;
  font-weight: 700;
  margin-left: 1px;
  color: #5f6368;
  text-decoration: none;
}
</style>
