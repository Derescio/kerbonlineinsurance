import { createFileRoute } from "@tanstack/react-router";

// A published review's photo thumbnail (6.9)
export const Route = createFileRoute("/media/r/$fileId/thumb")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { reviewPhotoResponse } = await import("#/server/public/review-photos");
        return reviewPhotoResponse(params.fileId, "thumb");
      },
    },
  },
});
