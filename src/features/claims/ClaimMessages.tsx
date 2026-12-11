import { useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Card } from "#/components/display/Card";
import { Textarea } from "#/components/forms/Textarea";
import { cx } from "#/lib/cx";
import type { MessageView } from "#/server/data/claims";

import { clockTime, londonDay, longDate } from "./claim-page-model";
import type { SubmittedStatus } from "./status-labels";
import { useClaimMessages, type SendFn, type ThreadItem } from "./use-claim-messages";

// "Messages" (6.6, decision 8; Figma 304:4987, 304:5555–304:5903): the thread with the claims
// handler, by day, and a reply box while the claim is open or declined. Bodies are plain text.

const MAX = 2000;
const COUNT_FROM = 1900;
const OPEN_TO_MESSAGES: readonly SubmittedStatus[] = [
  "received",
  "assessing",
  "approved",
  "declined",
];
const thousands = new Intl.NumberFormat("en-GB");

export function ClaimMessages({
  status,
  handlerName,
  messages,
  send,
}: {
  status: SubmittedStatus;
  handlerName: string | null;
  messages: MessageView[];
  send: SendFn;
}) {
  const thread = useClaimMessages(messages, send);
  // A message shown as New keeps its pill for the rest of the visit, though the page marks it
  // read (decision 10)
  const shownNew = useRef(new Set<string>());
  for (const m of messages) if (m.isNew) shownNew.current.add(m.id);

  const open = OPEN_TO_MESSAGES.includes(status);
  return (
    <Card as="section" variant="outline" aria-labelledby="claim-messages" className="claim__card">
      <h2 id="claim-messages" className="claims__h3 claim__card-title">
        Messages
      </h2>
      <p className="claim__small">Your conversation with {handlerName ?? "our claims team"}</p>
      {thread.items.length === 0 ? (
        <p className="claims__muted">
          Your handler will message you here. You can also send a message now.
        </p>
      ) : (
        <Thread
          items={thread.items}
          isNew={(id) => shownNew.current.has(id)}
          onRetry={thread.retry}
        />
      )}
      {open ? (
        <Composer onSend={thread.send} />
      ) : (
        <div className="claim__closed">
          <p>This claim is closed. For anything new, start a claim.</p>
          <a href="/account/claims/new" className="kb-btn kb-btn--accent kb-btn--md">
            <span>Start a claim</span>
          </a>
        </div>
      )}
    </Card>
  );
}

function Thread({
  items,
  isNew,
  onRetry,
}: {
  items: ThreadItem[];
  isNew: (id: string) => boolean;
  onRetry: (id: string) => void;
}) {
  let lastDay = "";
  return (
    <ol className="claim__thread">
      {items.map((item) => {
        const at = item.kind === "message" ? item.message.createdAt : null;
        const day = at ? londonDay(at) : lastDay;
        const separator = at && day !== lastDay ? longDate(at) : null;
        lastDay = day;
        return (
          <li key={item.kind === "message" ? item.message.id : item.pending.id}>
            {separator ? <p className="claim__thread-day">{separator}</p> : null}
            {item.kind === "message" ? (
              <Bubble message={item.message} isNew={isNew(item.message.id)} />
            ) : (
              <PendingBubble pending={item.pending} onRetry={onRetry} />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Bubble({ message, isNew }: { message: MessageView; isNew: boolean }) {
  const staff = message.from === "staff";
  return (
    <div className={cx("claim__bubble", staff ? "claim__bubble--staff" : "claim__bubble--mine")}>
      {staff && isNew ? <span className="kb-badge kb-badge--info claim__new">New</span> : null}
      <p className="claim__bubble-from">
        {staff
          ? message.senderName
            ? `${message.senderName} · Claims handler`
            : "Claims handler"
          : "You"}
      </p>
      <p className="claim__bubble-body">{message.body}</p>
      <p className="claim__bubble-time">{clockTime(message.createdAt)}</p>
    </div>
  );
}

function PendingBubble({
  pending,
  onRetry,
}: {
  pending: { id: string; body: string; state: "sending" | "failed" | "limited" };
  onRetry: (id: string) => void;
}) {
  return (
    <div
      className={cx(
        "claim__bubble claim__bubble--mine",
        pending.state === "sending" && "claim__bubble--sending",
      )}
    >
      <p className="claim__bubble-from">You</p>
      <p className="claim__bubble-body">{pending.body}</p>
      {pending.state === "sending" ? (
        <p className="claim__bubble-time">Sending…</p>
      ) : pending.state === "limited" ? (
        <p role="alert" className="claim__bubble-error">
          You’ve sent a lot of messages. Try again in a few minutes.
        </p>
      ) : (
        <p role="alert" className="claim__bubble-error">
          <span>Not sent.</span>{" "}
          <button type="button" className="claim__link-button" onClick={() => onRetry(pending.id)}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}

function Composer({ onSend }: { onSend: (body: string) => void }) {
  const [text, setText] = useState("");
  const length = text.trim().length;
  const over = text.length > MAX;
  const counter =
    text.length >= COUNT_FROM
      ? `${thousands.format(text.length)} / ${thousands.format(MAX)}`
      : "Up to 2,000 characters";
  return (
    <form
      className="claim__composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (length === 0 || over) return;
        onSend(text.trim());
        setText("");
      }}
    >
      <Textarea
        label="Your message"
        rows={4}
        placeholder="Write a message to your handler…"
        value={text}
        hint={over ? undefined : counter}
        error={over ? counter : undefined}
        onChange={(e) => setText(e.target.value)}
      />
      <Button
        type="submit"
        variant="primary"
        disabled={length === 0 || over}
        className="claim__send"
      >
        Send
      </Button>
    </form>
  );
}
