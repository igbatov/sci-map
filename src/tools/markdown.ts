import MarkdownIt from "markdown-it";
import { tooltip } from "@/components/node_content/mdTooltipPlugin";
const mdKatex = require('markdown-it-katex'); // eslint-disable-line
const mdImsize = require('markdown-it-imsize'); // eslint-disable-line
const mdContainer = require('markdown-it-container'); // eslint-disable-line
const mdVideo = require('markdown-it-block-embed'); // eslint-disable-line

/**
 * createMarkdown returns markdown-it instance configured the same way
 * as node content is rendered everywhere on the site.
 * Each call returns a new instance, so caller can override renderer rules
 * (as Markdown.vue does for search words) without affecting others.
 */
export function createMarkdown(): MarkdownIt {
  const md = new MarkdownIt();
  md.use(mdKatex, { output: "html" })
    .use(mdImsize)
    .use(tooltip)
    .use(mdVideo, {
      containerClassName: "video-embed",
      youtube: {
        width: 370,
        height: 209
      }
    })
    .use(mdContainer, "warning", {
      validate: function(params: any) {
        return params.trim().match(/^warning$/);
      },
      render: function(tokens: any, idx: any) {
        const m = tokens[idx].info.trim().match(/^warning(.*)$/);
        if (tokens[idx].nesting === 1) {
          // opening tag
          return (
            '<div style="background-color: #c6f68d; padding-left:0.5rem;">' +
            md.utils.escapeHtml(m[1]) +
            "\n"
          );
        } else {
          // closing tag
          return "</div>\n";
        }
      }
    });

  // add target=_blank to links
  const defaultLinkRender =
    md.renderer.rules.link_open ||
    function(tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options);
    };
  md.renderer.rules.link_open = function(tokens, idx, options, env, self) {
    // Add a new `target` attribute, or replace the value of the existing one.
    tokens[idx].attrSet("target", "_blank");

    // Pass the token to the default renderer.
    return defaultLinkRender(tokens, idx, options, env, self);
  };

  return md;
}
