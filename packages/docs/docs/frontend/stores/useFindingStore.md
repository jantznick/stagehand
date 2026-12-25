# Store: `useFindingStore`

*   **File:** `packages/web/src/stores/useFindingStore.js`
*   **Purpose:** Adds findings by hand, from a CSV file or from a connected tool. The lists read `/api/v1/issues` themselves.

## State

*   `version`: Goes up when findings were added, so open lists load again.
*   `isLoading`, `isSearching`, `isCreating`, `isUploading`, each with its own error.
*   `searchResults`: Known vulnerabilities that match a search.
*   `jobStatus`, `jobErrorFile`: How the last CSV upload went.

## Actions

*   `syncFindings(integrationId, projectIds)`: Starts a sync with a connected tool.
*   `searchVulnerabilities(query)`, `lookupExternalVulnerability(id)`, `clearSearch()`: Find a known CVE or GHSA.
*   `createFinding(projectId, findingData)`: Adds one finding.
*   `bulkUploadFindings(projectId, file)`: Uploads a CSV file and follows its progress.
