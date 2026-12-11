import { useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Tag } from "#/components/display/Tag";
import { Input } from "#/components/forms/Input";
import { Select } from "#/components/forms/Select";
import { Switch } from "#/components/forms/Switch";
import { Textarea } from "#/components/forms/Textarea";
import { fieldErrors, focusFirstError, type FieldErrors } from "#/lib/validation";
import type { DraftView } from "#/server/data/claims";

import { ClaimStepper } from "./ClaimStepper";
import {
  chipLabel,
  chipsFor,
  incidentDayBounds,
  incidentLabel,
  policeLabel,
  thirdPartyChip,
  type ChipKey,
} from "./incident";
import { policyLine, type StepNext } from "./IncidentStep";
import { detailsDraftSchema, detailsSubmitSchema } from "./schema";
import { saveMyClaimDetailsFn } from "./server";
import { blankPerson, peopleToSend, ThirdParties, type PersonDraft } from "./ThirdParties";

// Step 2, "Tell us what happened" (6.4, decision 7; Figma 157:13383). Continue needs the date,
// where and what happened; Save and exit saves whatever is there, as long as each field is well
// formed. Where to go next is the route's: `onDone`.

const SOMETHING_WRONG = "Something went wrong. Please try again.";
const MAX_DESCRIPTION = 2000;

const pad = (n: number) => String(n).padStart(2, "0");
const TIMES = Array.from(
  { length: 96 },
  (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`,
);
const TIME_OPTIONS = [
  { value: "", label: "Not sure" },
  ...TIMES.map((t) => ({ value: t, label: t })),
];

const thousands = (n: number) => n.toLocaleString("en-GB");

export function WhatHappenedStep({
  draft,
  today,
  onDone,
}: {
  draft: DraftView;
  today: string;
  onDone: (next: StepNext, reference: string) => void;
}) {
  const { policy } = draft;
  const product = policy.product;
  const bounds = incidentDayBounds({ ...policy, today });
  const own = chipsFor(product);
  const partyChip = thirdPartyChip(product);

  const [day, setDay] = useState(draft.day ?? "");
  const [time, setTime] = useState(draft.time ?? "");
  const [location, setLocation] = useState(draft.location ?? policy.homeAddress ?? "");
  const [description, setDescription] = useState(draft.description ?? "");
  const [chips, setChips] = useState<Partial<Record<ChipKey, boolean>>>(
    Object.fromEntries(own.map((c) => [c, draft.chips[c]])),
  );
  const [police, setPolice] = useState(draft.policeAttended);
  const [policeReference, setPoliceReference] = useState(draft.policeReference ?? "");
  const [people, setPeople] = useState<PersonDraft[]>(
    draft.thirdParties.map((p) => ({
      name: p.name ?? "",
      registration: p.registration ?? "",
      insurerName: p.insurerName ?? "",
      policyNumber: p.policyNumber ?? "",
      phone: p.phone ?? "",
    })),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<StepNext | null>(null);
  const form = useRef<HTMLFormElement>(null);

  function toggle(chip: ChipKey) {
    const on = !chips[chip];
    setChips((all) => ({ ...all, [chip]: on }));
    if (chip === partyChip && on && people.length === 0) setPeople([blankPerson()]);
  }

  async function submit(next: StepNext) {
    const mode = next === "details" ? "submit" : "draft";
    const withPeople = Boolean(chips[partyChip]);
    const details = {
      day: day || undefined,
      time: time || null,
      location: location.trim() || undefined,
      description: description.trim() || undefined,
      chips: Object.fromEntries(own.map((c) => [c, Boolean(chips[c])])),
      policeAttended: police,
      policeReference: police ? policeReference.trim() || null : null,
      thirdParties: withPeople ? peopleToSend(people, product) : [],
    };
    const checked = fieldErrors(
      mode === "submit" ? detailsSubmitSchema : detailsDraftSchema,
      details,
    );
    if (checked.errors) {
      setErrors(checked.errors);
      setMessage(null);
      focusFirstError(form.current);
      return;
    }
    setErrors({});
    setMessage(null);
    setBusy(next);
    const result = await saveMyClaimDetailsFn({
      data: {
        input: { reference: draft.reference, version: draft.version, mode, ...details },
        idempotencyKey: crypto.randomUUID(),
      },
    }).catch(() => null);
    setBusy(null);
    if (!result?.ok) {
      const fields = result?.error.fields ?? {};
      setErrors(fields);
      setMessage(Object.keys(fields).length ? null : (result?.error.message ?? SOMETHING_WRONG));
      focusFirstError(form.current);
      return;
    }
    onDone(next, draft.reference);
  }

  return (
    <form
      ref={form}
      noValidate
      className="claims claims__step"
      onSubmit={(e) => {
        e.preventDefault();
        void submit("details");
      }}
    >
      <ClaimStepper current={2} />
      <header className="claims__head">
        <h1 className="account__title">Tell us what happened</h1>
        <p className="claims__lede">
          Give us the facts as clearly as you can. You can review everything before you send it.
        </p>
        <p className="claims__muted">
          {incidentLabel(product, draft.incidentType)} · {policyLine(policy)}
        </p>
      </header>

      <div className="claims__when">
        <Input
          type="date"
          label="Date of incident"
          value={day}
          min={bounds.min}
          max={bounds.max}
          error={errors.day}
          onChange={(e) => setDay(e.target.value)}
        />
        <Select
          label="Time"
          optional
          options={TIME_OPTIONS}
          value={time}
          error={errors.time}
          onChange={(e) => setTime(e.target.value)}
        />
      </div>
      <Input
        label="Where did it happen?"
        iconLeft="map-pin"
        value={location}
        maxLength={200}
        error={errors.location}
        onChange={(e) => setLocation(e.target.value)}
      />
      <Textarea
        label="Describe what happened"
        value={description}
        maxLength={MAX_DESCRIPTION}
        rows={5}
        error={errors.description}
        hint={`${thousands(description.length)} / ${thousands(MAX_DESCRIPTION)} characters`}
        onChange={(e) => setDescription(e.target.value)}
      />

      <div className="claims__pill-row" role="group" aria-label="What else applies">
        {own.map((chip) => (
          <Tag key={chip} selected={Boolean(chips[chip])} onClick={() => toggle(chip)}>
            {chipLabel(product, chip)}
          </Tag>
        ))}
      </div>

      {chips[partyChip] ? (
        <ThirdParties product={product} people={people} onChange={setPeople} />
      ) : null}

      <div className="claims__police">
        <Switch
          label={policeLabel(product)}
          labelPosition="end"
          checked={police}
          onChange={(e) => setPolice(e.target.checked)}
        />
        {police ? (
          <Input
            label="Police reference"
            optional
            value={policeReference}
            maxLength={40}
            error={errors.policeReference}
            onChange={(e) => setPoliceReference(e.target.value)}
          />
        ) : null}
      </div>

      {message ? (
        <p role="alert" className="claims__error">
          {message}
        </p>
      ) : null}

      <div className="claims__form-actions">
        <div className="claims__actions">
          <a
            href={`/account/claims/${draft.reference}/incident`}
            className="kb-btn kb-btn--ghost kb-btn--md"
          >
            <span>Back</span>
          </a>
          <Button
            type="button"
            variant="ghost"
            disabled={busy !== null}
            loading={busy === "exit"}
            onClick={() => void submit("exit")}
          >
            Save and exit
          </Button>
        </div>
        <Button
          type="submit"
          variant="accent"
          size="lg"
          iconRight="arrow-right"
          disabled={busy !== null}
          loading={busy === "details"}
        >
          Continue to documents
        </Button>
      </div>
    </form>
  );
}
