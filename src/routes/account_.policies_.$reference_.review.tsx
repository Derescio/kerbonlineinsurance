import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";

import { AccountShell } from "#/features/account/AccountShell";
import { requireSignedIn } from "#/features/auth/guard";
import { getAccountSummary } from "#/features/auth/session";
import { ReviewPage } from "#/features/reviews/ReviewPage";
import { getMyReviewPageFn, reviewPhotoDeps, saveMyReviewFn } from "#/features/reviews/server";

// Writing or editing a review of one policy (6.7, decision 2). Someone else's reference, or a
// missing one, is the site's not-found page: getMyReviewPageFn throws notFound().
export const Route = createFileRoute("/account_/policies_/$reference_/review")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: async ({ location }) => {
    await requireSignedIn(location);
    const summary = await getAccountSummary();
    if (!summary) throw redirect({ to: "/login", search: { redirect: location.pathname } });
    return { summary };
  },
  loader: async ({ context, params }) => ({
    summary: context.summary,
    page: await getMyReviewPageFn({ data: { reference: params.reference } }),
  }),
  head: ({ params }) => ({ meta: [{ title: `Review · ${params.reference} · Kerb` }] }),
  component: Review,
});

function Review() {
  const { summary, page } = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const path = `/account/policies/${page.policy.reference}/review`;
  return (
    <AccountShell name={summary.displayName} userId={summary.user.id} current="policies">
      <ReviewPage
        // A fresh read (after "already reviewed") remounts the form with the stored review
        key={page.review?.id ?? "new"}
        page={page}
        save={(kind, envelope) => saveMyReviewFn({ data: { kind, ...envelope } })}
        onStale={() => void router.invalidate()}
        onSignedOut={() => void navigate({ to: "/login", search: { redirect: path } })}
        photoDeps={reviewPhotoDeps}
      />
    </AccountShell>
  );
}
