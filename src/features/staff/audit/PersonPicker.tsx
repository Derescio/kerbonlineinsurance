import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Icon } from "#/components/display/Icon";
import { Input } from "#/components/forms/Input";

import type { AuditActions, AuditPerson } from "../types";

// The Person filter (6.8c, decision 3; frames 349:13624, 349:14055 and 349:14262): staff from a
// list, or a customer by their exact email. The email goes to the server only; what comes back,
// and what the URL gets, is the id.

const ERRORS = {
  not_found: "No account uses that email.",
  rate_limited: "Too many lookups. Try again later.",
} as const;

export function PersonPicker({
  current,
  currentText,
  people,
  findPerson,
  onPick,
}: {
  /** The filtered user id, or undefined for anyone */
  current: string | undefined;
  /** What the trigger shows: "Anyone", "Priya Shah (H-002)", "Customer account 51b8a9c0…" */
  currentText: string;
  people: AuditPerson[];
  findPerson: AuditActions["findPerson"];
  onPick: (userId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [finding, setFinding] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const valueId = useId();
  const panelId = useId();

  const close = (focus: boolean) => {
    setOpen(false);
    setError(undefined);
    if (focus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (userId: string | undefined) => {
    close(true);
    onPick(userId);
  };

  const find = async (e: FormEvent) => {
    e.preventDefault();
    setFinding(true);
    setError(undefined);
    try {
      const found = await findPerson(email);
      if ("userId" in found) {
        setEmail("");
        pick(found.userId);
      } else {
        setError(ERRORS[found.error]);
      }
    } catch {
      setError("We couldn’t look that up. Try again.");
    } finally {
      setFinding(false);
    }
  };

  return (
    <div
      className="audit-person"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <span id={labelId} className="kb-field__label">
        Person
      </span>
      <button
        ref={trigger}
        type="button"
        className="kb-control audit-person__trigger"
        aria-labelledby={`${labelId} ${valueId}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <span id={valueId} className="audit-person__value">
          {currentText}
        </span>
        <Icon name="chevron-down" size={18} className="kb-control__chev" />
      </button>
      {open && (
        <div id={panelId} className="audit-person__panel" role="group" aria-labelledby={labelId}>
          <ul className="audit-person__list">
            <li>
              <button
                type="button"
                className="audit-person__option"
                aria-pressed={current === undefined}
                onClick={() => pick(undefined)}
              >
                Anyone
              </button>
            </li>
            {people.map((p) => (
              <li key={p.userId}>
                <button
                  type="button"
                  className="audit-person__option"
                  aria-pressed={current === p.userId}
                  onClick={() => pick(p.userId)}
                >
                  <span>{p.label}</span>
                  {p.deactivated && <span className="audit-person__muted">Deactivated</span>}
                </button>
              </li>
            ))}
          </ul>
          <form className="audit-person__email" onSubmit={find} noValidate>
            <Input
              label="Customer by email"
              type="email"
              autoComplete="off"
              placeholder="name@example.com"
              hint="Exact email address"
              error={error}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <div>
              <Button type="submit" variant="secondary" size="sm" loading={finding}>
                Find
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
