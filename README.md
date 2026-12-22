# Road to 4

Personal golf performance workspace. The first snapshot was verified December 18, 2026.

## Online dashboard

The public web version is published from the `docs/` folder of the Road to 4 GitHub repository. It includes the golf performance, round history, club and practice measurements, and public course information. Provider account and round IDs, sign-in details, original attachments, GPS records, private files and API credentials are excluded by an explicit export allowlist.

- [Open Road to 4](https://rcpunjabi.github.io/road-to-4/)
- [GitHub repository](https://github.com/rcpunjabi/road-to-4)

The public page shows the most recent verified source dates. Its underlying source files remain local. Publishing a new snapshot automatically triggers a GitHub Pages deployment.

## Open the dashboard

- Open `road-to-4.html` as a standalone interactive snapshot in a browser.
- For local file imports, course matching and approved API synchronization, run `npm start` from this folder and open <http://127.0.0.1:4174>.
- `npm run build` rebuilds the standalone HTML from the current data. No npm dependencies are required. Node.js 20 or newer is needed for the local service.
- `npm run build:web` generates the sanitized web snapshot locally.
- `npm run refresh:web` processes newly available compatible files in the local inbox, retrieves Arccos data if an approved OAuth connection exists, refreshes course matches when required, and pushes the allowed web files if their content changed. It verifies the dedicated Git remote and refuses to push an unrelated commit. The local source computer needs an authenticated GitHub CLI session during publication.

The device's Road to 4 refresh automation is scheduled weekly, on Mondays at 7:30 AM Central. The public site stays online independently. The scheduled data retrieval and publication use the private source computer, so its availability and GitHub authentication are required. A separate temporary watch checks the existing Arccos support ticket for a substantive reply.

## Data coverage

| Source | Verified baseline |
| --- | --- |
| Arccos | 45 rounds, 736 holes, 3,399 tracked shots, 14 clubs and current performance reports |
| GHIN | 7.8 linked USGA Handicap Index displayed in Arccos. Direct GHIN revision and score history are awaiting import. |
| TrackMan | 22 activity records, simulator handicap history, December 15 Combine and Tiburón scorecard, December 11 range details, November 13 Cabot Links scorecard, October 18 shot analysis |
| OpenGolf | 22 of 34 layouts matched, 21 usable scorecards and 12 layout matches awaiting verification |

The data lives in `data/dashboard.json` and `data/opengolf.json`. The form and smart-distance figures carry their own observation date. New round imports update the round-based scoring trend and history. The documented API provides traditional round statistics. Advanced dashboard statistics such as proprietary strokes gained may require refreshed reports if the approved API response excludes them.

## Import new data

Use **Data & sync** in the local dashboard or place compatible CSV/JSON files in `data/inbox`. The running service notices new files, imports them, rebuilds the dashboard and archives accepted files under `data/imported`. Invalid files stay in the inbox for correction.

```powershell
npm run import -- "C:\path\to\rounds.csv"
npm run import -- "C:\path\to\ghin-revisions.csv"
npm run import -- "C:\path\to\trackman.csv" --date=2026-12-19 --distance=yards --speed=mph
```

Supported header examples are displayed in Data & sync. For TrackMan CSVs, include a session date and explicit measuring units in the file or supply them through the import options. [TrackMan export instructions](https://support.trackmangolf.com/hc/en-us/articles/12985883274139-Shot-Analysis-How-To-Export-A-CSV-File-From-TPS).

If an export has no date or units in its headers, name it with the actual session date and units, such as `trackman-2026-12-19-yards-mph.csv`, before placing it in the inbox. The scheduled import uses explicit filename metadata only for missing fields.

The same file can be re-imported. Round IDs and TrackMan shot IDs are used when present. The fallback identities are based on the records or file fingerprint.

## After-round update

The API support mailbox listed on Arccos's registration page returned an undeliverable notice. Customer support then reported that personal API access and CSV round exports were unavailable through its member-support service. After receiving the official registration and API documentation links, support escalated the case to a Customer Experience Manager. On December 22, the data protection team requested an identity-verification form for a personal data export, which may be delivered as JSON or another structured format. The completed access and portability request was sent, and verification is pending. Recurring export and direct API access are still awaiting confirmation.

Once approved, configure the issued client details and the exact registered redirect URI in the local environment:

| Setting | Purpose |
| --- | --- |
| `ARCCOS_CLIENT_ID` | Approved OAuth application ID |
| `ARCCOS_CLIENT_SECRET` | Client secret if required by the approved application |
| `ARCCOS_REDIRECT_URI` | Registered redirect, for example `http://127.0.0.1:4174/oauth/arccos/callback` if permitted |
| `RD4_TOKEN_KEY` | Random 32-byte secret (hex or Base64) for encrypted local OAuth token storage |
| `ARCCOS_DISTANCE_UNIT` | Verified API club-distance units, `yards` or `meters`. Leave unset until confirmed. |
| `RD4_SYNC_MINUTES` | Polling interval after connection, default 15 minutes |
| `RD4_AUTO_SYNC` | Set to `0` to disable polling |
| `RD4_WEBHOOK_SECRET` | High-entropy path secret of at least 32 characters for an approved webhook |

Start the local service and connect Arccos in Data & sync. The recurring check runs while the service is open and holds a valid refreshable OAuth connection. The sync button and `npm run sync` perform an authorized manual check. The client must be approved and tested against the real account before automatic updates can be considered active.

For near-real-time notification, obtain approved HTTPS webhook registration and configure a dedicated endpoint that forwards **only** the configured webhook path to the local receiver. This application accepts Arccos completed-round, patch, delete and account-disconnect events, stores a pending event before acknowledgment and re-reads the official API. The receiver is currently private loopback. No internet-accessible endpoint has been configured. Confirm the approved provider's actual API response, token behavior and permitted data retention before activating the integration. [Arccos On-Course API](https://api.arccosgolf.com/swagger).

## GHIN and TrackMan data

GHIN remains the official handicap source. Direct third-party integration requires USGA approval through its applicable golfer product or data-services program. Golf associations can send official eRevision emails with the current index and may include scoring history. A member's handicap committee or association can also supply the scoring record. Import verified revisions and scores when they are available. [USGA access programs](https://vsga.org/knowledge/how-can-a-3rd-party-a), [eRevision example](https://nysga.org/join-the-nysga-about-your-membership), [scoring record export](https://help.wagolf.org/wa-golf/how-to-pull-scoring-record-history-for-members).

TrackMan automatically uploads eligible shot-analysis reports into the player's own cloud portal. Its current documentation states that customer API access is unavailable. The local inbox can process TrackMan shot CSV exports. Virtual-round and Combine summaries can be added from member-supplied reports. [Automatic report sharing](https://support.trackmangolf.com/hc/en-us/articles/41434874801819-Shot-Analysis-Automatic-Report-Sharing), [API availability](https://support.trackmangolf.com/hc/en-us/articles/46524227328411-Info-API-Requests), [CSV export](https://support.trackmangolf.com/hc/en-us/articles/12985883274139-Shot-Analysis-How-To-Export-A-CSV-File-From-TPS).

## Course scorecards

OpenGolf queries send public course names and locations within Ryan's approved lookup scope. Exact locations are used to validate future automatic matches where available. Check ambiguous venues or course combinations in Courses. Hole-level planning is based on nominal scorecard yardages and is supplemented by the actual lie and playing conditions.

Course data © OpenStreetMap contributors (ODbL 1.0) via [OpenGolfAPI](https://opengolfapi.org/attribution).

The private application is bound to localhost. The original dashboard data, imported files and local dashboard are excluded from Git. Only the sanitized web output is published. OAuth tokens are encrypted locally when configured.
