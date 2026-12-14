import { createFileRoute } from "@tanstack/react-router";

import { handleChat } from "#/server/kerbie/chat";

// Kerbie's chat (7.2): the checks and the model call live in src/server/kerbie/chat.ts
export const Route = createFileRoute("/api/kerbie/chat")({
  server: {
    handlers: { POST: ({ request }) => handleChat(request) },
  },
});
