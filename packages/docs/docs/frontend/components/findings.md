# Frontend Documentation: Findings

| File | What it does |
|---|---|
| `pages/FindingsPage.jsx` | `/findings`: every finding, worst first, with a download. |
| `pages/IssuePage.jsx` | `/findings/:issueId`: where it is, the verdict and its evidence, the history, and the form to judge it. |
| `components/findings/IssueList.jsx` | The list with its filters. Filters live in the address, so going back keeps them. The Security tab of a project uses it too. |
| `components/findings/VerdictForm.jsx` | Gives a verdict. |
| `components/findings/LinkAssets.jsx` | Links repos, images and sites to an app. |
| `components/findings/SeverityBadge.jsx` | The coloured severity. |
| `components/findings/AddFindingModal.jsx` | Adds a known CVE by hand or many from a CSV file. |
| `components/settings/ProgramAccess.jsx` | Access tokens for programs. |
| `lib/register.js` | The words shown for verdicts and severities, and the text for deadlines. |
