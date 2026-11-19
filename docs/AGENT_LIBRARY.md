# Agency Agents library

All **283** source profiles at revision
`8ae6164602c95ca78828b148b9052460ee426885` are available locally in Zarduk.
Source: [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents).
The MIT license and source hashes are retained with each version. The clone is at
`data/agency-agents/source`; no upstream installation/conversion scripts were run.

Open **Agents → Available agents**, or **Studio World → Agent library**. Search by
name/specialty, filter by category, and use pagination to browse the whole catalog.
Preview reads the local stored profile, so the imported library works offline.

Choose a destination room and click **Add to room**, or drag a card onto a room
label. Each placement creates a separate stable instance with the room's workspace
and configured access policy. Project tools rooms enable the room's existing
coding/terminal/web access; restricted rooms retain their restricted policy. It starts no task.
Configure its model, executor and any authorized edit scope in the agent inspector.

| Category           | Profiles | Used for                                        |
| ------------------ | -------: | ----------------------------------------------- |
| Academic           |        6 | Research methods, teaching, academic writing    |
| Design             |       10 | Interfaces, experience, identity, accessibility |
| Engineering        |       66 | Software, architecture, infrastructure, tooling |
| Finance            |        5 | Financial analysis, reporting, planning         |
| Game Development   |       21 | Optional game/engine instruction profiles       |
| GIS                |       13 | Maps, geospatial data, spatial analysis         |
| Healthcare         |        3 | Healthcare workflows and documentation          |
| Marketing          |       37 | Content, brand, audiences, growth               |
| Paid Media         |        7 | Campaigns, targeting, performance               |
| Product            |        6 | Strategy, discovery, prioritization             |
| Project Management |        7 | Planning, coordination, delivery                |
| Research           |        1 | Investigation and evidence synthesis            |
| Sales              |        9 | Accounts, outreach, sales enablement            |
| Security           |       12 | Defensive reviews and threat analysis           |
| Spatial Computing  |        6 | XR and immersive/spatial interfaces             |
| Specialized        |       59 | Specialist and industry workflows               |
| Support            |        6 | Support, documentation, operations              |
| Testing            |        9 | QA, performance and test strategy               |

Profiles are instructions, not installed capabilities. Tool, filesystem, network,
cloud and production access are configured separately. Optional game profiles do
not install or enable an engine. Six profiles had credential-like examples redacted;
two had invisible control characters removed. Those eight profiles show import
notes, while the original content hash and full attribution remain intact.

The ten active built-in team slots were upgraded to full Agency profiles on
17 November 2026. Both managers use Project Shepherd and retain their coordinator
identity; other slots use matching engineering/security profiles. Replacement
creates per-instance versions, retains separately assigned skills, retires unused
built-in templates and preserves historical assignments. It does not change tool
permissions or provider/model settings. The selected-project runtime note clarifies
that profile examples and success targets are not installed capabilities or results.

Verification: [profile mapping](v3/evidence/agent-profile-upgrade/applied.json),
[live registry checks](v3/evidence/agent-profile-upgrade/registry-verification.json).

Expand **Agency source & updates** to refresh the upstream catalog or import a new
pinned revision. Bulk import uses four bounded fetches, records progress/failures,
and survives UI navigation. Interrupted imports require explicit retry; existing
versions are reused. Updates preserve older versions and customized instances,
while the drawer shows current versions instead of duplicating every old revision.

Evidence: [import report](v3/evidence/agency-library/import-job.json),
[configuration export/preview](v3/evidence/agency-library/export-preview.json),
[browser tests](v3/evidence/agency-library/browser.log).
