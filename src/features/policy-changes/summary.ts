import { tierName } from "#/features/quote/labels";
import { formatPounds } from "#/features/rating/money";

import type { PolicyChangeRequest } from "./request";

// A change in one line (6.11b): the referral queue, the change page, the policy page's card and the
// emails all name it the same way. What the request doesn't carry (the new car's name, the removed
// driver's) comes from the caller.

const pounds = (pence: number) => formatPounds(pence).replace(".00", "");
const district = (postcode: string) => postcode.trim().toUpperCase().split(/\s+/)[0] ?? postcode;

export function changeSummary(
  change: PolicyChangeRequest,
  names: { car?: string; removedDriver?: string } = {},
): string {
  switch (change.kind) {
    case "car_replaced":
      return names.car ? `Replace car with ${names.car}` : "Replace car";
    case "driver_added":
      return `Add driver: ${change.driver.relationship}`;
    case "driver_removed":
      return names.removedDriver ? `Remove driver: ${names.removedDriver}` : "Remove a driver";
    case "address":
      return `Move to ${district(change.postcode)}`;
    case "cover":
      return `Change cover to ${tierName(change.coverLevel)}`;
    case "home_contents":
      return `Contents to ${pounds(change.contentsValuePence)}`;
    case "home_security":
      return "Change security";
    case "cancellation":
      return "Cancel policy";
  }
}
