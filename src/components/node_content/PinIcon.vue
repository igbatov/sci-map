<template>
  <div
    style="cursor: pointer;"
    @mouseenter="mouseOver = true"
    @mouseleave="mouseOver = false"
  >
    <div v-if="isPinned || mouseOver" class="pin">
      <img
        style="height: 35px"
        alt="pin-off"
        src="../../assets/images/pin-on.svg"
      />
    </div>
    <div v-else class="pin">
      <img
        style="height: 35px"
        alt="pin-on"
        src="../../assets/images/pin-off.svg"
      />
    </div>
  </div>
</template>

<script>
import { useStore } from "@/store";
import { computed, ref, watch } from "vue";

export default {
  name: "PinIcon",
  setup() {
    const store = useStore();
    const mouseOver = ref(false);
    watch(
      () => store.state.tree.selectedNodeId,
      async () => {
        mouseOver.value = false;
      }
    );
    return {
      isPinned: computed(
        () =>
          store.state.pin.pins[store.state.tree.selectedNodeId] !== undefined
      ),
      mouseOver
    };
  }
};
</script>

<style scoped>
.pin {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin: 10px 0 0 10px;
  background: white;
  border-radius: 8px;
}
</style>
