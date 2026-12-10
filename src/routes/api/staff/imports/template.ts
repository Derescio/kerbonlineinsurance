import { createFileRoute } from "@tanstack/react-router";

// "Download template" (6.12, decision 15). Server modules load inside the handler, so exceljs and
// the database stay out of the browser bundle.
export const Route = createFileRoute("/api/staff/imports/template")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const [{ getActor }, { importTemplateResponse }] = await Promise.all([
          import("#/server/auth/actor"),
          import("#/server/imports/template-response"),
        ]);
        return importTemplateResponse(await getActor(request.headers), new URL(request.url));
      },
    },
  },
});
