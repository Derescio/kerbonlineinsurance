import { Button } from "#/components/actions/Button";
import { Input } from "#/components/forms/Input";

import type { ClaimProduct } from "./incident";

// "Other people involved" on step 2 (6.4, decision 7): up to three, each with at least one detail
// when saved (blank people are dropped before sending). Home's other people have no registration.

export interface PersonDraft {
  name: string;
  registration: string;
  insurerName: string;
  policyNumber: string;
  phone: string;
}

export const MAX_PEOPLE = 3;

export const blankPerson = (): PersonDraft => ({
  name: "",
  registration: "",
  insurerName: "",
  policyNumber: "",
  phone: "",
});

/** What's sent: blank people dropped, each person's blank fields left out */
export function peopleToSend(people: PersonDraft[], product: ClaimProduct) {
  return people
    .map((p) =>
      Object.fromEntries(
        Object.entries(p)
          .filter(([key]) => product === "car" || key !== "registration")
          .map(([key, value]) => [key, value.trim()])
          .filter(([, value]) => value),
      ),
    )
    .filter((p) => Object.keys(p).length > 0);
}

const FIELDS: {
  key: keyof PersonDraft;
  label: string;
  autoComplete?: string;
  carOnly?: boolean;
}[] = [
  { key: "name", label: "Name" },
  { key: "registration", label: "Registration", carOnly: true },
  { key: "insurerName", label: "Their insurer" },
  { key: "policyNumber", label: "Their policy number" },
  { key: "phone", label: "Phone", autoComplete: "off" },
];

export function ThirdParties({
  product,
  people,
  onChange,
}: {
  product: ClaimProduct;
  people: PersonDraft[];
  onChange: (people: PersonDraft[]) => void;
}) {
  const set = (i: number, key: keyof PersonDraft, value: string) =>
    onChange(people.map((p, j) => (j === i ? { ...p, [key]: value } : p)));

  return (
    <section aria-labelledby="claims-people" className="claims__people">
      <h2 id="claims-people" className="claims__h3">
        Other people involved
      </h2>
      <p className="claims__muted">Add what you know. One detail for each person is enough.</p>
      {people.map((person, i) => (
        <fieldset key={i} className="claims__person" aria-label={`Person ${i + 1}`}>
          <div className="claims__person-head">
            <legend className="kb-field__label">Person {i + 1}</legend>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(people.filter((_, j) => j !== i))}
              aria-label={`Remove person ${i + 1}`}
            >
              Remove
            </Button>
          </div>
          <div className="claims__person-fields">
            {FIELDS.filter((f) => product === "car" || !f.carOnly).map((f) => (
              <Input
                key={f.key}
                label={f.label}
                value={person[f.key]}
                maxLength={100}
                autoComplete={f.autoComplete ?? "off"}
                onChange={(e) => set(i, f.key, e.target.value)}
              />
            ))}
          </div>
        </fieldset>
      ))}
      {people.length < MAX_PEOPLE ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onChange([...people, blankPerson()])}
        >
          + Add another person
        </Button>
      ) : null}
    </section>
  );
}
