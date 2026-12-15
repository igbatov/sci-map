<template>
  <div :class="$style.header">
    <div :class="$style.titleRow">
      <h2 :class="$style.title">AI edits</h2>
      <button
        type="button"
        :class="$style.close"
        aria-label="Close AI edits"
        title="Close"
        @click="close"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    <div :class="$style.modeRow">
      <span :class="$style.mode">{{ modeTitle }}</span>
      <button
        type="button"
        :class="$style.secondary"
        :disabled="aiCheck.status === 'loading'"
        @click="switchMode"
      >
        {{ otherModeButton }}
      </button>
    </div>
    <p :class="$style.note">
      Suggestions are made by AI and can be wrong. Check facts before applying
      them.
    </p>

    <div v-if="aiCheck.status === 'loading'" :class="$style.status">
      <i class="pi pi-spin pi-spinner" aria-hidden="true" /> Checking the text…
    </div>
    <div
      v-else-if="aiCheck.status === 'error'"
      :class="[$style.status, $style.error]"
    >
      {{ aiCheck.error }}
    </div>
    <div
      v-else-if="aiCheck.status === 'stale'"
      :class="[$style.status, $style.error]"
    >
      The content was changed by someone else, so these suggestions are out of
      date. Check again to get new ones.
    </div>

    <div :class="$style.actions">
      <span v-if="changesCount !== null" :class="$style.count">
        {{
          changesCount === 0
            ? "No changes suggested"
            : `${changesCount} changes · ${appliedCount} applied` +
              (partialCount ? ` · ${partialCount} partly` : "")
        }}
      </span>
      <span :class="$style.spacer" />
      <button
        v-if="changesCount"
        type="button"
        :class="$style.primary"
        :disabled="aiCheck.status !== 'ready'"
        @click="applyAll"
      >
        Apply all
      </button>
      <button
        type="button"
        :class="$style.secondary"
        :disabled="aiCheck.status === 'loading'"
        @click="checkAgain"
      >
        Check again
      </button>
    </div>

    <div v-if="changesCount" :class="$style.legend">
      <span><span :class="[$style.swatch, $style.orig]" />original</span>
      <span><span :class="[$style.swatch, $style.new]" />AI suggestion</span>
      <span><span :class="[$style.swatch, $style.applied]" />applied</span>
    </div>
  </div>
</template>

<script lang="ts">
import { computed, defineComponent } from "vue";
import { useStore } from "@/store";
import { actions as aiCheckActions } from "@/store/ai_check";
import { ChangeState, changeState } from "@/tools/ai_diff";

export default defineComponent({
  name: "AiEditsHeader",
  setup() {
    const store = useStore();
    const aiCheck = store.state.aiCheck;
    const countChanges = (state: ChangeState) => {
      const diff = aiCheck.diff;
      return diff
        ? diff.changes.filter(
            c => changeState(diff, aiCheck.applied, c.id) === state
          ).length
        : 0;
    };
    return {
      aiCheck,
      changesCount: computed(() =>
        aiCheck.diff ? aiCheck.diff.changes.length : null
      ),
      appliedCount: computed(() => countChanges("all")),
      partialCount: computed(() => countChanges("partial")),
      close: () => store.dispatch(`aiCheck/${aiCheckActions.close}`),
      applyAll: () => store.dispatch(`aiCheck/${aiCheckActions.applyAll}`),
      checkAgain: () =>
        store.dispatch(`aiCheck/${aiCheckActions.runCheck}`, {
          nodeID: aiCheck.nodeID,
          mode: aiCheck.mode
        }),
      modeTitle: computed(() =>
        aiCheck.mode === "language"
          ? "Spelling, grammar and punctuation"
          : "Facts and formulas"
      ),
      otherModeButton: computed(() =>
        aiCheck.mode === "language"
          ? "Check facts and formulas"
          : "Check spelling, grammar and punctuation"
      ),
      switchMode: () =>
        store.dispatch(`aiCheck/${aiCheckActions.runCheck}`, {
          nodeID: aiCheck.nodeID,
          mode: aiCheck.mode === "language" ? "facts" : "language"
        })
    };
  }
});
</script>

<style module>
.header {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-family: Roboto, Arial, sans-serif;
}
.modeRow {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.mode {
  flex: 1;
  font-size: 14px;
  font-weight: 500;
  color: rgb(60, 64, 67);
}
.titleRow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.title {
  flex: 1;
  margin: 0;
  font-family: "Google Sans", Roboto, Arial, sans-serif;
  font-size: 1.25rem;
  font-weight: 400;
  line-height: 1.75rem;
  color: #202124;
}
.close {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #5f6368;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.note {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: #5f6368;
}
.status {
  font-size: 13px;
  line-height: 20px;
  color: #3c4043;
}
.error {
  padding: 8px 10px;
  border-radius: 6px;
  background: #fce8e6;
  color: #a50e0e;
}
.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.count {
  font-size: 13px;
  color: #3c4043;
}
.spacer {
  flex: 1;
}
.primary,
.secondary {
  height: 36px;
  padding: 0 14px;
  border-radius: 18px;
  font-size: 13px;
  cursor: pointer;
}
.primary {
  border: 0;
  background: #1a73e8;
  color: #fff;
  font-weight: 500;
}
.secondary {
  border: 1px solid #dadce0;
  background: #fff;
  color: #3c4043;
}
.primary:disabled,
.secondary:disabled {
  opacity: 0.5;
  cursor: default;
}
.legend {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12px;
  color: #5f6368;
}
.legend > span {
  display: flex;
  align-items: center;
  gap: 5px;
}
.swatch {
  width: 12px;
  height: 12px;
  border-radius: 2px;
}
.orig {
  background: #fce3cc;
}
.new {
  background: #d6e6fa;
}
.applied {
  background: #e3f1e6;
}
</style>
