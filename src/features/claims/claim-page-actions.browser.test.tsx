import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import type { MyClaimFile } from "#/server/data/files";
import { renderWithRouter } from "#/test/router";

import { ClaimFiles } from "./ClaimFiles";
import { ClaimMessages } from "./ClaimMessages";
import { ClaimPage } from "./ClaimPage";
import { claimPage, priya, thread } from "./claim-page.fixtures";
import type { SubmittedStatus } from "./status-labels";

// The claim page's two sections that write (6.6, decisions 8, 10 and 11; Figma 304:5555–304:6375):
// replying to the handler and adding files after submit.

const fns = vi.hoisted(() => ({
  listMyClaimFilesFn: vi.fn(),
  claimUploadDeps: { createUpload: vi.fn(), confirmUpload: vi.fn(), put: vi.fn() },
}));
vi.mock("./server", () => fns);

beforeEach(() => {
  fns.listMyClaimFilesFn.mockReset().mockResolvedValue([]);
});

const sent = (body: string) => ({
  ok: true as const,
  data: {
    id: `s-${body.length}`,
    from: "customer" as const,
    senderName: null,
    body,
    createdAt: "2026-09-26T15:00:00.000Z",
    isNew: false,
  },
});

async function showMessages(status: SubmittedStatus = "assessing", messages = thread) {
  const send = vi.fn();
  const { screen } = await renderWithRouter(
    <ClaimMessages status={status} handlerName="Priya Shah" messages={messages} send={send} />,
    "/account/claims/KRB-C-20931",
  );
  return { send, screen };
}

const box = () => page.getByRole("textbox", { name: "Your message" });
const sendButton = () => page.getByRole("button", { name: "Send" });

describe("ClaimMessages", () => {
  it("groups by day, with the handler's name, You, and New on unread staff messages", async () => {
    await showMessages();
    const messages = page.getByRole("region", { name: "Messages" });
    await expect.element(messages.getByText("Your conversation with Priya Shah")).toBeVisible();
    await expect.element(messages.getByText("26 Sep 2026")).toBeVisible();
    expect(messages.getByText("Priya Shah · Claims handler").elements()).toHaveLength(2);
    await expect.element(messages.getByText("You", { exact: true })).toBeVisible();
    expect(messages.getByText("New", { exact: true }).elements()).toHaveLength(1);
  });

  it("shows the empty state", async () => {
    await showMessages("received", []);
    await expect
      .element(
        page.getByText("Your handler will message you here. You can also send a message now."),
      )
      .toBeVisible();
  });

  it("renders a body with HTML and line breaks as text", async () => {
    await showMessages("assessing", [
      priya({ body: "<script>alert(1)</script>\nLine two\nLine three" }),
    ]);
    const body = page.getByText(/<script>alert\(1\)<\/script>/);
    await expect.element(body).toBeVisible();
    expect(body.element().textContent).toContain("\nLine two\nLine three");
    expect(document.querySelectorAll(".claim__thread script")).toHaveLength(0);
  });

  it("shows the counter from 1,900, an error over 2,000, and disables Send", async () => {
    await showMessages();
    await userEvent.fill(box(), "x".repeat(1950));
    await expect.element(page.getByText("1,950 / 2,000")).toBeVisible();
    await expect.element(sendButton()).toBeEnabled();
    await userEvent.fill(box(), "x".repeat(2001));
    await expect.element(page.getByText("2,001 / 2,000")).toBeVisible();
    await expect.element(sendButton()).toBeDisabled();
  });

  it("can't send a blank message", async () => {
    await showMessages();
    await userEvent.fill(box(), "   ");
    await expect.element(sendButton()).toBeDisabled();
  });

  it("shows the message as Sending…, then sent", async () => {
    const { send } = await showMessages();
    let resolve: (value: unknown) => void = () => undefined;
    send.mockReturnValue(new Promise((r) => (resolve = r)));
    await userEvent.fill(box(), "Here is the photo.");
    await userEvent.click(sendButton());
    await expect.element(page.getByText("Sending…")).toBeVisible();
    await expect.element(box()).toHaveValue("");
    resolve(sent("Here is the photo."));
    await expect.element(page.getByText("Sending…")).not.toBeInTheDocument();
    await expect.element(page.getByText("Here is the photo.")).toBeVisible();
  });

  it("a failure shows Not sent. Try again; the retry sends the same key", async () => {
    const { send } = await showMessages();
    send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(sent("Hello"));
    await userEvent.fill(box(), "Hello");
    await userEvent.click(sendButton());
    await expect.element(page.getByText("Not sent.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText("Not sent.")).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it("a rate-limit refusal shows its sentence with no retry", async () => {
    const { send } = await showMessages();
    send.mockResolvedValue({ ok: false, limited: true });
    await userEvent.fill(box(), "Hello");
    await userEvent.click(sendButton());
    await expect
      .element(page.getByText("You’ve sent a lot of messages. Try again in a few minutes."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("settled shows the closed line and Start a claim, with no composer", async () => {
    await showMessages("settled");
    await expect
      .element(page.getByText("This claim is closed. For anything new, start a claim."))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Start a claim" }))
      .toHaveAttribute("href", "/account/claims/new");
    await expect.element(box()).not.toBeInTheDocument();
  });

  it("declined keeps the composer", async () => {
    await showMessages("declined");
    await expect.element(box()).toBeVisible();
  });

  it("keeps a New pill after a reload marks the message read", async () => {
    // Rendered without the router, so the rerender keeps the same tree (as a route refresh does)
    const screen = await render(
      <ClaimMessages
        status="assessing"
        handlerName="Priya Shah"
        messages={thread}
        send={vi.fn()}
      />,
    );
    await screen.rerender(
      <ClaimMessages
        status="assessing"
        handlerName="Priya Shah"
        messages={thread.map((m) => ({ ...m, isNew: false }))}
        send={vi.fn()}
      />,
    );
    expect(page.getByText("New", { exact: true }).elements()).toHaveLength(1);
  });
});

describe("ClaimPage marks seen again", () => {
  it("a reload that brings newer data calls markSeen again; one with nothing new doesn't", async () => {
    const markSeen = vi.fn().mockResolvedValue(undefined);
    const first = claimPage("assessing");
    const screen = await render(
      <ClaimPage claim={first} now={new Date("2026-10-10T12:00:00Z")} markSeen={markSeen} />,
    );
    await vi.waitFor(() => expect(markSeen).toHaveBeenCalledTimes(1));
    await screen.rerender(
      <ClaimPage claim={first} now={new Date("2026-10-10T12:00:30Z")} markSeen={markSeen} />,
    );
    expect(markSeen).toHaveBeenCalledTimes(1);
    await screen.rerender(
      <ClaimPage
        claim={{ ...first, lastUpdatedAt: new Date("2026-10-10T12:00:40Z") }}
        now={new Date("2026-10-10T12:01:00Z")}
        markSeen={markSeen}
      />,
    );
    await vi.waitFor(() => expect(markSeen).toHaveBeenCalledTimes(2));
    expect(markSeen).toHaveBeenLastCalledWith(new Date("2026-10-10T12:01:00Z"));
  });

  it("tells the bell once it has marked things read (final review)", async () => {
    const heard = vi.fn();
    window.addEventListener("kerb:notifications-changed", heard);
    try {
      await render(
        <ClaimPage
          claim={claimPage("assessing")}
          now={new Date("2026-10-10T12:00:00Z")}
          markSeen={vi.fn().mockResolvedValue(undefined)}
        />,
      );
      await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    } finally {
      window.removeEventListener("kerb:notifications-changed", heard);
    }
  });
});

const file = (n: number, over: Partial<MyClaimFile> = {}): MyClaimFile => ({
  id: `f${n}`,
  kind: "claim_photo",
  status: "ready",
  mime: "image/webp",
  sizeBytes: 900_000,
  width: 2048,
  height: 1536,
  createdAt: new Date("2026-09-24T16:50:00Z"),
  confirmedAt: new Date("2026-09-24T16:50:00Z"),
  thumbUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  ...over,
});

const files = [
  file(1),
  file(2),
  file(3),
  file(4, { confirmedAt: new Date("2026-09-25T10:00:00Z") }),
  file(5, { kind: "claim_document", mime: "application/pdf", thumbUrl: null }),
];

function showFiles(status: SubmittedStatus = "assessing", list: MyClaimFile[] = files) {
  return renderWithRouter(
    <ClaimFiles
      claimId="01a22f20-a0a2-767c-865a-542b78d7d238"
      reference="KRB-C-20931"
      status={status}
      submittedAt={new Date("2026-09-24T16:58:00Z")}
      files={list}
    />,
  );
}

describe("ClaimFiles", () => {
  it("shows counters, no remove, and Added under a file sent after submit", async () => {
    await showFiles();
    const section = page.getByRole("region", { name: "Photos and documents" });
    await expect.element(section.getByText("4 of 10")).toBeVisible();
    await expect.element(section.getByText("1 of 5")).toBeVisible();
    await expect.element(section.getByText("Document_1_KRB-C-20931")).toBeVisible();
    expect(section.getByRole("button", { name: /Remove/ }).elements()).toHaveLength(0);
    expect(section.getByText("Added 25 Sep").elements()).toHaveLength(1);
    await expect
      .element(section.getByText("Files can’t be removed after you submit your claim."))
      .toBeVisible();
  });

  it.each(["received", "assessing", "approved"] as const)(
    "%s offers Add photos and Add documents",
    async (status) => {
      await showFiles(status);
      await expect.element(page.getByRole("button", { name: "Add photos" })).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Add documents" })).toBeVisible();
    },
  );

  it("an open claim with no files keeps its counters and says none were added", async () => {
    await showFiles("assessing", []);
    const section = page.getByRole("region", { name: "Photos and documents" });
    await expect.element(section.getByText("0 of 10")).toBeVisible();
    await expect.element(section.getByText("No photos added")).toBeVisible();
    await expect.element(section.getByText("No documents added")).toBeVisible();
  });

  it.each(["declined", "settled"] as const)(
    "%s with no files says none were added, with no counters",
    async (status) => {
      await showFiles(status, []);
      const section = page.getByRole("region", { name: "Photos and documents" });
      await expect.element(section.getByText("No photos added")).toBeVisible();
      await expect.element(section.getByText("No documents added")).toBeVisible();
      await expect.element(section.getByText("0 of 10")).not.toBeInTheDocument();
      await expect.element(section.getByText("0 of 5")).not.toBeInTheDocument();
    },
  );

  it("a closed claim with files shows them without counters", async () => {
    await showFiles("settled");
    const section = page.getByRole("region", { name: "Photos and documents" });
    await expect.element(section.getByText("Document_1_KRB-C-20931")).toBeVisible();
    // Checked once the files have rendered, not polled
    expect(section.element().textContent).not.toMatch(/\d+ of (10|5)/);
  });

  it.each(["declined", "settled"] as const)("%s shows the files only", async (status) => {
    await showFiles(status);
    await expect.element(page.getByRole("button", { name: "Add photos" })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Add documents" }))
      .not.toBeInTheDocument();
  });
});
