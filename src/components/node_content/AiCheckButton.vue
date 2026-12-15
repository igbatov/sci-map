<template>
  <button
    type="button"
    :class="[$style.button, isOn ? $style.on : '']"
    :aria-pressed="isOn"
    aria-label="AI check"
    title="AI check of facts and formulas"
    @click="toggle"
  >
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <!-- "AI" drawn with strokes (does not depend on fonts) and a check mark -->
      <path d="M2.5 15.5L6 4.5l3.5 11M3.8 11.5h4.4" />
      <path d="M13 4.5v11M11.3 4.5h3.4M11.3 15.5h3.4" />
      <path d="M14.5 19l2.5 2.5L22.5 16" />
    </svg>
  </button>
</template>

<script lang="ts">
import { computed, defineComponent } from "vue";
import { useConfirm } from "primevue/useconfirm";
import { actions, useStore } from "@/store";
import { actions as aiCheckActions } from "@/store/ai_check";

export default defineComponent({
  name: "AiCheckButton",
  props: {
    nodeID: {
      type: String,
      required: true
    }
  },
  setup(props) {
    const store = useStore();
    const confirm = useConfirm();
    const isOn = computed(
      () =>
        store.state.aiCheck.open && store.state.aiCheck.nodeID === props.nodeID
    );
    return {
      isOn,
      toggle: async () => {
        if (!store.state.user.user || store.state.user.user.isAnonymous) {
          await store.dispatch(`${actions.confirmSignInPopup}`, {
            confirm,
            message: "Please authorize to use AI check"
          });
          return;
        }
        if (isOn.value) {
          await store.dispatch(`aiCheck/${aiCheckActions.close}`);
          return;
        }
        // facts and formulas; spelling, grammar and punctuation are checked
        // by a separate button in "AI edits" sidebar
        await store.dispatch(`aiCheck/${aiCheckActions.runCheck}`, {
          nodeID: props.nodeID,
          mode: "facts"
        });
      }
    };
  }
});
</script>

<style module>
.button {
  margin-top: 10px;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1.5px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: rgb(95, 99, 104);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.button:hover {
  color: #1a73e8;
}
.on {
  border-color: #1a73e8;
  background: #e8f0fe;
  color: #1a73e8;
}
</style>
