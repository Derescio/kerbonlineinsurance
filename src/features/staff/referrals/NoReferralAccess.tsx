import "../claims/claims-console.css";

// /staff/referrals for staff without referral access (6.11, decision 2; frame 370:28142)

export function NoReferralAccess() {
  return (
    <section className="claims-queue" aria-labelledby="referrals-title">
      <h1 id="referrals-title" className="claims-queue__title">
        Referrals
      </h1>
      <div className="claims-queue__empty">
        <p>You don’t have access to referrals.</p>
      </div>
    </section>
  );
}
