import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";

import type { WriteResult } from "#/lib/validation";
import { actorMiddleware } from "#/server/auth/middleware";
import type { NotificationView } from "#/server/data/notifications";

// The bell's server functions (6.6, decision 14). Server modules are imported inside the handlers
// so the database stays server-side. Reads are never cached.

const noStore = () => setResponseHeader("Cache-Control", "private, no-store");

export const listMyNotificationsFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<NotificationView[]> => {
    noStore();
    const { listMyNotifications } = await import("#/server/data/notifications");
    return listMyNotifications(context.actor, {});
  });

export const countMyUnreadFn = createServerFn({ method: "GET" })
  .middleware([actorMiddleware])
  .handler(async ({ context }): Promise<number> => {
    noStore();
    const { countMyUnread } = await import("#/server/data/notifications");
    return countMyUnread(context.actor, {});
  });

export const markMyNotificationsReadFn = createServerFn({ method: "POST" })
  .middleware([actorMiddleware])
  .validator((data: { input: { ids?: string[] } }) => data)
  .handler(async ({ context, data }): Promise<WriteResult<{ marked: number }>> => {
    const { markMyNotificationsRead } = await import("#/server/data/notifications");
    return markMyNotificationsRead(context.actor, data, { headers: getRequestHeaders() });
  });
