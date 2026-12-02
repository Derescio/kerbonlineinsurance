import { useEffect, useId, useRef, useState } from "react";

import { Icon } from "#/components/display/Icon";
import { ageLabel, notificationIcon } from "#/features/claims/claim-page-model";
import { leaveTo } from "#/lib/leave";
import { cx } from "#/lib/cx";
import type { NotificationView } from "#/server/data/notifications";

import { NOTIFICATIONS_CHANGED } from "./notification-events";

// The bell (6.6, decision 14; Figma 304:5039–304:5530), in the account header and in the public
// header when signed in. The count is asked for after the page loads, again when the tab comes
// back, and every 30 seconds while it's visible. Opening it lists the newest ten: a panel under the
// bell on a laptop, a full-width sheet on a phone (the CSS decides).

const REFRESH_MS = 30_000;

// The server functions load when the bell is used, not with the header: every public page renders
// the header, and a static import pulled the server modules into pages (and tests) that never
// open the bell (CI, 2 Dec 2026)
const server = () => import("#/features/notifications/server");
const ICONS = { message: "message-circle", card: "credit-card", document: "file-text" } as const;

export function NotificationBell({
  initialUnread,
  loadUnread,
}: {
  /** The count already known, e.g. from the session hint; asked for when missing */
  initialUnread?: number;
  loadUnread: () => Promise<number>;
}) {
  const [unread, setUnread] = useState(initialUnread ?? 0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationView[] | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const load = useRef(loadUnread);
  load.current = loadUnread;

  useEffect(() => {
    if (initialUnread !== undefined) setUnread(initialUnread);
  }, [initialUnread]);

  useEffect(() => {
    let live = true;
    const ask = (event?: Event) => {
      if (event?.type !== NOTIFICATIONS_CHANGED && document.visibilityState !== "visible") return;
      void load
        .current()
        .then((n) => live && setUnread(n))
        .catch(() => undefined);
    };
    if (initialUnread === undefined) ask();
    const timer = window.setInterval(ask, REFRESH_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    window.addEventListener(NOTIFICATIONS_CHANGED, ask);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("focus", ask);
      window.removeEventListener(NOTIFICATIONS_CHANGED, ask);
    };
    // The given count is followed by the effect above; this one only sets up the refresh
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  async function toggle() {
    if (open) return close();
    setOpen(true);
    const list = await server()
      .then((s) => s.listMyNotificationsFn())
      .catch(() => null);
    setItems(list ?? []);
  }

  async function markAll() {
    setItems((list) => list?.map((n) => ({ ...n, unread: false })) ?? null);
    setUnread(0);
    await server()
      .then((s) => s.markMyNotificationsReadFn({ data: { input: {} } }))
      .catch(() => undefined);
  }

  async function follow(item: NotificationView) {
    if (item.unread) {
      setUnread((n) => Math.max(0, n - 1));
      await server()
        .then((s) => s.markMyNotificationsReadFn({ data: { input: { ids: [item.id] } } }))
        .catch(() => undefined);
    }
    if (item.linkPath) leaveTo(item.linkPath);
  }

  const now = new Date();
  return (
    <div className="bell">
      <button
        ref={button}
        type="button"
        className="kb-iconbtn kb-iconbtn--inverse kb-iconbtn--sm bell__button"
        aria-label={unread > 0 ? `Updates, ${unread} unread` : "Updates"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => void toggle()}
      >
        <Icon name="bell" size={18} />
        {unread > 0 ? (
          <span className="bell__badge" aria-hidden="true">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={panel}
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="bell__panel"
        >
          <div className="bell__head">
            <h2 id={titleId} className="bell__title">
              Updates
            </h2>
            <button
              type="button"
              className="kb-iconbtn kb-iconbtn--sm bell__close"
              aria-label="Close updates"
              onClick={close}
            >
              <Icon name="x" size={18} />
            </button>
          </div>
          {items && items.some((n) => n.unread) ? (
            <button type="button" className="bell__mark" onClick={() => void markAll()}>
              Mark all as read
            </button>
          ) : null}
          {items === null ? (
            <p className="bell__empty">Loading…</p>
          ) : items.length === 0 ? (
            <p className="bell__empty">
              No updates yet. We’ll let you know here when something changes.
            </p>
          ) : (
            <ul className="bell__list">
              {items.map((item) => (
                <li key={item.id} className={cx("bell__item", item.unread && "bell__item--unread")}>
                  <a
                    href={item.linkPath ?? "#"}
                    className="bell__link"
                    onClick={(e) => {
                      e.preventDefault();
                      void follow(item);
                    }}
                  >
                    <span className="bell__icon" aria-hidden="true">
                      <Icon name={ICONS[notificationIcon(item.type)]} size={20} />
                    </span>
                    <span className="bell__text">
                      <strong>{item.title}</strong>
                      <span>{item.body}</span>
                      <span className="bell__age">{ageLabel(new Date(item.createdAt), now)}</span>
                    </span>
                    {item.unread ? (
                      <span className="bell__dot">
                        <span className="kb-sr-only">Unread</span>
                      </span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
