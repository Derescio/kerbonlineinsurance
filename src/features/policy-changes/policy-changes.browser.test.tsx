import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  changesFixture,
  homeDetail,
  policyDetail,
} from "#/features/account/policy-detail.fixtures";
import { PolicyDetailPage } from "#/features/account/PolicyDetailPage";
import type { PolicyDetail } from "#/server/data/policies";
import { renderWithRouter } from "#/test/router";

// "Make a change" on the policy page (6.3b; Figma 183:3502 and dialogs 183:3955, 183:4072,
// 183:4168), against mocked server functions. Stripe's form is a stand-in.

const fns = vi.hoisted(() => ({
  priceMyPolicyChangeFn: vi.fn(),
  confirmMyPolicyChangeFn: vi.fn(),
  abandonMyPolicyChangeFn: vi.fn(),
  checkMyTopUpFn: vi.fn(),
  keepMyPolicyFn: vi.fn(),
  sendMyChangeForReviewFn: vi.fn(),
  priceMyApprovedChangeFn: vi.fn(),
  withdrawMyChangeFn: vi.fn(),
}));
vi.mock("./server", () => fns);

const quote = vi.hoisted(() => ({ findAddresses: vi.fn() }));
vi.mock("#/features/quote/server", () => quote);

vi.mock("#/features/quote/StripeCheckout", () => ({
  StripeCheckout: ({ clientSecret }: { clientSecret: string }) => (
    <p>Stripe form for {clientSecret}</p>
  ),
}));

const today = "2026-11-20";
const changeable = (over: Partial<PolicyDetail> = {}) =>
  policyDetail({ changes: changesFixture({ eligible: true }), ...over });

const priced = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    status: "priced",
    changeId: "c1",
    priceLine: "Your price goes up by £4.60 a month",
    settlement: "instalments",
    amountPence: 460,
    homeWarning: null,
    levels: [],
    addons: [],
    ...over,
  },
});

/** The catalogue the picker reads (GET /api/catalogue): the Golf insured, a demo plate's Tesla */
const GOLF_ID = "0190f3a2-6c1e-7b1a-9d2e-4f5a6b7c8d9e";
const TESLA_ID = "0190f3a2-6c1e-7b1a-9d2e-4f5a6b7c8d00";
const CARS = [
  {
    id: GOLF_ID,
    make: "Volkswagen",
    model: "Golf",
    year: 2021,
    variant: "1.5 TSI Life",
    fuelType: "petrol",
    doors: 5,
    transmission: "manual",
  },
  {
    id: TESLA_ID,
    make: "Tesla",
    model: "Model 3",
    year: 2024,
    variant: "RWD",
    fuelType: "electric",
    doors: 4,
    transmission: "automatic",
  },
];

async function show(detail: PolicyDetail = changeable(), { catalogue = true } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (catalogue) client.setQueryData(["catalogue"], { cars: CARS });
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <PolicyDetailPage policy={detail} today={today} />
    </QueryClientProvider>,
    "/account/policies/KRB-818784",
  );
}

const dialog = () => page.getByRole("dialog");
const confirmButton = () => dialog().getByRole("button", { name: "Confirm change" });

async function fillDate(legend: string, day: string, month: string, year: string) {
  const group = dialog().getByRole("group", { name: legend, exact: true });
  await userEvent.fill(group.getByRole("textbox", { name: "Day" }), day);
  await userEvent.fill(group.getByRole("textbox", { name: "Month" }), month);
  await userEvent.fill(group.getByRole("textbox", { name: "Year" }), year);
}

async function fillDriver() {
  await userEvent.click(page.getByRole("button", { name: /Add a driver/ }));
  await userEvent.fill(dialog().getByRole("textbox", { name: "First name" }), "Arjun");
  await userEvent.fill(dialog().getByRole("textbox", { name: "Last name" }), "Patel");
  await fillDate("Date of birth", "2", "11", "1989");
  await userEvent.selectOptions(
    dialog().getByRole("combobox", { name: "Relationship to you" }),
    "partner",
  );
  await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Licence" }), "full_uk");
  await fillDate("Full licence since", "1", "6", "2015");
  await userEvent.selectOptions(
    dialog().getByRole("combobox", { name: "Employment status" }),
    "retired",
  );
}

beforeEach(() => {
  for (const fn of Object.values(fns)) fn.mockReset();
  quote.findAddresses.mockReset();
  fns.priceMyPolicyChangeFn.mockResolvedValue(priced());
});

describe("Make a change", () => {
  it("shows three changes on a car policy that can change, and none on a home or a lapsed one", async () => {
    await show();
    const section = page.getByRole("region", { name: "Make a change" });
    for (const name of [/Add a driver/, /Change address/, /Change cover/]) {
      await expect.element(section.getByRole("button", { name })).toBeVisible();
    }
    await expect.element(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  });

  it("isn't there when the policy can't be changed online", async () => {
    await show(homeDetail());
    await expect.element(page.getByText("Make a change")).not.toBeInTheDocument();
    await show(policyDetail({ status: "lapsed" }));
    await expect
      .element(page.getByRole("button", { name: "Add", exact: true }))
      .not.toBeInTheDocument();
  });
});

describe("Add a driver", () => {
  it("prices the driver once the form is whole, and confirms", async () => {
    fns.confirmMyPolicyChangeFn.mockResolvedValue({ ok: true, data: { status: "applied" } });
    await show();
    await fillDriver();
    await expect.element(dialog().getByText("Your price goes up by £4.60 a month")).toBeVisible();
    await expect
      .element(dialog().getByText("The change applies from today. There's no admin fee."))
      .toBeVisible();
    expect(fns.priceMyPolicyChangeFn).toHaveBeenLastCalledWith({
      data: {
        input: {
          reference: "KRB-818784",
          change: {
            kind: "driver_added",
            driver: expect.objectContaining({
              firstName: "Arjun",
              dateOfBirth: "1989-11-02",
              licenceDate: "2015-06-01",
              noClaimsConfirmed: true,
            }),
          },
        },
      },
    });
    await userEvent.click(confirmButton());
    await expect.element(page.getByText("Your policy's been updated")).toBeVisible();
    expect(fns.confirmMyPolicyChangeFn.mock.calls[0]![0].data.input).toEqual({ changeId: "c1" });
  });

  it("says a driver with claims or convictions isn't added online, with no Confirm", async () => {
    await show();
    await fillDriver();
    // The box is styled over a hidden input, so click its label as a person would
    await userEvent.click(
      dialog().getByText("They've had no claims or convictions in the last 5 years"),
    );
    await expect
      .element(
        dialog().getByText("We can't add a driver with recent claims or convictions online."),
      )
      .toBeVisible();
    await expect.element(confirmButton()).toBeDisabled();
  });
});

describe("Remove a driver", () => {
  it("offers Remove on a named driver only, and names them in the dialog", async () => {
    await show();
    await expect
      .element(page.getByRole("button", { name: "Remove Maya Patel" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Remove Dev Patel" }));
    await expect
      .element(dialog().getByRole("heading", { name: "Remove Dev Patel from your policy?" }))
      .toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "Remove driver" })).toBeEnabled();
    expect(fns.priceMyPolicyChangeFn.mock.calls.at(-1)![0].data.input.change).toEqual({
      kind: "driver_removed",
      driverId: "d-dev",
    });
  });
});

describe("Change cover", () => {
  it("shows every level with its price line, the current one chosen, and a referred one not online", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue(
      priced({
        priceLine: "Your price stays the same",
        levels: [
          {
            coverLevel: "essential",
            available: true,
            priceLine: "Your price goes down by £3.10 a month",
          },
          { coverLevel: "comprehensive", available: true, priceLine: "Your price stays the same" },
          { coverLevel: "plus", available: false, priceLine: null },
        ],
        addons: [{ addon: "breakdown_uk", annualPricePence: 4_500 }],
      }),
    );
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change cover/ }));
    const group = dialog().getByRole("radiogroup", { name: "Choose your cover" });
    await expect.element(group.getByRole("radio", { name: /Comprehensive/ })).toBeChecked();
    await expect.element(group.getByText("Your price goes down by £3.10 a month")).toBeVisible();
    await expect.element(group.getByText("Not available online")).toBeVisible();
    await expect
      .element(dialog().getByRole("combobox", { name: "Voluntary excess" }))
      .toBeVisible();
  });
});

describe("Change cover, while it re-prices", () => {
  const options = {
    levels: [
      {
        coverLevel: "essential",
        available: true,
        priceLine: "Your price goes down by £3.10 a month",
      },
      { coverLevel: "comprehensive", available: true, priceLine: "Your price stays the same" },
      { coverLevel: "plus", available: true, priceLine: "Your price goes up by £6.00 a month" },
    ],
    addons: [
      { addon: "breakdown_uk", annualPricePence: 4_500 },
      { addon: "motor_legal", annualPricePence: 2_500 },
    ],
  };

  it("has no Confirm while nothing has changed", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: { status: "unchanged", ...options },
    });
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change cover/ }));
    await expect.element(dialog().getByText("Your price goes up by £6.00 a month")).toBeVisible();
    await expect.element(confirmButton()).toBeDisabled();
  });

  it("keeps every add-on on screen while the next price is worked out", async () => {
    fns.priceMyPolicyChangeFn
      .mockResolvedValueOnce({ ok: true, data: { status: "unchanged", ...options } })
      .mockReturnValue(new Promise(() => undefined));
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change cover/ }));
    const legal = dialog().getByRole("checkbox", { name: /Legal/i });
    await expect.element(legal).toBeVisible();
    await userEvent.click(dialog().getByText(/Legal/i).first());
    const working = dialog().getByRole("status").filter({ hasText: "Working out your price…" });
    await expect.element(working).toBeVisible();
    expect(working.element().querySelector(".kb-spinner")).not.toBeNull();
    await expect.element(legal).toBeChecked();
  });
});

describe("A change waiting for payment", () => {
  const waiting = () =>
    changeable({
      changes: changesFixture({
        eligible: true,
        latest: { id: "c7", status: "awaiting_payment", failureReason: null },
      }),
    });

  it("checks with Stripe on load, and says nothing about paying when it's paid", async () => {
    fns.checkMyTopUpFn.mockResolvedValue({ status: "applied" });
    await show(waiting());
    await expect.poll(() => fns.checkMyTopUpFn.mock.calls.length).toBe(1);
    expect(fns.checkMyTopUpFn).toHaveBeenCalledWith({ data: { changeId: "c7" } });
    await expect
      .element(page.getByText("You started a change and haven't paid for it yet."))
      .not.toBeInTheDocument();
  });

  it("offers to cancel it", async () => {
    fns.checkMyTopUpFn.mockResolvedValue({ status: "awaiting_payment" });
    fns.abandonMyPolicyChangeFn.mockResolvedValue({ ok: true, data: { status: "abandoned" } });
    await show(
      changeable({
        changes: changesFixture({
          eligible: true,
          latest: { id: "c7", status: "awaiting_payment", failureReason: null },
        }),
      }),
    );
    await expect
      .element(page.getByText("You started a change and haven't paid for it yet."))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel this change" }));
    expect(fns.abandonMyPolicyChangeFn).toHaveBeenCalledWith({
      data: { input: { changeId: "c7" } },
    });
  });
});

describe("Change address", () => {
  it("warns that home insurance keeps its own address", async () => {
    quote.findAddresses.mockResolvedValue({
      result: "found",
      addresses: [{ id: "a1", line1: "12 Albion Road", town: "London" }],
    });
    fns.priceMyPolicyChangeFn.mockResolvedValue(
      priced({
        homeWarning: "Your home insurance isn't changed. It still covers 11 Rosebery Gardens.",
      }),
    );
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change address/ }));
    await userEvent.fill(dialog().getByRole("textbox", { name: "New postcode" }), "N16 7HB");
    await userEvent.click(dialog().getByRole("button", { name: "Find address" }));
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Address" }), "a1");
    await userEvent.selectOptions(
      dialog().getByRole("combobox", { name: "Where is the car parked overnight?" }),
      "street",
    );
    await expect
      .element(
        dialog().getByText(
          "Your home insurance isn't changed. It still covers 11 Rosebery Gardens.",
        ),
      )
      .toBeVisible();
  });
});

describe("Confirming", () => {
  it("says a refused change can't be made online, with no Confirm", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: { status: "refused", message: "We can't make this change online." },
    });
    await show();
    await userEvent.click(page.getByRole("button", { name: "Remove Dev Patel" }));
    await expect.element(dialog().getByText("We can't make this change online.")).toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "Remove driver" })).toBeDisabled();
  });

  it("shows Stripe's form for an annual top-up", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue(
      priced({ priceLine: "You'll pay £38.40 now for the rest of the year", settlement: "charge" }),
    );
    fns.confirmMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: { status: "pay", clientSecret: "cs_1_secret" },
    });
    await show(changeable({ plan: { kind: "annual" } }));
    await userEvent.click(page.getByRole("button", { name: "Remove Dev Patel" }));
    await userEvent.click(dialog().getByRole("button", { name: "Remove driver" }));
    await expect.element(dialog().getByText("Stripe form for cs_1_secret")).toBeVisible();
  });

  it("shows the new price when it changed before Confirm", async () => {
    fns.confirmMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: {
        status: "refused",
        message: "The price has changed",
        priceLine: "Your price goes up by £5.10 a month",
      },
    });
    await show();
    await userEvent.click(page.getByRole("button", { name: "Remove Dev Patel" }));
    await userEvent.click(dialog().getByRole("button", { name: "Remove driver" }));
    await expect
      .element(dialog().getByText("The price has changed. Your price goes up by £5.10 a month."))
      .toBeVisible();
  });

  it("tells them a top-up was refunded when the policy changed while they paid", async () => {
    await renderWithRouter(
      <QueryClientProvider client={new QueryClient()}>
        <PolicyDetailPage
          policy={changeable({
            changes: changesFixture({
              eligible: true,
              latest: { id: "c9", status: "failed", failureReason: "version_moved" },
            }),
          })}
          today={today}
          returnedChange="c9"
        />
      </QueryClientProvider>,
    );
    await expect
      .element(
        page.getByText(
          "Your policy changed while you were paying, so we've refunded you. Please try again.",
        ),
      )
      .toBeVisible();
  });
});

// 6.3c: Change car (Figma 183:3785, 282:3977, 282:4033) and a home's own changes (282:4089,
// 282:4145, 282:4201, 282:4257)

const changeableHome = (over: Partial<PolicyDetail> = {}) =>
  homeDetail({ changes: changesFixture({ eligible: true }), ...over });

describe("Make a change, 6.3c", () => {
  it("a car policy shows four cards", async () => {
    await show();
    const car = page.getByRole("region", { name: "Make a change" });
    for (const name of [/Change car/, /Add a driver/, /Change address/, /Change cover/]) {
      await expect.element(car.getByRole("button", { name })).toBeVisible();
    }
  });

  it("a home policy shows its three cards and Cancel policy (6.3d), and no renewal yet", async () => {
    await show(changeableHome());
    const home = page.getByRole("region", { name: "Make a change" });
    for (const name of [/Change cover/, /Update contents/, /Update security/, /Cancel policy/]) {
      await expect.element(home.getByRole("button", { name })).toBeVisible();
    }
    await expect
      .element(home.getByRole("button", { name: /Add a driver/ }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText(/Review renewal/)).not.toBeInTheDocument();
  });
});

describe("Change car", () => {
  beforeEach(() => fns.priceMyPolicyChangeFn.mockResolvedValue(priced()));

  it("a demo plate shows We found it and the mileage field; an unknown plate shows We couldn't find that car with Confirm disabled; Choose my car manually shows the four selects", async () => {
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change car/ }));
    const plate = dialog().getByRole("textbox", { name: "New car's registration" });
    await userEvent.fill(plate, "ts24 eiv");
    await expect.element(dialog().getByText("We found it: Tesla Model 3, 2024")).toBeVisible();
    await userEvent.fill(dialog().getByRole("textbox", { name: "Current mileage" }), "9,000");
    await expect.element(dialog().getByText("Your price goes up by £4.60 a month")).toBeVisible();
    expect(fns.priceMyPolicyChangeFn).toHaveBeenLastCalledWith({
      data: {
        input: {
          reference: "KRB-818784",
          change: {
            kind: "car_replaced",
            catalogueVariantId: TESLA_ID,
            registration: "TS24 EIV",
            currentMileage: 9_000,
          },
        },
      },
    });

    await userEvent.fill(plate, "AB12 CDE");
    await expect.element(dialog().getByText("We couldn't find that car")).toBeVisible();
    await expect.element(confirmButton()).toBeDisabled();

    await userEvent.click(dialog().getByRole("button", { name: "Choose my car manually" }));
    for (const name of ["Make", "Model", "Year", "Variant"]) {
      await expect.element(dialog().getByRole("combobox", { name })).toBeVisible();
    }
    await expect
      .element(dialog().getByRole("button", { name: "Look up by registration instead" }))
      .toBeVisible();
  });

  it("Change car: the current car shows That's the car you're already insured for. and no Confirm", async () => {
    await show();
    await userEvent.click(page.getByRole("button", { name: /Change car/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Choose my car manually" }));
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Make" }), "Volkswagen");
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Model" }), "Golf");
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Year" }), "2021");
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Variant" }), GOLF_ID);
    await userEvent.fill(dialog().getByRole("textbox", { name: "Current mileage" }), "20000");
    await expect
      .element(dialog().getByText("That's the car you're already insured for."))
      .toBeVisible();
    await expect.element(confirmButton()).toBeDisabled();
    expect(fns.priceMyPolicyChangeFn).not.toHaveBeenCalled();
  });
});

describe("Home changes", () => {
  beforeEach(() => fns.priceMyPolicyChangeFn.mockResolvedValue(priced()));

  it("Update contents: valuables over contents shows the journey's message and no price", async () => {
    await show(changeableHome());
    await userEvent.click(page.getByRole("button", { name: /Update contents/ }));
    const contents = dialog().getByRole("textbox", { name: "Total contents value" });
    await expect.element(contents).toHaveValue("50,000");
    await userEvent.fill(dialog().getByRole("textbox", { name: "Valuables total" }), "60,000");
    await expect.element(dialog().getByText(/more than the contents total/)).toBeVisible();
    await expect.element(confirmButton()).toBeDisabled();
    expect(fns.priceMyPolicyChangeFn).not.toHaveBeenCalled();
  });

  it("Update security: a null alarm type opens empty and the price waits for it", async () => {
    await show(
      changeableHome({ home: { ...homeDetail().home!, alarmType: null, windowLocks: null } }),
    );
    await userEvent.click(page.getByRole("button", { name: /Update security/ }));
    const alarm = dialog().getByRole("combobox", { name: "Burglar alarm" });
    await expect.element(alarm).toHaveValue("");
    await userEvent.selectOptions(dialog().getByRole("combobox", { name: "Window locks" }), "some");
    expect(fns.priceMyPolicyChangeFn).not.toHaveBeenCalled();
    await userEvent.selectOptions(alarm, "monitored");
    await expect.element(dialog().getByText("Your price goes up by £4.60 a month")).toBeVisible();
    expect(fns.priceMyPolicyChangeFn).toHaveBeenLastCalledWith({
      data: {
        input: {
          reference: expect.any(String),
          change: {
            kind: "home_security",
            lockType: "five_lever",
            windowLocks: "some",
            alarmType: "monitored",
            hasSmokeAlarm: true,
          },
        },
      },
    });
  });

  it("home Change cover: home's level names and add-ons, and no Voluntary excess select", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: {
        status: "unchanged",
        levels: [],
        addons: [{ addon: "home_emergency", annualPricePence: 6_000 }],
      },
    });
    await show(changeableHome());
    await userEvent.click(page.getByRole("button", { name: /Change cover/ }));
    await expect.element(dialog().getByText("Home emergency cover")).toBeVisible();
    await expect
      .element(dialog().getByRole("combobox", { name: "Voluntary excess" }))
      .not.toBeInTheDocument();
  });
});

describe("Change car, before the catalogue is in", () => {
  it("says the cars are loading, not that a demo plate wasn't found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    try {
      await show(changeable(), { catalogue: false });
      await userEvent.click(page.getByRole("button", { name: /Change car/ }));
      await userEvent.fill(
        dialog().getByRole("textbox", {
          name: "New car" + String.fromCharCode(39) + "s registration",
        }),
        "TS24 EIV",
      );
      await expect.element(dialog().getByText("Loading cars…")).toBeVisible();
      await expect.element(dialog().getByText(/couldn.t find that car/)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says the cars couldn't load, with a way to try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("", { status: 500 }))),
    );
    try {
      await show(changeable(), { catalogue: false });
      await userEvent.click(page.getByRole("button", { name: /Change car/ }));
      await expect.element(dialog().getByText(/couldn.t load the list of cars/)).toBeVisible();
      await expect.element(dialog().getByRole("button", { name: "Try again" })).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// Cancel policy (6.3d; Figma 07 Dialog – Cancel policy 183:4409)
describe("Cancel policy", () => {
  const cancelQuote = (over: Record<string, unknown> = {}) => ({
    coolingOff: false,
    endsOn: today,
    endDays: null,
    refundPence: 21_240,
    unusedDays: 184,
    ...over,
  });
  const pricedCancel = (over: Record<string, unknown> = {}, quote: Record<string, unknown> = {}) =>
    priced({
      priceLine: "For the 184 days after your cover ends.",
      settlement: "refund",
      amountPence: 21_240,
      cancellation: cancelQuote(quote),
      ...over,
    });
  const cancelButton = () => dialog().getByRole("button", { name: "Cancel policy" });
  const openCancel = () =>
    userEvent.click(
      page.getByRole("region", { name: "Make a change" }).getByRole("button", {
        name: /Cancel policy/,
      }),
    );
  const lastChange = () =>
    (
      fns.priceMyPolicyChangeFn.mock.calls.at(-1)![0] as {
        data: { input: { change: { reason: string; endsOn: string } } };
      }
    ).data.input.change;

  beforeEach(() => fns.priceMyPolicyChangeFn.mockResolvedValue(pricedCancel()));

  it("car dialog shows the SORN warning, home the info box", async () => {
    const car = await show(changeable());
    await openCancel();
    await expect.element(dialog().getByText("Driving without insurance is illegal")).toBeVisible();
    await expect.element(dialog().getByText(/declared off the road \(SORN\)/)).toBeVisible();
    await userEvent.click(dialog().getByRole("button", { name: "Keep my policy" }));
    await expect.element(dialog()).not.toBeInTheDocument();
    await car.screen.unmount();

    await show(changeableHome());
    await openCancel();
    await expect
      .element(dialog().getByText(/Your home won't be insured from the day after this/))
      .toBeVisible();
    await expect
      .element(dialog().getByText("Driving without insurance is illegal"))
      .not.toBeInTheDocument();
    await expect
      .element(dialog().getByRole("option", { name: "I'm moving house" }))
      .toBeInTheDocument();
  });

  it("shows a spinner while the refund is worked out", async () => {
    let answer: (value: unknown) => void = () => undefined;
    fns.priceMyPolicyChangeFn.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await show(changeable());
    await openCancel();
    const working = dialog().getByRole("status").filter({ hasText: "Working out your refund…" });
    await expect.element(working).toBeVisible();
    expect(working.element().querySelector(".kb-spinner")).not.toBeNull();
    await expect.element(cancelButton()).toBeDisabled();
    // The refund takes the spinner's place
    answer(pricedCancel());
    await expect.element(dialog().getByText("Refund for unused cover")).toBeVisible();
    await expect.element(working).not.toBeInTheDocument();
  });

  it("Cancel policy is disabled until a reason is chosen", async () => {
    await show(changeable());
    await openCancel();
    // Priced on open, so the refund shows before a reason is picked
    await expect.element(dialog().getByText("Refund for unused cover")).toBeVisible();
    await expect.element(dialog().getByText("£212.40")).toBeVisible();
    await expect
      .element(dialog().getByText("For the 184 days after your cover ends."))
      .toBeVisible();
    await expect.element(cancelButton()).toBeDisabled();
    await expect.poll(() => fns.priceMyPolicyChangeFn.mock.calls.length).toBeGreaterThan(0);
    expect(lastChange().endsOn).toBe(today);

    await userEvent.selectOptions(
      dialog().getByRole("combobox", { name: "Why are you cancelling?" }),
      "I found cheaper cover",
    );
    await expect.element(cancelButton()).toBeEnabled();
    expect(lastChange()).toMatchObject({ reason: "cheaper_elsewhere", endsOn: today });
    fns.confirmMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: { status: "scheduled", endsOn: "2027-05-19" },
    });
    await userEvent.click(cancelButton());
    await expect.element(page.getByText("Your policy will end on 19 May 2027.")).toBeVisible();
  });

  it("cooling-off fixes the date and shows the full-refund line", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue(
      pricedCancel(
        {
          priceLine:
            "You're in your 14-day cooling-off period, so we'll refund everything you've paid.",
          amountPence: 56_000,
        },
        { coolingOff: true, refundPence: 56_000 },
      ),
    );
    await show(changeable({ changes: changesFixture({ eligible: true, coolingOff: true }) }));
    await openCancel();
    const fixed = dialog().getByRole("group", { name: "End my cover on" });
    await expect.element(fixed.getByText("20 Nov 2026")).toBeVisible();
    // Today, as text: nothing to pick
    expect(fixed.element().querySelector("input, select")).toBeNull();
    await expect.element(dialog().getByText(/14-day cooling-off period/)).toBeVisible();
    await userEvent.selectOptions(
      dialog().getByRole("combobox", { name: "Why are you cancelling?" }),
      "Something else",
    );
    fns.confirmMyPolicyChangeFn.mockResolvedValue({ ok: true, data: { status: "applied" } });
    await userEvent.click(cancelButton());
    await expect
      .element(page.getByText("Your policy is cancelled. We've refunded £560.00."))
      .toBeVisible();
  });

  it("monthly offers only its month ends", async () => {
    const endDays = ["2026-11-30", "2026-12-31", "2027-11-19"];
    fns.priceMyPolicyChangeFn.mockResolvedValue(
      pricedCancel(
        {
          priceLine: "You pay monthly, so your last payment on 1 Nov covers you until 30 Nov.",
          settlement: "none",
          amountPence: 0,
        },
        { endsOn: "2026-11-30", endDays, refundPence: 0 },
      ),
    );
    await show(changeable({ changes: changesFixture({ eligible: true, endDays }) }));
    await openCancel();
    const field = dialog().getByRole("combobox", { name: "End my cover on" });
    await expect.element(field).toHaveValue("2026-11-30");
    const options = [...(field.element() as HTMLSelectElement).options].map((o) => o.text);
    expect(options).toEqual(["30 Nov 2026", "31 Dec 2026", "19 Nov 2027"]);
    await expect.poll(() => fns.priceMyPolicyChangeFn.mock.calls.length).toBeGreaterThan(0);
    expect(lastChange().endsOn).toBe("2026-11-30");
    await userEvent.selectOptions(field, "31 Dec 2026");
    await expect.poll(() => lastChange().endsOn).toBe("2026-12-31");
    await expect.element(dialog().getByText("£0.00")).toBeVisible();
  });

  it("the scheduled state shows Ends and Keep my policy, and hides the grid", async () => {
    fns.keepMyPolicyFn.mockResolvedValue({ ok: true, data: { status: "withdrawn" } });
    await show(
      policyDetail({
        changes: changesFixture({ cancellation: { changeId: "c5", endsOn: "2027-05-19" } }),
      }),
    );
    const ends = page.getByRole("group", { name: "Ends" });
    await expect.element(ends.getByText("19 May 2027")).toBeVisible();
    await expect
      .element(page.getByText("Your policy ends on 19 May 2027. Keep your policy to make changes."))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /Change cover/ }))
      .not.toBeInTheDocument();
    await userEvent.click(ends.getByRole("button", { name: "Keep my policy" }));
    expect(fns.keepMyPolicyFn).toHaveBeenCalledWith({
      data: { input: { changeId: "c5" }, idempotencyKey: expect.any(String) },
    });
    await expect.element(page.getByText("Your policy will carry on.")).toBeVisible();
  });

  it("an owed payment shows the Manage payments copy", async () => {
    await show(policyDetail({ changes: changesFixture({ owed: true }) }));
    const grid = page.getByRole("region", { name: "Make a change" });
    await expect
      .element(grid.getByRole("button", { name: /Change cover/ }))
      .not.toBeInTheDocument();
    await openCancel();
    await expect
      .element(
        dialog().getByText(
          "You have a payment due. Pay it in Manage payments, then you can cancel.",
        ),
      )
      .toBeVisible();
    await expect
      .element(dialog().getByRole("link", { name: "Manage payments" }))
      .toHaveAttribute("href", "/account/billing");
    expect(fns.priceMyPolicyChangeFn).not.toHaveBeenCalled();
    await expect.element(cancelButton()).toBeDisabled();
  });
});

describe("a change sent for review (6.11b)", () => {
  const review = (over: Record<string, unknown> = {}) => ({
    id: "r1",
    status: "referred" as const,
    summary: "Replace car with Mercedes-AMG A 45 S",
    sentOn: "2026-12-08",
    confirmBy: null,
    reasonLine: null,
    ...over,
  });
  const withReview = (over: Record<string, unknown> = {}) =>
    policyDetail({ changes: changesFixture({ eligible: true, review: review(over) }) });

  it("a referred change shows Send for review with the customer's reason, and sends it", async () => {
    fns.priceMyPolicyChangeFn.mockResolvedValue({
      ok: true,
      data: {
        status: "review",
        message: "We need to check this change before we can make it.",
        reasonLine: "A driver’s age means we can’t cover this online",
      },
    });
    fns.sendMyChangeForReviewFn.mockResolvedValue({
      ok: true,
      data: { status: "sent", changeId: "r1" },
    });
    await show();
    await fillDriver();
    await expect
      .element(dialog().getByText("We need to check this change before we can make it."))
      .toBeVisible();
    await expect
      .element(dialog().getByText("A driver’s age means we can’t cover this online."))
      .toBeVisible();
    await expect.element(confirmButton()).not.toBeInTheDocument();
    await userEvent.click(dialog().getByRole("button", { name: "Send for review" }));
    await expect.element(page.getByText("Your change has been sent for review")).toBeVisible();
    expect(fns.sendMyChangeForReviewFn.mock.calls[0]![0].data.input).toMatchObject({
      reference: "KRB-818784",
      change: { kind: "driver_added" },
    });
  });

  it("shows a waiting change with Withdraw", async () => {
    fns.withdrawMyChangeFn.mockResolvedValue({ ok: true, data: { status: "withdrawn" } });
    await show(withReview());
    await expect.element(page.getByText("Change waiting for review")).toBeVisible();
    await expect
      .element(page.getByText(/Replace car with Mercedes-AMG A 45 S · sent 8 Dec 2026/))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Withdraw" }));
    expect(fns.withdrawMyChangeFn.mock.calls[0]![0].data.input).toEqual({ changeId: "r1" });
  });

  it("an approved change opens the read-only dialog priced with the loading", async () => {
    fns.priceMyApprovedChangeFn.mockResolvedValue(
      priced({ priceLine: "You'll pay £969.64 now for the rest of the year" }),
    );
    fns.confirmMyPolicyChangeFn.mockResolvedValue({ ok: true, data: { status: "applied" } });
    await show(withReview({ status: "approved", confirmBy: "2027-01-07" }));
    await expect.element(page.getByText("Your change is approved")).toBeVisible();
    await expect.element(page.getByText(/confirm by 7 Jan 2027/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm change" }));
    await expect
      .element(dialog().getByText("You'll pay £969.64 now for the rest of the year"))
      .toBeVisible();
    expect(fns.priceMyApprovedChangeFn.mock.calls[0]![0].data.input).toEqual({ changeId: "r1" });
    expect(fns.priceMyPolicyChangeFn).not.toHaveBeenCalled();
    await userEvent.click(confirmButton());
    await expect.element(page.getByText("Your policy's been updated")).toBeVisible();
  });

  it("a declined change shows the reason and goes when dismissed", async () => {
    await show(
      withReview({
        id: `declined-${Math.random()}`,
        status: "declined",
        reasonLine: "The car’s insurance group is above what we can cover online",
      }),
    );
    await expect.element(page.getByText("We can’t make this change")).toBeVisible();
    await expect
      .element(page.getByText(/insurance group is above what we can cover online\./))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Dismiss" }));
    await expect.element(page.getByText("We can’t make this change")).not.toBeInTheDocument();
  });

  it("says once that a change for review was withdrawn because the policy changed", async () => {
    await show(withReview({ id: `stale-${Math.random()}`, status: "stale" }));
    await expect
      .element(
        page.getByText(
          "Your change for review was withdrawn because your policy changed. Please send it again.",
        ),
      )
      .toBeVisible();
  });
});

describe("final review fixes (6.11b)", () => {
  const approved = (over: Record<string, unknown> = {}) =>
    policyDetail({
      changes: changesFixture({
        eligible: true,
        review: {
          id: `a-${Math.random()}`,
          status: "approved",
          summary: "Replace car with Mercedes-AMG A 45 S",
          sentOn: "2026-12-08",
          confirmBy: "2027-01-07",
          reasonLine: null,
          ...over,
        },
      }),
    });

  it("withdrawing an approved change asks first", async () => {
    fns.withdrawMyChangeFn.mockResolvedValue({ ok: true, data: { status: "withdrawn" } });
    await show(approved());
    await userEvent.click(page.getByRole("button", { name: "Withdraw" }));
    expect(fns.withdrawMyChangeFn).not.toHaveBeenCalled();
    await expect.element(page.getByText(/Withdraw this approved change\?/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Yes, withdraw it" }));
    expect(fns.withdrawMyChangeFn).toHaveBeenCalledTimes(1);
  });

  it("says when an approved change wasn't confirmed in time", async () => {
    await show(approved({ status: "expired", confirmBy: null }));
    await expect
      .element(page.getByText("Your approved change wasn’t confirmed in time"))
      .toBeVisible();
  });
});
