import { expect } from "@playwright/test";
import pg from "pg";

// The E2E run's own database access (4.7, 5.6). The run can't open the confirmation email (Resend's
// test inbox), so a spec that signs up confirms the address straight in the database. Set
// E2E_DATABASE_URL to the same database as the deploy under test: the Neon `dev` branch's
// credentials, never prod. Without it, those tests skip with the reason.
export const databaseUrl = process.env.E2E_DATABASE_URL ?? "";

// Only ever touches an address a spec just made, so a mis-set E2E_DATABASE_URL can't confirm
// anyone else
const OWN_EMAIL =
  /^delivered\+e2e-(close|buy|home|bundle|add|settings|change|cancel|renew|claims|reviews)-\d+@resend\.dev$/;

export async function confirmEmailInDatabase(email: string): Promise<void> {
  if (!OWN_EMAIL.test(email)) {
    throw new Error(`Refusing to confirm ${email}: not an address a spec created`);
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query("update users set email_verified = true where email = $1", [
      email,
    ]);
    expect(
      result.rowCount,
      "E2E_DATABASE_URL must point at the same database as the deploy under test",
    ).toBe(1);
  } finally {
    await client.end();
  }
}

/**
 * Moves a spec's own new policy 20 days into its term (6.3d): bought and started 20 days ago, so
 * it's past its 14-day cooling-off and a cancellation is scheduled rather than made at once. Only
 * a policy whose customer is the address the spec made.
 */
export async function backdatePolicy(email: string, reference: string): Promise<void> {
  if (!OWN_EMAIL.test(email)) {
    throw new Error(`Refusing to change ${reference}: not a policy a spec created`);
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(
      `update policies set created_at = now() - interval '20 days',
         starts_on = (now() at time zone 'Europe/London')::date - 20
       where reference = $1
         and customer_id = (select c.id from customers c join users u on u.id = c.user_id
                            where u.email = $2)`,
      [reference, email],
    );
    expect(result.rowCount, "the policy must be the new account's").toBe(1);
  } finally {
    await client.end();
  }
}

/**
 * A sent claim on a spec's own policy, as a handler would leave it (6.6), since staff tools come in
 * 6.10: `assessing` with the handler's unread message and its notification, or `settled` with a
 * paid settlement. The handler is any active staff member on the database. Returns the reference.
 */
export async function sentClaim(
  email: string,
  policyReference: string,
  status: "assessing" | "settled",
): Promise<string> {
  if (!OWN_EMAIL.test(email)) {
    throw new Error(`Refusing to add a claim to ${policyReference}: not a policy a spec created`);
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("begin");
    const owner = await client.query<{ policy_id: string; customer_id: string; user_id: string }>(
      `select p.id as policy_id, p.customer_id, u.id as user_id from policies p
         join customers c on c.id = p.customer_id join users u on u.id = c.user_id
       where p.reference = $1 and u.email = $2`,
      [policyReference, email],
    );
    expect(owner.rowCount, "the policy must be the new account's").toBe(1);
    const { policy_id, customer_id, user_id } = owner.rows[0]!;
    const staff = await client.query<{ user_id: string }>(
      `select user_id from staff_members where deactivated_at is null order by created_at limit 1`,
    );
    expect(staff.rowCount, "the database needs a staff member to act as the handler").toBe(1);
    const handler = staff.rows[0]!.user_id;

    // A free reference in the app's own range (below 90000; the seed uses 90000 and up)
    let reference = "";
    let claimId = "";
    for (let i = 0; i < 20 && !claimId; i++) {
      reference = `KRB-C-${80_000 + Math.floor(Math.random() * 10_000)}`;
      const made = await client.query<{ id: string }>(
        `insert into claims (reference, policy_id, customer_id, status, incident_type, incident_at,
           incident_location, description, declaration_accepted_at, submitted_at,
           other_vehicle_involved, assigned_handler_id, version, created_at)
         values ($1, $2, $3, $4, 'collision', now() - interval '3 days', 'Tesco car park, LS6',
           'Another car pulled out behind me and hit my rear bumper.', now() - interval '2 days',
           now() - interval '2 days', true, $5, 3, now() - interval '2 days')
         on conflict (reference) do nothing returning id`,
        [reference, policy_id, customer_id, status, handler],
      );
      claimId = made.rows[0]?.id ?? "";
    }
    expect(claimId, "a free claim reference").not.toBe("");

    const event = (
      type: string,
      from: string | null,
      to: string | null,
      ago: string,
      actor: string,
    ) =>
      client.query(
        `insert into claim_events (claim_id, type, visibility, from_status, to_status, actor_user_id, created_at)
         values ($1, $2, 'customer', $3, $4, $5, now() - $6::interval)`,
        [claimId, type, from, to, actor, ago],
      );
    await event("submitted", "draft", "received", "2 days", user_id);
    await event("status_changed", "received", "assessing", "1 day", handler);
    const link = `/account/claims/${reference}`;
    if (status === "assessing") {
      await client.query(
        `insert into claim_messages (claim_id, sender_user_id, sender_kind, body, created_at)
         values ($1, $2, 'staff', 'Could you send a photo of the other car’s registration?', now() - interval '1 hour')`,
        [claimId, handler],
      );
      await client.query(
        `insert into notifications (user_id, type, title, body, link_path, created_at)
         values ($1, 'claim.message', 'You have a new message', $2, $3, now() - interval '1 hour')`,
        [user_id, `Your handler replied to ${reference}.`, link],
      );
    } else {
      await event("status_changed", "assessing", "approved", "20 hours", handler);
      await event("settlement_scheduled", null, null, "20 hours", handler);
      await event("status_changed", "approved", "settled", "2 hours", handler);
      await event("settlement_paid", null, null, "2 hours", handler);
      await client.query(
        `insert into claim_settlements (claim_id, approved_amount_pence, excess_pence, payout_pence,
           payee_name, account_last4, status, expected_on, paid_at, approved_by)
         values ($1, 184000, 35000, 149000, 'J Carter', '4821', 'paid', current_date, now() - interval '2 hours', $2)`,
        [claimId, handler],
      );
    }
    await client.query("commit");
    return reference;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

/** A spec's own policy's last day of cover (6.3e: the renewal's test days count from it) */
export async function policyEndsOn(email: string, reference: string): Promise<string> {
  if (!OWN_EMAIL.test(email)) {
    throw new Error(`Refusing to read ${reference}: not a policy a spec created`);
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ ends_on: string }>(
      `select to_char(p.ends_on, 'YYYY-MM-DD') as ends_on from policies p
         join customers c on c.id = p.customer_id join users u on u.id = c.user_id
       where p.reference = $1 and u.email = $2`,
      [reference, email],
    );
    expect(result.rowCount, "the policy must be the new account's").toBe(1);
    return result.rows[0]!.ends_on;
  } finally {
    await client.end();
  }
}

/**
 * Publishes the review of a spec's own policy, as 6.8's admin queue will (6.7): until then nothing
 * in the app can publish one.
 */
export async function publishReview(email: string, reference: string): Promise<void> {
  if (!OWN_EMAIL.test(email)) {
    throw new Error(`Refusing to publish a review of ${reference}: not a policy a spec created`);
  }
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(
      `update reviews set status = 'published', published_at = now()
       where policy_id = (select p.id from policies p
                          join customers c on c.id = p.customer_id
                          join users u on u.id = c.user_id
                          where p.reference = $1 and u.email = $2)`,
      [reference, email],
    );
    expect(result.rowCount, "the review must be the new account's").toBe(1);
  } finally {
    await client.end();
  }
}
