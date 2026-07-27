# Security policy

## Supported versions

AVEL is pre-1.0 software. Security fixes are provided for the latest 0.1.x
release only.

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| Earlier development snapshots | No |

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use the repository's
GitHub private vulnerability reporting or security advisory interface:

https://github.com/tauptlab/AVEL/security/advisories/new

Include:

- affected AVEL version or commit;
- source format and minimal redacted input;
- impact and attack prerequisites;
- reproduction steps;
- any proposed mitigation.

Avoid including camera credentials, private stream URIs, biometric data, or
unredacted production metadata.

## Security boundary

AVEL adapters parse untrusted metadata but do not fetch media. Applications
remain responsible for URI authorization, evidence access controls, input-size
limits, process isolation, and retention policy. Schema validity does not make
an evidence URI safe to retrieve.
