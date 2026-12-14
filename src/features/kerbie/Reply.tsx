import Markdown from "react-markdown";

import { safeHref } from "./reply-links";

// One Kerbie reply as limited Markdown (7.2, decision 21). Model output is untrusted text: raw HTML
// is skipped, only paragraphs, bold, lists and links render (anything else is unwrapped to its
// text), and a link that isn't a Kerb page or contact us becomes plain text.

const ALLOWED = ["p", "strong", "em", "ul", "ol", "li", "a", "br"];

export function Reply({ text }: { text: string }) {
  return (
    <Markdown
      skipHtml
      allowedElements={ALLOWED}
      unwrapDisallowed
      urlTransform={(url) => safeHref(url) ?? ""}
      components={{
        a: ({ href, children }) => {
          const safe = href ? safeHref(href) : null;
          return safe ? <a href={safe}>{children}</a> : <>{children}</>;
        },
      }}
    >
      {text}
    </Markdown>
  );
}
