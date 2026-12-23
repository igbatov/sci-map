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
    <div :class="$style.field">
      <span id="ai-check-mode">Check</span>
      <Dropdown
        v-model="mode"
        aria-labelledby="ai-check-mode"
        :options="modeOptions"
        optionLabel="label"
        optionValue="id"
        :disabled="loading"
      />
    </div>
    <div :class="$style.modelRow">
      <div :class="$style.field">
        <span id="ai-check-provider">Provider</span>
        <Dropdown
          v-model="provider"
          aria-labelledby="ai-check-provider"
          :options="providerOptions"
          optionLabel="label"
          optionValue="id"
          :disabled="loading"
        />
      </div>
      <div :class="$style.field">
        <span id="ai-check-model">Model</span>
        <Dropdown
          v-model="model"
          aria-labelledby="ai-check-model"
          :options="providers[provider].models"
          :disabled="loading"
        />
      </div>
    </div>
    <p :class="$style.note">
      Suggestions are made by AI and can be wrong. Check facts before applying
      them.
    </p>

    <div v-if="loading" :class="$style.status">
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

    <div v-if="aiCheck.diff && selectionChanged" :class="$style.status">
      Current results · {{ modes[aiCheck.mode] }} ·
      {{ aiCheck.lastModel.model }}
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
        :class="changesCount ? $style.secondary : $style.primary"
        :disabled="loading"
        @click="runCheck"
      >
        {{
          aiCheck.status === "idle" || selectionChanged
            ? "Run check"
            : "Check again"
        }}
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
import { computed, defineComponent, ref } from "vue";
import Dropdown from "primevue/dropdown";
import { useStore } from "@/store";
import {
  actions as aiCheckActions,
  mutations as aiCheckMutations,
  defaults,
  providers
} from "@/store/ai_check";
import { ChangeState, changeState } from "@/tools/ai_diff";

export default defineComponent({
  name: "AiEditsHeader",
  components: { Dropdown },
  setup() {
    const store = useStore();
    const aiCheck = store.state.aiCheck;
    const mode = ref(aiCheck.mode);
    const modes = {
      facts: "Facts and formulas",
      language: "Spelling, grammar and punctuation"
    };
    const selection = computed(() => aiCheck.selection || defaults[mode.value]);
    const setSelection = (provider: string, model: string) =>
      store.commit(`aiCheck/${aiCheckMutations.SET_SELECTION}`, {
        provider,
        model
      });
    const provider = computed({
      get: () => selection.value.provider,
      set: (id: string) => {
        const preset = defaults[mode.value];
        setSelection(
          id,
          id === preset.provider ? preset.model : providers[id].models[0]
        );
      }
    });
    const model = computed({
      get: () => selection.value.model,
      set: (id: string) => setSelection(provider.value, id)
    });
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
      mode,
      modes,
      modeOptions: Object.entries(modes).map(([id, label]) => ({ id, label })),
      providerOptions: Object.entries(providers).map(([id, { label }]) => ({
        id,
        label
      })),
      providers,
      provider,
      model,
      loading: computed(() => aiCheck.status === "loading"),
      selectionChanged: computed(
        () =>
          mode.value !== aiCheck.mode ||
          provider.value !== aiCheck.lastModel?.provider ||
          model.value !== aiCheck.lastModel?.model
      ),
      changesCount: computed(() =>
        aiCheck.diff ? aiCheck.diff.changes.length : null
      ),
      appliedCount: computed(() => countChanges("all")),
      partialCount: computed(() => countChanges("partial")),
      close: () => store.dispatch(`aiCheck/${aiCheckActions.close}`),
      applyAll: () => store.dispatch(`aiCheck/${aiCheckActions.applyAll}`),
      runCheck: () =>
        store.dispatch(`aiCheck/${aiCheckActions.runCheck}`, {
          nodeID: aiCheck.nodeID,
          mode: mode.value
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
.modelRow {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: rgb(60, 64, 67);
}
.modelRow .field {
  flex: 1 1 135px;
}
.modelRow .field:last-child {
  flex: 2 1 185px;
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
