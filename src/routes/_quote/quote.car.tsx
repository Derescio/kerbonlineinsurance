import { createFileRoute, redirect } from "@tanstack/react-router";

import { DriverSteps } from "#/features/quote/DriverSteps";
import { JourneyShell } from "#/features/quote/JourneyShell";
import { carSearch, startHref } from "#/features/quote/search";
import { seedFromAccount } from "#/features/quote/journey-store";
import { checkPostcode, getQuoteCustomerFn } from "#/features/quote/server";
import { VehicleStep } from "#/features/quote/VehicleStep";

// /quote/car: the car journey. No valid postcode in the link goes back to the start with car picked
// (5.1, call 5). The postcode is checked with postcodes.io once per postcode: the loader depends on
// it alone and never goes stale, so moving between the vehicle views doesn't check again (5.2,
// call 15; plan P4). Only a definite "doesn't exist" goes back to /quote.
export const Route = createFileRoute("/_quote/quote/car")({
  // The loader carries the signed-in customer's details (6.1c), so the page is never stored
  headers: () => ({ "Cache-Control": "private, no-store" }),
  validateSearch: carSearch,
  // Redirects keep the visit's UTM tags and click ids (6.14): they're server 302s
  beforeLoad: ({ search, location }) => {
    if (!search.postcode) throw redirect({ href: startHref({ type: "car" }, location.searchStr) });
  },
  loaderDeps: ({ search }) => ({ postcode: search.postcode }),
  staleTime: Infinity,
  loader: async ({ deps: { postcode }, location }) => {
    if (!postcode) return { customer: null };
    // The signed-in customer's details seed a new journey (6.1c, decision 13); a guest has none
    const [{ result }, account] = await Promise.all([
      checkPostcode({ data: { postcode } }).catch(() => ({ result: "unavailable" as const })),
      getQuoteCustomerFn().catch(() => null),
    ]);
    if (result === "not_found") {
      throw redirect({
        href: startHref({ type: "car", postcode, error: "postcode" }, location.searchStr),
      });
    }
    if (!account) return { customer: null };
    const { postcode: _home, ...customer } = seedFromAccount(account);
    return { customer };
  },
  head: () => ({ meta: [{ title: "Car quote · Kerb" }] }),
  component: CarQuotePage,
});

function CarQuotePage() {
  const { postcode, vehicle, step, after } = Route.useSearch();
  const { customer } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  if (!postcode) return null;

  // The driver steps and the holding quote view (5.3, call 5); no answer goes in the URL
  if (step) {
    return (
      <JourneyShell product="car" postcode={postcode} customer={customer}>
        <noscript>
          <p className="quote-noscript">The quote steps need JavaScript turned on.</p>
        </noscript>
        <DriverSteps
          step={step}
          customer={customer}
          after={after}
          onStep={(next, opts) =>
            void navigate({
              // The gate's own params go with every move (5.6)
              search: (current) => ({
                ...current,
                vehicle: undefined,
                step: next,
                auth: undefined,
                after: opts?.after,
              }),
              replace: opts?.replace,
            })
          }
          onRestart={(to) =>
            void navigate(
              to === "retrieve"
                ? { to: "/quote/retrieve", replace: true }
                : { to: "/quote", search: { type: "car" }, replace: true },
            )
          }
          onOtherProduct={(to) =>
            void navigate({ to: "/quote/home", search: { postcode: to.postcode, step: to.step } })
          }
        />
      </JourneyShell>
    );
  }

  return (
    <JourneyShell product="car" postcode={postcode} customer={customer}>
      <noscript>
        <p className="quote-noscript">The car step needs JavaScript turned on.</p>
      </noscript>
      <VehicleStep
        view={vehicle ?? "plate"}
        postcode={postcode}
        onBack={() => void navigate({ to: "/quote", search: { type: "car", postcode } })}
        onTab={(tab) =>
          void navigate({ search: (current) => ({ ...current, vehicle: undefined, step: tab }) })
        }
        onView={(next) =>
          void navigate({
            search: (current) => ({ ...current, vehicle: next === "plate" ? undefined : next }),
          })
        }
        onContinue={() =>
          void navigate({
            search: (current) => ({ ...current, vehicle: undefined, step: "about" }),
          })
        }
      />
    </JourneyShell>
  );
}
