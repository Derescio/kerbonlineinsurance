import "./staff-users.css";

/** What a claims handler sees at /admin/users (6.8b, decision 1; frame 344:15931) */
export function NoStaffAccess() {
  return (
    <section className="staff-users" aria-labelledby="staff-users-title">
      <h1 id="staff-users-title" className="staff-users__title">
        Staff
      </h1>
      <div className="staff-users__empty">
        <p>You don’t have access to staff.</p>
      </div>
    </section>
  );
}
