// /staff/claims for staff without claims access (6.10, decision 2; frame 367:23802)

export function NoClaimAccess() {
  return (
    <section className="claims-queue" aria-labelledby="claims-queue-title">
      <h1 id="claims-queue-title" className="claims-queue__title">
        Claims
      </h1>
      <div className="claims-queue__empty">
        <p>You don’t have access to claims.</p>
      </div>
    </section>
  );
}
