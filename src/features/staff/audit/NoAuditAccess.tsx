import "./audit.css";

/** What a claims handler sees at /admin/audit (6.8c, decision 1; frames 349:16944 and 349:17165) */
export function NoAuditAccess() {
  return (
    <section className="audit" aria-labelledby="audit-title">
      <h1 id="audit-title" className="audit__title">
        Audit log
      </h1>
      <div className="audit__empty">
        <p>You don’t have access to the audit log.</p>
      </div>
    </section>
  );
}
