import { createFileRoute, redirect } from "@tanstack/react-router";

import { HomeSteps } from "#/features/quote/HomeSteps";
import { JourneyShell } from "#/features/quote/JourneyShell";
import { homeSearch, startHref } from "#/features/quote/search";
import { seedFromAccount } from "#/features/quote/journey-store";
import { checkPostcode, getQuoteCustomerFn } from "#/features/quote/server";

// /quote/home: the home journey (5.7, decision 2). No valid postcode in the link goes back to the
// start with home picked (5.1, call 5). The postcode is checked with postcodes.io once per postcode,
// as /quote/car does (5.2, call 15); only a definite "doesn't exist" goes back to /quote. No answer
// goes in the URL; the step does, with the gate's own params.
export const Route = createFileRoute("/_quote/quote/home")({
  // The loader carries the signed-in customer's details (6.1c), so the page is never stored
  headers: () => ({ "Cache-Control": "private, no-store" }),
  validateSearch: homeSearch,
  // Redirects keep the visit's UTM tags and click ids (6.14): they're server 302s
  beforeLoad: ({ search, location }) => {
    if (!search.postcode) throw redirect({ href: startHref({ type: "home" }, location.searchStr) });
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
        href: startHref({ type: "home", postcode, error: "postcode" }, location.searchStr),
      });
    }
    if (!account) return { customer: null };
    const { postcode: _home, ...customer } = seedFromAccount(account);
    return { customer };
  },
  head: () => ({ meta: [{ title: "Home quote · Kerb" }] }),
  component: HomeQuotePage,
});

function HomeQuotePage() {
  const { postcode, step, after } = Route.useSearch();
  const { customer } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  if (!postcode) return null;

  return (
    <JourneyShell product="home" postcode={postcode} customer={customer}>
      <noscript>
        <p className="quote-noscript">The quote steps need JavaScript turned on.</p>
      </noscript>
      <HomeSteps
        customer={customer}
        step={step ?? "about"}
        postcode={postcode}
        after={after}
        onStep={(next, opts) =>
          void navigate({
            // The gate's own params go with every move (5.6)
            search: (current) => ({
              ...current,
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
              : { to: "/quote", search: { type: "home" }, replace: true },
          )
        }
        onPostcode={(next) =>
          void navigate({ search: (current) => ({ ...current, postcode: next }), replace: true })
        }
        onOtherProduct={(to) =>
          void navigate({ to: "/quote/car", search: { postcode: to.postcode, step: to.step } })
        }
      />
    </JourneyShell>
  );
}
