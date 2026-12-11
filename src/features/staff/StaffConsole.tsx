import { useEffect, useRef, useState, type ReactNode } from "react";

import { useToast } from "#/components/feedback/Toaster";
import { Icon } from "#/components/display/Icon";
import { Wordmark } from "#/components/display/Wordmark";

import type { StaffConsoleData } from "./types";
import "./staff-console.css";

// The staff console (6.8, decision 2; Figma "Ops · Admin" 184:3886, 338:11040, 338:14345). Shared
// by every staff page from 6.8 on, so it imports no server functions: the /admin route's loader
// passes the person and the counts in, and the route passes the log-out action.

export type StaffTool = "claims" | "referrals" | "imports" | "reviews" | "staff" | "audit";

export interface StaffConsoleProps {
  data: StaffConsoleData;
  /** The tool to mark as the current page */
  current: StaffTool | null;
  /** The loader's instant, so the server render and hydration show the same date */
  now: number;
  /** Ends the session; the failure sentence when it doesn't */
  onLogOut: () => Promise<string | null>;
  children: ReactNode;
}

const londonDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function StaffConsole({ data, current, now, onLogOut, children }: StaffConsoleProps) {
  const toast = useToast();
  const [menuOpen, setMenuOpen] = useState(false);

  async function logOut() {
    const failed = await onLogOut();
    if (failed) toast({ tone: "danger", title: "Still signed in", message: failed });
  }

  const nav = <StaffNav data={data} current={current} />;
  const person = <Person data={data} onLogOut={logOut} />;

  return (
    <div className="staff">
      <a href="#main" className="site-skip">
        Skip to content
      </a>
      <aside className="staff-side">
        <Brand />
        {nav}
        {person}
      </aside>
      <header className="staff-top">
        <Brand />
        <button
          type="button"
          className="staff-top__menu"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          Menu
        </button>
      </header>
      {menuOpen && (
        <MenuSheet onClosed={() => setMenuOpen(false)}>
          {nav}
          {person}
        </MenuSheet>
      )}
      <main id="main" className="staff-main" tabIndex={-1}>
        <p className="staff-main__date">{londonDay.format(new Date(now)).replace(",", "")}</p>
        {children}
      </main>
    </div>
  );
}

function Brand() {
  return (
    <a href="/staff" className="staff-brand">
      <Wordmark tone="inverse" size={22} descriptor="ops" />
    </a>
  );
}

function StaffNav({ data, current }: { data: StaffConsoleData; current: StaffTool | null }) {
  const { claims, referrals, imports, reviews, staff, audit } = data.nav;
  return (
    <nav className="staff-nav" aria-label="Staff tools">
      <ul>
        {claims && (
          <li>
            <a
              href="/staff/claims"
              className="staff-nav__link"
              aria-current={current === "claims" ? "page" : undefined}
            >
              <Icon name="file-text" size={18} />
              <span className="staff-nav__label">Claims</span>{" "}
              {claims.unassigned > 0 && (
                <span className="staff-nav__count">
                  {claims.unassigned}
                  <span className="kb-sr-only"> unassigned</span>
                </span>
              )}
            </a>
          </li>
        )}
        {referrals && (
          <li>
            <a
              href="/staff/referrals"
              className="staff-nav__link"
              aria-current={current === "referrals" ? "page" : undefined}
            >
              <Icon name="shield-check" size={18} />
              <span className="staff-nav__label">Referrals</span>{" "}
              {referrals.waiting > 0 && (
                <span className="staff-nav__count">
                  {referrals.waiting}
                  <span className="kb-sr-only"> waiting</span>
                </span>
              )}
            </a>
          </li>
        )}
        {imports && (
          <li>
            <a
              href="/staff/imports"
              className="staff-nav__link"
              aria-current={current === "imports" ? "page" : undefined}
            >
              <Icon name="file-spreadsheet" size={18} />
              <span className="staff-nav__label">Imports</span>
            </a>
          </li>
        )}
        {reviews && (
          <li>
            <a
              href="/admin/reviews"
              className="staff-nav__link"
              aria-current={current === "reviews" ? "page" : undefined}
            >
              <Icon name="message-circle" size={18} />
              <span className="staff-nav__label">Reviews</span>{" "}
              {reviews.pending > 0 && (
                <span className="staff-nav__count">
                  {reviews.pending}
                  <span className="kb-sr-only"> waiting</span>
                </span>
              )}
            </a>
          </li>
        )}
        {staff && (
          <li>
            <a
              href="/admin/users"
              className="staff-nav__link"
              aria-current={current === "staff" ? "page" : undefined}
            >
              <Icon name="users" size={18} />
              <span className="staff-nav__label">Staff</span>
            </a>
          </li>
        )}
        {audit && (
          <li>
            <a
              href="/admin/audit"
              className="staff-nav__link"
              aria-current={current === "audit" ? "page" : undefined}
            >
              <Icon name="clock" size={18} />
              <span className="staff-nav__label">Audit log</span>
            </a>
          </li>
        )}
      </ul>
    </nav>
  );
}

function Person({ data, onLogOut }: { data: StaffConsoleData; onLogOut: () => void }) {
  return (
    <div className="staff-person">
      <div className="staff-person__who">
        <span className="staff-person__initials" aria-hidden="true">
          {data.initials}
        </span>
        <span className="staff-person__text">
          <span className="staff-person__name">{data.displayName}</span>
          <span className="staff-person__role">{data.roleLabel}</span>
        </span>
      </div>
      <button type="button" className="staff-person__logout" onClick={onLogOut}>
        Log out
      </button>
    </div>
  );
}

/**
 * The phone menu (frame 338:14345): a native modal dialog, so the browser traps focus, handles
 * Escape and puts focus back on Menu when it closes. It unmounts once closed.
 */
function MenuSheet({ onClosed, children }: { onClosed: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    closeRef.current?.focus();
  }, []);

  return (
    <dialog ref={ref} className="staff-sheet" aria-label="Menu" onClose={onClosed}>
      <div className="staff-sheet__bar">
        <Brand />
        <button
          ref={closeRef}
          type="button"
          className="staff-top__menu"
          onClick={() => ref.current?.close()}
        >
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}
