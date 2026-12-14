<template>
  <button
    type="button"
    :class="[$style.button, isOn ? $style.on : '']"
    :aria-pressed="isOn"
    aria-label="AI check"
    title="AI check"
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
      <path d="M4 6h11M4 10h11M4 14h7" />
      <path d="M13 18l2.5 2.5L21 15" />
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
        await store.dispatch(
          `aiCheck/${aiCheckActions.runCheck}`,
          props.nodeID
        );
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
