import { createFileRoute } from "@tanstack/react-router";

import { handleStatus } from "#/server/kerbie/chat";

// Whether Kerbie is on (7.2, decision 13): the panel asks when it opens
export const Route = createFileRoute("/api/kerbie/status")({
  server: {
    handlers: { GET: () => handleStatus() },
  },
});
