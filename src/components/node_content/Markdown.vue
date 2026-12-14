<template>
  <p
    v-if="isAuthorized"
    v-show="!editOn"
    v-html="renderedContent"
    @click="setEditOn(true)"
    class="renderedContent"
    :style="contentHeight ? `height: ${contentHeight}; margin-bottom: 0;` : ''"
  />
  <p
    v-else
    v-html="renderedContent"
    class="renderedContent"
    :style="contentHeight ? `height: ${contentHeight}; margin-bottom: 0;` : ''"
  />
  <textarea
    class="rawContent p-inputtextarea p-inputtext p-component p-inputtextarea-resizable"
    style="display: none"
    ref="txtarea"
    :rows="rows ? rows : 1"
    :value="content"
    @input="changeContent($event.target.value)"
    @focusout="setEditOn(false)"
  />
</template>

<script lang="ts">
import { computed, ref } from "vue";
import { useStore } from "@/store";
import Token from "markdown-it/lib/token";
import {escapeHtml} from "markdown-it/lib/common/utils";
import { createMarkdown } from "@/tools/markdown";

const md = createMarkdown();

export default {
  name: "Markdown",
  emits: ["content-changed"],
  props: {
    content: {
      type: String,
      required: true
    },
    rows: {
      type: Number,
      required: false
    },
    height: {
      type: String,
      required: false
    },
    allowEdit: {
      type: Boolean,
      required: true
    },
    editClickBegin: {
      type: Function,
      required: false
    },
    editClickFinish: {
      type: Function,
      required: false
    }
  },
  setup(props: any, ctx: any) {
    const store = useStore();

    function markSearchWords(tokens: Token[], idx: number) {
      if (store.state.searchResult.searchString.length === 0) {
        return escapeHtml(tokens[idx].content)
      }
      // traverse all children token with type === text
      // and mark search words
      const searchWords = store.state.searchResult.searchString.toLowerCase().
      split(/\s+/).
      filter(w => w.length>0);

      const newWords = [];
      const token = tokens[idx];
      if (token.type === 'text' && token.content.length > 0) {
        const words = token.content.split(/\s+/);
        for (const word of words) {
          if (word.length === 0) {
            continue;
          }
          let wordMarked = false;
          for (const searchWord of searchWords) {
            if (word.toLowerCase().startsWith(searchWord)) {
              newWords.push(`<span style="background-color: springgreen;">${escapeHtml(word)}</span>`);
              wordMarked = true;
              break;
            }
          }
          if (!wordMarked) {
            newWords.push(escapeHtml(word));
          }
        }
      }

      return newWords.join(' ');
    }

    md.renderer.rules.text = markSearchWords
    const renderedContent = computed(() => {
      return md.render(props.content);
    });
    const editOn = ref(false);

    const txtarea = ref<HTMLTextAreaElement | null>(null);

    const contentHeight = computed(()=>{
      if (props.height) {
        return props.height
      }

      if (props.content.length) {
        return ''
      }

      return '3rem';
    })

    return {
      contentHeight,
      isAuthorized: computed(
        () =>
          props.allowEdit &&
          store.state.user &&
          store.state.user.user &&
          !store.state.user.user.isAnonymous
      ),
      editOn,
      txtarea,
      setEditOn: (val: boolean) => {
        editOn.value = val;
        if (val && txtarea.value) {
          props.editClickBegin();
          txtarea.value.style.display = "block";
          txtarea.value.focus();
          txtarea.value.style.height = txtarea.value.scrollHeight + 3 + "px";
          props.editClickFinish();
          // txtarea.value.setSelectionRange(3, 3);
        }
        if (!val && txtarea.value) {
          txtarea.value.style.display = "none";
        }
      },
      renderedContent,
      changeContent: (value: string) => {
        ctx.emit("content-changed", value);
      }
    };
  }
};
</script>

<style scoped>
@import "./mdTooltip.css";
@import "../../../node_modules/katex/dist/katex.min.css";
.renderedContent {
  padding: 8px 9px;
  color: rgb(32, 33, 36);
  font-family: Roboto, Arial, sans-serif;
  font-size: 14px;
  font-weight: 400;
  letter-spacing: normal;
  line-height: 20px;
  margin-right: 4px;
  text-align: left;
  text-wrap: wrap;
  overflow-y: scroll;
  table :is(td, th) {
    border-top: 1px solid black;
    padding: 0.3em;
  }
  table {
    border-spacing: 0;
    border-collapse: collapse;
  }
  tr:nth-child(even) {
    background-color: #f9f9f9;
  }
}
.rawContent {
  margin-top: 20px;
  overflow-y: scroll;
  height: 100%;
  font-family: Roboto, Arial, sans-serif;
  font-size: 14px;
  font-weight: 400;
  letter-spacing: normal;
  line-height: 20px;
  padding: 8px 10px;
}
</style>
