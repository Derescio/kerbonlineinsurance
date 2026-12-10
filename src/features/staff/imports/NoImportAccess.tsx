import "./imports.css";

// /staff/imports for staff without data.upload (6.12, decision 28; frame 393:22216)

export function NoImportAccess() {
  return (
    <section className="imports" aria-labelledby="imports-title">
      <h1 id="imports-title" className="imports__title">
        Imports
      </h1>
      <div className="imports__empty">
        <p>You don’t have access to imports.</p>
      </div>
    </section>
  );
}
