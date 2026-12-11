import { createFileRoute } from "@tanstack/react-router";

// A published review's photo (6.9). The server module loads inside the handler, so the database
// stays out of the browser bundle.
export const Route = createFileRoute("/media/r/$fileId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { reviewPhotoResponse } = await import("#/server/public/review-photos");
        return reviewPhotoResponse(params.fileId, "full");
      },
    },
  },
});
