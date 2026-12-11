import { createFileRoute } from "@tanstack/react-router";

import { pipelineRoute } from "#/server/imports/pipeline-endpoint";

// The 6.13 withdrawals feed (decision 12): batches withdrawn or replaced, so silver can delete their
// rows. Azure Data Factory calls it with the pipeline key; GET only. Matched before `$dataset`.
export const Route = createFileRoute("/api/data/v1/imports/withdrawals")({
  server: { handlers: { GET: pipelineRoute("withdrawals") } },
});
