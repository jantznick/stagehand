# API Reference: Findings

The findings register keeps what scanners found, what somebody decided about it, and why.

**Files:** `packages/api/src/routes/register.js`, `packages/api/src/register/`, and `packages/api/src/routes/findings.js` for one project's own list.

## How it fits together

| Table | What it is |
|---|---|
| `Asset` | A repo, image, site, container or server. Belongs to a project once somebody links it. |
| `Finding` | One record from one scanner, known by its source and the scanner's id. Its whole record is kept. |
| `Issue` | What a person judges: findings for the same CVE in the same asset, or a single finding without a CVE. |
| `Verdict` | One decision with its evidence. A new one is added; an old one is never changed. |
| `Rule` | A verdict for every finding that matches, tried in order. |
| `ApiToken` | Access for a program. Only a hash is stored. |

## Verdicts

`fix`, `false-positive`, `mitigated`, `not-reachable` or `accepted-risk`. Each needs evidence of at least 15 characters.
All but `fix` run out after 180 days unless another date is given.

- **Deadline:** `fix` on a critical finding is due one day after the verdict, on a high one seven days after.
- **Look again:** set when the version or code a verdict was about has changed, or when the verdict has run out.
- **Accepted risk:** on a high or critical finding it counts only when a signed-in person with the `risk:accept` permission gives it. From a token, a rule or an import it waits for approval and keeps a deadline.
- **Order:** severity, then public before home-only, then what runs before what only developers use.

## Signing in

A browser session, or `Authorization: Bearer tok_...`. A token has one or more scopes: `read`, `judge`, `import`.
Make and revoke tokens in Settings, Program Access.

## Endpoints

All under `/api/v1`.

| Call | What it does |
|---|---|
| `POST /import/register` | Takes a whole register file, version 1. The same file again changes nothing. Fields it doesn't know are kept. |
| `GET /issues` | The list, worst first. Filters: `app`, `severity`, `verdict`, `status`, `source`, `overdue`, `recheck`, `waiting`, `q`. |
| `GET /issues/:id` | One issue with its findings and history. |
| `POST /verdicts` | `{ issues or findings, verdict, why, ticket, expiresOn }` |
| `GET /summary` | Totals per verdict, severity and source. |
| `GET /export?format=csv` | All findings, as JSON or CSV. |
| `GET /rules`, `PUT /rules/:name`, `DELETE /rules/:name` | Verdicts for a whole class of findings. |
| `GET /assets`, `PATCH /assets/:id` | Which app something belongs to. |
| `GET /tokens`, `POST /tokens`, `DELETE /tokens/:id` | Access for programs. People only. |
| `GET /projects/:projectId/findings` | The findings of one project. |
| `POST /projects/:projectId/findings` | Adds a known CVE or GHSA by hand. |

An import never replaces a verdict that a person gave in the app. A verdict given by a token is replaced only by a later one in the file.

### A register file

```json
{
  "version": 1,
  "findings": [
    {
      "id": "abc123",
      "source": "osv",
      "target": "shop",
      "rule": "CVE-2030-0001",
      "severity": "HIGH",
      "title": "left-widget reads past the end of a crafted picture",
      "package": "left-widget",
      "watch": "1.2.0",
      "status": "open",
      "first_seen": "2030-01-02",
      "last_seen": "2030-01-09",
      "verdict": "not-reachable",
      "why": "The shop never opens pictures from visitors.",
      "decided_by": "Scanner agent",
      "decided_at": "2030-01-03",
      "judged_watch": "1.2.0"
    }
  ],
  "rules": []
}
```
