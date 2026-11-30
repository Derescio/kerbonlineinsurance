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
  /^delivered\+e2e-(close|buy|home|bundle|add|settings|change|cancel|renew|claims)-\d+@resend\.dev$/;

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
