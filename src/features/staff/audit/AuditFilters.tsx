import { useEffect, useId, useState, type KeyboardEvent } from "react";

import { Icon } from "#/components/display/Icon";
import { Tag } from "#/components/display/Tag";
import { Field } from "#/components/forms/Field";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";

import type { AuditActions, AuditFilters as Filters, AuditPerson, AuditSearch } from "../types";
import { AUDIT_ACTION_NAMES, AUDIT_AREAS, AUDIT_ENTITY_TYPES, areaOf, isDay } from "./catalog";
import { recordTypeLabel } from "./format";
import { PersonPicker } from "./PersonPicker";
import { chipsOf, filtersOf, personText, withFilters } from "./search";

// The filter panel and its chips (6.8c, decisions 2, 3 and 7; frames 349:12471, 349:13132,
// 349:14601 and, on a phone, 349:13882). Selects apply at once; the text fields on Enter or when
// they lose focus.

export function AuditFilters({
  search,
  people,
  personLabel,
  findPerson,
  open,
  onNavigate,
}: {
  search: AuditSearch;
  people: AuditPerson[];
  personLabel: AuditPerson | null;
  findPerson: AuditActions["findPerson"];
  /** On a phone the panel folds behind "Filters (n)" */
  open: boolean;
  onNavigate: (search: AuditSearch) => void;
}) {
  const f = filtersOf(search);
  const apply = (patch: Partial<Filters>) => onNavigate(withFilters(search, patch));
  const chips = chipsOf(search, personLabel);

  return (
    <section className="audit-filters" data-open={open} aria-label="Filters">
      <div className="audit-filters__grid">
        <PersonPicker
          current={f.person}
          currentText={f.person ? personText(personLabel, f.person) : "Anyone"}
          people={people}
          findPerson={findPerson}
          onPick={(person) => apply({ person })}
        />
        <ActionSelect value={f.action ?? ""} onChange={(action) => apply({ action })} />
        <Select
          label="Record"
          value={f.type ?? ""}
          options={[
            { value: "", label: "Any type" },
            ...AUDIT_ENTITY_TYPES.map((t) => ({ value: t, label: recordTypeLabel(t) })),
          ]}
          onChange={(e) => apply({ type: e.target.value || undefined })}
        />
        <CommitInput
          label="Record id"
          placeholder="Record id"
          value={f.id ?? ""}
          onCommit={(id) => apply({ id: id || undefined })}
        />
        <CommitInput
          label="From"
          placeholder="yyyy-mm-dd"
          value={f.from ?? ""}
          onCommit={(from) => apply({ from: isDay(from) ? from : undefined })}
        />
        <CommitInput
          label="To"
          placeholder="yyyy-mm-dd"
          value={f.to ?? ""}
          onCommit={(to) => apply({ to: isDay(to) ? to : undefined })}
        />
        <p className="audit-filters__zone">Europe/London</p>
      </div>
      {chips.length > 0 && (
        <ul className="audit-filters__chips" aria-label="Filters set">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Tag selected onRemove={() => apply(chip.clear)}>
                {chip.label}
              </Tag>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A native select grouped by area, each group led by "All {area} actions" (decision 7) */
function ActionSelect({ value, onChange }: { value: string; onChange: (v?: string) => void }) {
  const id = useId();
  return (
    <Field id={id} label="Action">
      <div className="kb-control">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">All actions</option>
          {AUDIT_AREAS.map((area) => (
            <optgroup key={area} label={area}>
              <option value={area}>{`All ${area} actions`}</option>
              {AUDIT_ACTION_NAMES.filter((a) => areaOf(a) === area).map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Icon name="chevron-down" size={18} className="kb-control__chev" />
      </div>
    </Field>
  );
}

/** A text field that applies its value on Enter or blur, only when it changed */
function CommitInput({
  label,
  placeholder,
  value,
  onCommit,
}: {
  label: string;
  placeholder: string;
  value: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      label={label}
      placeholder={placeholder}
      value={draft}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}
