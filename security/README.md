# Security review records

Evidence for the security review (8.1, [the spec](../plan/phases/08-launch/01-security-review.md)). The results themselves are typed data in [src/features/security/](../src/features/security/), and the `/security` page reads them.

- `scans/`: dated outputs of scans and manual runs (`YYYY-MM-DD-<what>.<ext>`): ZAP, gitleaks, the SBOM, the Observatory grade, the live Kerbie eval, the prod header and audit checks. Each is checked for secrets and personal data before it's committed.
- `rotation-dry-run.md`: the secret-rotation dry run, step by step, with timings.
- `zap-full-local.md`: how the local ZAP active scan was set up, so it can be repeated.

Nothing here holds a secret, key, database URL, email address or chat text.
