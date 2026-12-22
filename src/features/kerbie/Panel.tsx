import { useChat } from "@ai-sdk/react";
import { useRouter } from "@tanstack/react-router";
import { DefaultChatTransport } from "ai";
import type { UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { IconButton } from "#/components/actions/IconButton";
import { Alert } from "#/components/feedback/Alert";
import { Turnstile } from "#/features/auth/Turnstile";
import { helpHref } from "#/features/quote/help";
import { cx } from "#/lib/cx";

import { BURST_MESSAGES, BURST_MINUTES, MAX_USER_CHARS } from "./limits";
import { Mark, type MarkState } from "./Mark";
import { DisplayParts } from "./DisplayParts";
import { displayOf, errorCode, messagesToSend, textOf, withDecided } from "./panel-model";
import { Reply } from "./Reply";
import { loadThread, saveThread, tabStorage } from "./thread-store";

// Kerbie's panel (7.2, decisions 16 to 21), from the 7.1 frames: guest and signed-in empty
// (399:26709 to 399:26711), bot check (399:26712), thinking and streaming (399:26714, 399:26715),
// answered (399:26716), long thread (399:26722), error, offline, limits and unavailable
// (399:26724 to 399:26728). History lives here and in the tab's sessionStorage (thread-store.ts):
// it survives a refresh, not a closed tab, and never reaches the server's storage.

/** Signed in (7.4, decision 14; frame 5): "Add a driver" is back with 7.5's actions */
const SIGNED_IN_SUGGESTIONS = [
  "When does my car policy renew?",
  "Where’s my certificate of insurance?",
  "How’s my claim going?",
  "Add a driver to my car policy",
];

const GUEST_SUGGESTIONS = [
  "What’s an excess?",
  "What does comprehensive cover include?",
  "How do I make a claim?",
  "What do customers say about Kerb?",
];

export interface PanelProps {
  open: boolean;
  onClose: () => void;
  calm: boolean;
  /** A car or home policy page's tint; already null when calm */
  tint?: "car" | "home" | null;
  signedInName: string | null;
  /** The account the thread belongs to; null for a guest (7.4, decisions 16 and 28) */
  ownerId?: string | null;
}

function ContactUs({ children = "contact us" }: { children?: string }) {
  return <a href={helpHref}>{children}</a>;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export default function Panel({
  open,
  onClose,
  calm,
  tint = null,
  signedInName,
  ownerId = null,
}: PanelProps) {
  const signedIn = signedInName !== null;
  const token = useRef<string | null>(null);
  // The page a question came from, as the deepest route id, never the URL (7.3, decision 3). No
  // router (a test, or an error boundary outside one) sends no page.
  const router = useRouter({ warn: false });
  const routerRef = useRef(router);
  routerRef.current = router;
  /** The token the last request carried, until we know whether the bot check used it */
  const sentToken = useRef<string | null>(null);
  /** One automatic resend per question after a refused bot check, so a failing check can't loop */
  const autoRetried = useRef(false);
  const [available, setAvailable] = useState(true);
  const [draft, setDraft] = useState("");
  const [atBottom, setAtBottom] = useState(true);
  const online = useOnline();
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: "/api/kerbie/chat",
        prepareSendMessagesRequest: ({ messages }) => {
          const turnstileToken = token.current;
          // Each token works once; a later 403 asks for a fresh one
          token.current = null;
          sentToken.current = turnstileToken;
          const page = routerRef.current?.state.matches.at(-1)?.routeId;
          return {
            body: {
              messages: messagesToSend(messages, Date.now()),
              ...(turnstileToken ? { turnstileToken } : {}),
              ...(page ? { page } : {}),
            },
          };
        },
      }),
    [],
  );
  // The thread survives a refresh in this tab, for this person only (thread-store.ts)
  // The account, never the first name: two Janes in one tab don't share a thread
  const owner = ownerId;
  const [stored] = useState(() => loadThread(tabStorage(), owner));
  const { messages, setMessages, sendMessage, regenerate, stop, status, error, clearError } =
    useChat({
      transport,
      messages: stored,
    });
  // Saved once a reply has finished or failed, never mid-stream
  useEffect(() => {
    if (status === "ready" || status === "error") saveThread(tabStorage(), owner, messages);
  }, [messages, status, owner]);

  const code = error ? errorCode(error) : null;
  // A refused bot check spent its token: ask the widget for a fresh one
  const [turnstileReset, setTurnstileReset] = useState(0);
  useEffect(() => {
    if (code === "bot_check") {
      sentToken.current = null;
      setTurnstileReset((n) => n + 1);
    } else if (code && sentToken.current) {
      // Refused before the bot check ran (a limit, a bad request, unavailable): the token is unused
      token.current ??= sentToken.current;
      sentToken.current = null;
    }
  }, [code, error]);
  const unavailable = !available || code === "unavailable";
  const busy = status === "submitted" || status === "streaming";
  const composerOff = !online || unavailable || code === "daily_limit";

  // Asked each time the panel opens, so a blip or a switched-off Kerbie doesn't stick
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/kerbie/status")
      .then((response) => response.json() as Promise<{ available?: boolean }>)
      .then((body) => {
        if (cancelled) return;
        const on = body.available !== false;
        setAvailable(on);
        if (on && errorCode(error) === "unavailable") clearError();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Only on opening: the error is read as it stands then
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Focus moves in on open: the composer, or the panel itself when there's none (unavailable)
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) (input.current ?? panel.current)?.focus();
  }, [open]);

  // Escape closes the panel wherever focus is
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (atBottom && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, status, atBottom]);

  if (!open) return null;

  const send = (text: string) => {
    const question = text.trim();
    if (!question || busy || composerOff) return;
    clearError();
    autoRetried.current = false;
    setDraft("");
    setAtBottom(true);
    void sendMessage({ text: question });
  };

  const retry = () => {
    clearError();
    void regenerate();
  };

  const markState: MarkState = calm
    ? "calm"
    : status === "submitted"
      ? "thinking"
      : status === "streaming"
        ? "answering"
        : draft
          ? "listening"
          : "idle";

  return (
    <div
      ref={panel}
      tabIndex={-1}
      className={cx("kerbie-panel", calm && "kerbie-panel--calm", tint && `kerbie-panel--${tint}`)}
      role="dialog"
      aria-label="Kerbie"
    >
      <header className="kerbie-panel__header">
        <Mark state={markState} />
        <h2 className="kerbie-panel__title">Kerbie</h2>
        <span className="kerbie-panel__chip">AI assistant</span>
        <IconButton icon="x" label="Close Kerbie" size="sm" onClick={onClose} />
      </header>

      {unavailable ? (
        <div className="kerbie-panel__unavailable">
          <Mark state="calm" />
          <p className="kerbie-panel__unavailable-title">Kerbie’s not available right now</p>
          <p>
            You can still do everything from your account, or <ContactUs /> and we’ll help.
          </p>
        </div>
      ) : (
        <>
          {!online ? (
            <Alert tone="warning" className="kerbie-panel__alert">
              You’re offline. Kerbie will be back when you reconnect.
            </Alert>
          ) : null}

          <div
            ref={log}
            className="kerbie-panel__log"
            aria-live="polite"
            onScroll={(event) => {
              const el = event.currentTarget;
              setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
            }}
          >
            <p className="kerbie-panel__greeting">
              {signedIn
                ? `Hi ${signedInName}, I’m Kerbie, Kerb’s AI assistant. I can answer questions about your policies, documents and claims, and make some changes for you. I’ll always ask before changing anything.`
                : "Hi, I’m Kerbie, Kerb’s AI assistant. I can answer questions about our cover and how things work. I can’t see any account details unless you sign in."}
            </p>

            {messages.length === 0 ? (
              <div className="kerbie-panel__suggestions">
                {(signedIn ? SIGNED_IN_SUGGESTIONS : GUEST_SUGGESTIONS).map((question) => (
                  <button
                    key={question}
                    type="button"
                    className="kerbie-chip"
                    disabled={composerOff}
                    onClick={() => send(question)}
                  >
                    {question}
                  </button>
                ))}
              </div>
            ) : null}

            {messages.map((message, index) => {
              const last = index === messages.length - 1;
              if (message.role === "user") {
                return (
                  <p key={message.id} className="kerbie-msg kerbie-msg--user">
                    {textOf(message)}
                  </p>
                );
              }
              const cutOff = last && code === "failed";
              const text = textOf(message);
              return (
                <div
                  key={message.id}
                  className={cx("kerbie-msg kerbie-msg--kerbie", cutOff && "kerbie-msg--faded")}
                >
                  <Reply text={text} />
                  <DisplayParts
                    parts={displayOf(message)}
                    replyText={text}
                    done={!(last && busy) && !cutOff}
                    onDecided={(actionId, decided) =>
                      setMessages((all) => withDecided(all, message.id, actionId, decided))
                    }
                  />
                </div>
              );
            })}

            {status === "submitted" ? (
              <div className="kerbie-msg kerbie-msg--kerbie" aria-label="Kerbie is thinking">
                <Mark state="thinking" />
              </div>
            ) : null}

            {!signedIn || code === "bot_check" ? (
              // Rendered from the start for guests and usually invisible (interaction-only), so a
              // first message normally carries a token. The words show only when the route asks:
              // also for a signed-in customer whose session has expired, who is a guest again.
              <div
                className={cx("kerbie-botcheck", code === "bot_check" && "kerbie-botcheck--shown")}
              >
                {code === "bot_check" ? <p>Just checking you’re not a bot</p> : null}
                <Turnstile
                  appearance="interaction-only"
                  resetKey={turnstileReset}
                  onToken={(value) => {
                    token.current = value;
                    if (value && code === "bot_check" && !autoRetried.current) {
                      autoRetried.current = true;
                      retry();
                    }
                  }}
                />
              </div>
            ) : null}

            {code === "failed" || code === "bad_request" ? (
              <p className="kerbie-panel__error" role="alert">
                Something went wrong.{" "}
                <button type="button" className="kerbie-link" onClick={retry}>
                  Retry
                </button>
              </p>
            ) : null}

            {code === "slow_down" ? (
              <p className="kerbie-panel__note" role="status">
                To keep Kerbie safe from bots, there’s a limit of {BURST_MESSAGES} messages every{" "}
                {BURST_MINUTES} minutes. You’ve reached it for now. Try again in a few minutes
                {signedIn ? (
                  <>
                    , or if you’re changing your policy, you can do it yourself on{" "}
                    <a href="/account/policies">your policy page</a>.
                  </>
                ) : (
                  <>
                    , or <ContactUs />.
                  </>
                )}
              </p>
            ) : null}
          </div>

          {!atBottom && messages.length > 0 ? (
            <button
              type="button"
              className="kerbie-jump"
              onClick={() => {
                setAtBottom(true);
                if (log.current) log.current.scrollTop = log.current.scrollHeight;
              }}
            >
              Jump to latest
            </button>
          ) : null}

          {code === "daily_limit" ? (
            <Alert tone="info" className="kerbie-panel__limit">
              {signedIn ? (
                <>
                  You’ve reached today’s limit for Kerbie. It resets at midnight. For anything
                  urgent, <ContactUs />.
                </>
              ) : (
                <>
                  You’ve reached today’s limit for guest questions. Sign in to keep going, or{" "}
                  <ContactUs />.
                  <a
                    className="kb-btn kb-btn--primary kb-btn--sm kerbie-panel__signin"
                    href="/login"
                  >
                    Sign in
                  </a>
                </>
              )}
            </Alert>
          ) : (
            <form
              className="kerbie-composer"
              onSubmit={(event) => {
                event.preventDefault();
                send(draft);
              }}
            >
              <input
                ref={input}
                className="kerbie-composer__input"
                aria-label="Ask a question"
                placeholder={online ? "Ask a question…" : "You’re offline"}
                maxLength={MAX_USER_CHARS}
                value={draft}
                disabled={!online}
                onChange={(event) => setDraft(event.target.value)}
              />
              {busy ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => void stop()}>
                  <span className="kerbie-stop" aria-hidden="true" />
                  Stop
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!draft.trim() || !online}
                >
                  Send
                </Button>
              )}
            </form>
          )}
        </>
      )}

      <p className="kerbie-panel__footer">
        Kerbie is an AI and can make mistakes. For anything else, <ContactUs />.
      </p>
    </div>
  );
}
