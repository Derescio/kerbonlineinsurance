// The name the account shows, in its greeting and menu (6.1c, preview check): the customer
// record's first and last name, the details a quote and a policy use, when there is one; the name
// typed at sign-up otherwise

export function displayName(
  customer: { firstName: string; lastName: string } | null,
  signUpName: string,
): string {
  const fromRecord = customer
    ? `${customer.firstName.trim()} ${customer.lastName.trim()}`.trim()
    : "";
  return fromRecord || signUpName.trim();
}
