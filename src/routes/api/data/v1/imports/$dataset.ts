import { createFileRoute } from "@tanstack/react-router";

import { pipelineRoute } from "#/server/imports/pipeline-endpoint";

// The 6.13 rows feed (decisions 5–11): one dataset's checked import rows from ready batches, paged
// by `next`. Azure Data Factory calls it with the pipeline key; GET only.
export const Route = createFileRoute("/api/data/v1/imports/$dataset")({
  server: { handlers: { GET: pipelineRoute("rows") } },
});
