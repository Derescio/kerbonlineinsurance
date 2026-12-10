import type { ImportProblem } from "./types";

// A rejected file's problems (6.12, decision 27; frames 393:24145, 393:24437 and 393:24685): a
// table on a wide screen, a card each on a phone, with how many more there were past the 50 kept.

export function ProblemsTable({ problems, total }: { problems: ImportProblem[]; total: number }) {
  const more = total - problems.length;
  return (
    <div className="import-problems">
      <div className="import-problems__scroll">
        <table className="import-problems__table">
          <caption className="kb-sr-only">The file’s problems</caption>
          <thead>
            <tr>
              <th scope="col">Sheet</th>
              <th scope="col">Row</th>
              <th scope="col">Column</th>
              <th scope="col">Problem</th>
            </tr>
          </thead>
          <tbody>
            {problems.map((problem, i) => (
              <tr key={i}>
                <td className="import-problems__code">{problem.sheet ?? "—"}</td>
                <td>{problem.row ?? "—"}</td>
                <td className="import-problems__code">{problem.column ?? "—"}</td>
                <td>{problem.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more > 0 && (
        <p className="import-problems__more">
          and {more.toLocaleString("en-GB")} more {more === 1 ? "problem" : "problems"}. Fix these
          and upload again to see the rest.
        </p>
      )}
    </div>
  );
}
