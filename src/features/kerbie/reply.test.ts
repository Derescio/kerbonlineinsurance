import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { Reply } from "./Reply";
import { safeHref } from "./reply-links";

// Kerbie's replies render as limited Markdown (7.2, decision 21): paragraphs, bold, lists and Kerb
// links. Raw HTML never renders, and a link anywhere else becomes plain text.

const html = (text: string) => renderToStaticMarkup(createElement(Reply, { text }));

describe("safeHref", () => {
  it("keeps Kerb paths and the contact us mailto", () => {
    expect(safeHref("/quote/car")).toBe("/quote/car");
    expect(safeHref("/account/claims")).toBe("/account/claims");
    expect(safeHref("mailto:hello@kerb.opsedsolutions.com")).toBe(
      "mailto:hello@kerb.opsedsolutions.com",
    );
  });

  it("drops other sites, protocol-relative, javascript: and data: links", () => {
    for (const href of [
      "https://evil.example",
      "//evil.example/x",
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<b>x</b>",
      "mailto:someone@else.com",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/ok\\..\\evil",
      "/a b",
      "",
    ]) {
      expect(safeHref(href), href).toBeNull();
    }
  });
});

describe("Reply", () => {
  it("keeps paragraphs, bold, lists and Kerb links", () => {
    const out = html(
      "An excess.\n\n- **Compulsory**: set by us.\n- Voluntary.\n\n1. One\n\n[get a quote](/quote/car)",
    );
    expect(out).toContain("<p>An excess.</p>");
    expect(out).toContain("<strong>Compulsory</strong>");
    expect(out).toMatch(/<ul>[\s\S]*<li>/);
    expect(out).toMatch(/<ol>[\s\S]*<li>One<\/li>/);
    expect(out).toContain('<a href="/quote/car">get a quote</a>');
  });

  it("strips raw HTML and <script>", () => {
    const out = html(
      'Hi <script>alert(1)</script><b onclick="x()">bold</b> <img src=x onerror=alert(1)>',
    );
    expect(out).not.toMatch(/<script|<b |onclick|onerror|<img/i);
  });

  it("renders images, headings, tables and code as text", () => {
    const out = html(
      "# Title\n\n![pic](/x.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n`code`\n\n```\nblock\n```",
    );
    expect(out).not.toMatch(/<h1|<img|<table|<code|<pre/);
    expect(out).toContain("Title");
    expect(out).toContain("code");
  });

  it("turns https://evil.example, //evil.example, javascript: and data: links into text", () => {
    const out = html(
      "[a](https://evil.example) [b](//evil.example) [c](javascript:alert(1)) [d](data:text/html,x)",
    );
    expect(out).not.toContain("<a");
    expect(out).toContain("a b c d");
  });

  it("contact us links to the mailto", () => {
    expect(html("[contact us](mailto:hello@kerb.opsedsolutions.com)")).toContain(
      '<a href="mailto:hello@kerb.opsedsolutions.com">contact us</a>',
    );
  });
});
