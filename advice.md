# Advice text for the Code Trust Review dashboard

Edit freely. Each `## <ref>` section is shown under its question whenever the answer scores
below full marks (No or Partial; for reverse-scored questions, Yes or Partial). For questions the API cannot answer
(shown under "Worth discussing") the `why:` line under the heading is the neutral "why it matters" text (it never asserts a failure). The first docs.sonarsource.com link becomes the Documentation link.
Supported formatting: paragraphs, `-` bullets, **bold**, `code` and [links](https://docs.sonarsource.com).
After editing, re-run `python review.py --customer "<name>" --offline` to rebuild the dashboard.

# 1. Preliminary Questions

## 1.1 Version
why: The version decides which security fixes, rules and features are available, and how far the next upgrade has to travel.
Plan an upgrade to the current LTA or latest release. Releases outside the active window get no
security fixes and miss new rules, languages and AI features.

- Agree a target version and date, and test the upgrade on a staging copy first.
- From a pre-2025 version, upgrade through each intermediate LTA.

See: [Update guide](https://docs.sonarsource.com/sonarqube-server/server-update-and-maintenance/update/determine-path)

## 1.2 Adoption by developers
why: Value comes from the people who use the results. Knowing who is on the platform, and which teams are not, shows whether the tool reaches the engineering organisation.
Many accounts have not signed in recently, so adoption is narrower than the engineering organisation. Identify which teams are missing and why
(onboarding friction, no CI template, unsupported language) and agree a rollout plan with a named sponsor.

## 1.3 Project coverage
why: A project that is not analysed is a blind spot. Coverage tells you whether the results represent the whole estate or only part of it.
Few projects were analysed recently. Use DevOps platform import or a shared CI template so that new repositories are analysed by default,
and prioritise business-critical services first. If you know the repository count, add it to the assessment to compare against it.

See: [Analysing source code](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code)

## 1.4 CI automation
why: Analysis that runs in CI is repeatable and can gate changes. Manual scans depend on individuals and drift out of date.
Analysis is not consistently triggered from CI. Manual or ad-hoc scans go stale and cannot gate changes.

- Add the scan step to the shared pipeline template so every push to a monitored branch is analysed.
- Use a dedicated CI token rather than personal tokens.

See: [The analysis process in CI](https://docs.sonarsource.com/sonarqube-server/discovering/analysis-overview/process-steps)

## 1.5 DevOps platform integration
why: Binding to the DevOps platform is what puts results on pull requests and keeps permissions aligned, so it shapes the daily developer experience.
Configure the DevOps platform integration (Administration > Configuration > DevOps Platform Integrations)
and bind projects to their repositories. Binding is what enables pull request decoration, automatic
branch detection and permission sync.

See: [DevOps platform integration](https://docs.sonarsource.com/sonarqube-server/discovering/devops-platforms)

## 1.6 Pull request analysis
why: Pull requests are where developers can still fix issues cheaply. Whether results appear there decides how early problems are caught.
Pull requests are not analysed, or results are not visible where developers review code.

- Enable PR analysis in CI and bind the project so the Quality Gate status and issues appear in the PR.
- Community Build cannot analyse pull requests: it needs Developer Edition or above.

See: [Pull request analysis](https://docs.sonarsource.com/sonarqube-server/discovering/code-analysis/pull-request-analysis)

## 1.7 Gate enforcement
why: A quality gate only changes behaviour if something acts on it. How a red gate is handled shows whether the gate is a rule or a suggestion.
A failing Quality Gate does not stop anything today, so it is advisory only.

- Fail the pipeline with `sonar.qualitygate.wait=true`, or
- make the Sonar check a required status on protected branches so a red gate blocks the merge.

Start with New Code conditions only, so teams are not blocked by legacy debt.

See: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction)

## 1.8 Notifications
why: Results help only if they reach the people who can act on them. How notifications are routed decides how quickly a failure gets noticed.
Make sure a failed gate reaches the author and the owning team directly (PR decoration, a team channel through webhooks, or personal notifications)
rather than a shared mailbox nobody reads.

- Add a webhook to the team's chat tool so failed gates and new issues are visible where the team already works.
- Make sure projects are bound to the DevOps platform so results appear on the pull request.

See: [Webhooks](https://docs.sonarsource.com/sonarqube-server/discovering/integrations/webhooks)

## 1.9 Gate and profile ownership
why: Gates and profiles define the standard for every project. Knowing who owns them tells you who can change that standard and who is accountable for it.
Quality Gates and Quality Profiles need a clear owner. Restrict the Administer Quality Gates and
Administer Quality Profiles permissions to one small named group, and publish who that is and how
teams request a change.

## 1.10 IDE usage
why: Issues found in the IDE are the cheapest to fix. IDE usage shows how much feedback reaches developers before code is committed.
Few developers use SonarQube for IDE in Connected Mode, so issues are found late in CI.
Promote the extension, share the connection settings, and include it in developer onboarding.

See: [Connected Mode](https://docs.sonarsource.com/sonarqube-server/user-guide/connected-mode)

## 1.11 Reporting audience
why: Who reads the results decides whether they influence planning and risk decisions or stay within the developer team.
Reporting does not seem to reach beyond developers. Introduce the relevant views to engineering leadership, QA and security:
portfolios, PDF reports, and security reports.

See: [Portfolios](https://docs.sonarsource.com/sonarqube-server/user-guide/viewing-reports/portfolios)

## 1.12 Other tools
why: Other analysis and security tools may overlap with Sonar or cover gaps it does not. A short inventory helps avoid duplicate effort and blind spots.
Capture the other security and analysis tools in use. Overlapping tools are a consolidation opportunity, and gaps (SCA, secrets, IaC) are worth closing.
Tools that report into Sonar as external issues are visible to the dashboard; tools that run on their own are not.

## 1.13 Primary language
why: The main language determines which analyzers, rules and edition features matter most for this team.
Confirm the primary language is fully supported in the customer's edition and that its Quality
Profile is the one receiving the most attention.

# 2. Administration

## 2.1 Forced authentication
why: This setting decides whether source code and findings are visible to anyone who can reach the server, or only to signed-in users.
Turn on **Force user authentication** (Administration > Configuration > Security). With it off,
anyone who can reach the server can browse projects and source code without signing in.

## 2.2 Global permissions through groups
why: How global permissions are granted affects how easily access can be reviewed and withdrawn when people change roles or leave.
Global permissions are granted to individual users. Move them to groups, so access follows team
membership and leavers lose access automatically. Document the reason for each group's permissions.

## 2.3 Sensitive permissions
why: Powerful permissions can change settings, gates and analysis results for everyone. Knowing who holds them is a basic governance question.
Tighten who holds the powerful permissions.

- **Administer System**: a handful of platform owners only.
- **Administer Quality Gates / Profiles**: the governance group only, never `sonar-users` or Anyone.
- **Execute Analysis**: CI service accounts, not every user. Remove it from `sonar-users` once pipelines use a dedicated token.

## 2.4 Permission templates
why: Permission templates decide how access is set up for new projects, which determines whether administration scales or stays manual.
Define permission templates, with project key patterns, so new projects get the right team
permissions automatically instead of being configured one at a time.

## 2.5 User and group sync
why: How users and groups are provisioned decides how much manual administration is needed and how quickly access follows organisational change.
Users and groups are managed by hand. Enable automatic provisioning from GitHub (or GitLab / SCIM)
so users, groups and project permissions mirror the DevOps platform and stay current without admin effort.

## 2.6 Project key convention
why: A consistent key convention makes projects easy to find and lets templates and portfolios select them automatically.
Project keys are inconsistent. Agree a convention such as `<org>_<repo>` (what DevOps import
generates), apply it to new projects, and rename outliers when convenient. A predictable key is
what makes permission templates and portfolio pattern matching work.

## 2.7 Third-party plugins
why: Third-party plugins are not supported by Sonar and can affect upgrades, so it is useful to know which ones are installed and why.
List every third-party plugin with its purpose. Plugins are unsupported by Sonar, can block upgrades,
and are not available on SonarQube Cloud.

See: [Installing plugins](https://docs.sonarsource.com/sonarqube-server/server-installation/plugins)

## 2.8 Plugin ownership
why: An owner for each plugin means someone decides when to update or retire it, which keeps upgrades from being blocked unexpectedly.
Every third-party plugin should have a named owner and a reason to exist. Plugins are unsupported by Sonar and can block upgrades,
so agree who decides when to update or remove each one.

## 2.9 Plugin value
why: Each plugin carries maintenance cost. Whether it is still used, or replaced by built-in capability, decides if it is worth keeping.
A plugin with no active rule in any quality profile in use adds nothing but upgrade risk: remove it. For the others, check each against built-in capabilities
first: many needs (branch analysis, extra languages, auth) are covered natively in current editions.

See: [Installing plugins](https://docs.sonarsource.com/sonarqube-server/server-installation/plugins)

# 3. Quality Gates

## 3.1 Default gate
why: The default gate is what every new project gets unless someone chooses otherwise, so it sets the baseline standard.
The default gate is a custom gate that does not keep the Sonar way conditions. Make Sonar way the
default, or a gate that extends it, so every new project starts with Clean as You Code standards.

See: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates)

## 3.2 Custom gates extend Sonar way
why: Gates that build on Sonar way keep its New Code conditions and stay aligned with Sonar's recommended approach as it evolves.
Rebuild custom gates as copies of Sonar way with extra conditions added, rather than from scratch,
so the New Code conditions are never lost.

## 3.3 New Code conditions
why: Conditions on new code let teams keep their changes clean without being blocked by legacy debt.
Gates in use rely on overall-code conditions. Move the gate to New Code conditions: teams can always
keep new code clean, while overall conditions fail for legacy reasons and get ignored.

## 3.4 Meaningful conditions
why: A condition only helps if it can fail for a real reason. It is worth checking that each one reflects an actual standard.
Remove placeholder conditions that can never fail (0% coverage, 0% hotspots reviewed, 100% duplication)
and make security at least as strict as reliability. A condition that never fails gives false assurance.

## 3.5 Gates too strict
why: How often gates fail shows whether they are calibrated to a standard teams can meet, which affects whether anyone trusts them.
Most projects fail their gate, so a red gate has become normal. Look at which conditions fail most
often, relax or remove overall-code conditions, and aim for a gate that a team doing the right thing passes.

## 3.6 Too many custom gates
why: The number of gates shows how deliberate the quality policy is. Many variants are harder to keep consistent and explain.
Consolidate to a small deliberate set, for example one standard gate and one stricter gate for
critical applications. Every extra gate is another definition to keep consistent.

## 3.7 Unused gates
why: Unused gates add noise and can be assigned by mistake, so it helps to know whether any are left over.
Delete the gates no project uses. They add confusion and tend to be picked up by mistake.

## 3.8 Control of gate definitions
why: Whoever can edit a gate can change the standard for every project that uses it, so control of the definitions is a governance question.
Limit who can edit gates to the owning group and agree a lightweight review for changes, so
standards are not weakened quietly to get a release out.

## 3.9 Levels of gates
why: Different projects carry different risk. Whether the gates reflect that, and by a clear rule, shows how deliberate the approach is.
Most organisations benefit from two or three documented levels (for example standard, strict for critical services, relaxed for legacy code) with a clear rule
for which projects use which. One gate for everything is simple but cannot reflect different risk; many ad-hoc gates are hard to govern.

See: [Quality gates](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates)

# 4. Quality Profiles

## 4.1 Copied profiles
why: A profile copied from Sonar way stops receiving new rules, so it affects how current the analysis is.
Profiles were copied from Sonar way rather than extended, so they stopped receiving new rules at the
moment they were copied.

- Replace each copy with a profile that **extends** Sonar way, then re-apply the deliberate changes.
- Review the missing rules: they are usually unintentional.
- Put a profile review on the calendar after each upgrade.

See: [Quality profiles](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-profiles/introduction)

## 4.2 Number of profiles
why: The number of profiles shows how consistent the rule set is across teams and how much there is to maintain.
Remove unused profiles and consolidate near-duplicates. Aim for one profile per language, plus
exceptions only where there is a documented reason.

## 4.3 Profile hierarchy
why: A hierarchy lets a rule change be made once and flow down, which keeps profiles consistent and cheap to maintain.
Where several profiles exist for a language, organise them as a parent profile with children that
inherit from it, so a rule change is made once and flows down.

# 5. Projects

## 5.1 Stale projects
why: Projects that are no longer analysed dilute reports and, if retired, use licence capacity for no benefit.
Many projects have not been analysed in over four weeks. For each one decide: still active (fix the
pipeline), or retired (delete it to free licence LOC and remove noise from reporting).

## 5.2 Recency of analysis
why: How recent the latest analysis is shows whether analysis is part of everyday delivery.
The most recent analysis is old, which suggests analysis is not part of everyday delivery. See 1.4.

## 5.3 Large projects and performance
why: Analysis time affects how often teams are willing to analyse, so performance on the largest projects matters for adoption.
Analysis of the largest projects is slow. Review exclusions (generated code, vendored libraries,
test data), scanner memory and CI caching, and consider splitting a monorepo into separate projects.

## 5.4 New Code definition
why: The New Code definition decides what counts as new code, and therefore what a gate holds teams to.
The New Code definition does not match how the team ships.

- **Previous version** only works if the version changes at each release.
- Otherwise use **Reference branch** for feature-branch workflows, or **Number of days** matched to the sprint (for example 30).
- A very large New Code period makes the gate behave like an overall-code gate.

See: [New Code](https://docs.sonarsource.com/sonarqube-server/project-administration/adjusting-analysis/configuring-new-code-calculation)

## 5.5 Branch analysis
why: Analysing more than the main branch finds issues before they reach it. It also affects which edition features are needed.
Only the main branch is analysed. Analyse long-lived and release branches too (commercial editions),
so issues are found before merging.

## 5.6 Analysis frequency and versioning
why: Regular analysis with meaningful versions makes trends, the Activity history and the New Code period reliable.
Analysis is irregular or the project version never changes. Analyse on every push, and pass the real
release version with `sonar.projectVersion` so the Activity tab and New Code definition are meaningful.

## 5.7 Project permissions
why: How project access is granted decides how easy it is to review who can see and change each project.
Project permissions are granted to individual users. Grant them to groups that match team ownership,
ideally through a permission template or DevOps platform sync.

See: [Project permissions](https://docs.sonarsource.com/sonarqube-server/project-administration/setting-project-permissions)

## 5.8 Project-level gate overrides
why: Projects that deviate from the default gate may have good reasons. Knowing the reasons shows whether the standard is applied consistently.
Some projects use their own gate instead of the default. Check each override is justified and
documented; unexplained overrides are usually a way around a failing gate.

# 6. Reporting

## 6.1 Portfolios and Applications
why: Portfolios and Applications give leadership an aggregated view. Whether they exist and who maintains them shows who the reporting is for.
Portfolios or Applications are not used, or have no clear owner. Set up portfolios that mirror the
organisation (business unit, product, team) and name who maintains them and who reads them.

See: [Managing portfolios](https://docs.sonarsource.com/sonarqube-server/project-administration/managing-portfolios)

## 6.2 Portfolio selection
why: How portfolios are populated decides whether they stay accurate as projects are added and retired.
Portfolios are populated by hand, so they drift out of date. Switch to regular-expression or tag
selection so new projects join the right portfolio automatically. This depends on a consistent
project key convention (2.6).

## 6.3 Other reporting
why: Stakeholders often want the data in tools they already use. How results leave Sonar shows whether they reach those people.
Results do not leave the Sonar UI. If stakeholders need data elsewhere, use the Web API or webhooks to feed existing dashboards rather than manual exports.

See: [Web API](https://docs.sonarsource.com/sonarqube-server/extension-guide/web-api)

## 6.4 Use of reports
why: Reports only influence decisions if someone reads them on a schedule. The cadence and audience show whether they do.
Portfolios and applications exist but are not refreshed regularly, so they cannot drive decisions. Check that member projects are analysed often,
then agree a regular review (for example monthly) with a named audience and two or three metrics that matter to them.

See: [Managing portfolios](https://docs.sonarsource.com/sonarqube-server/project-administration/managing-portfolios)

# 7. AI usage

## 7.1 AI in the process
why: AI-assisted development changes how much code is produced and how it is reviewed. Where it is used tells you where verification matters most.
Nothing in the configuration shows AI-assisted development yet, though adoption usually grows quickly. Ask which assistants teams use today.
AI-generated code needs the same verification as human code, so it helps to plan where Sonar sits in that workflow.

See: [AI Code Assurance](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/ai-code-assurance/monitor-projects-with-ai-code)

## 7.2 Which AI
why: An inventory of AI tools shows how much code they generate and which workflows need verification.
Ask which AI tools are in use (assistants, agents, review bots). An inventory matters because each tool changes how much code is generated and how it should be verified.

## 7.3 How AI is used
why: The way AI is used, from autocomplete to agents, changes where in the workflow code should be checked.
Autocomplete, agentic coding, review and remediation each change where Sonar should sit in the workflow, from the IDE to the pull request to the pipeline.

## 7.4 AI initiatives
why: Planned AI programmes are the best moment to build verification in, before working habits are set.
If an AI programme is planned, bring in how Sonar verifies AI-generated code early. It is much easier to add a verification step before habits form than afterwards.

## 7.5 Awareness of Sonar AI features
why: Sonar offers features for AI-generated code. Knowing whether the team is aware of them shows what could be adopted.
No Sonar AI feature is switched on. Review AI Code Assurance (labelling projects that contain AI code and applying a stricter gate), AI CodeFix, the SonarQube MCP Server and the agent features.

See: [Enable AI CodeFix](https://docs.sonarsource.com/sonarqube-server/project-administration/ai-features/enable-ai-codefix)

## 7.6 Walkthrough
why: A short session on the team's own AI use case is a practical way to judge whether these features fit.
A short session focused on the team's own AI use case is the quickest way to see whether these features fit.

# 8. Advanced Security

## 8.1 Awareness of SCA
why: Dependency risk is a major source of vulnerabilities. Awareness of software composition analysis shows whether it is being addressed.
Advanced Security (software composition analysis) is not enabled. It covers vulnerable dependencies, licence risk and SBOMs in the same workflow as code analysis.
Worth asking whether anyone is looking at dependency risk today.

See: [Advanced Security](https://docs.sonarsource.com/sonarqube-server/advanced-security/introduction)

## 8.2 Open source security initiatives
why: Initiatives such as audits, customer requirements or regulation usually drive and fund security work, so they shape priorities.
Ask what drives dependency risk decisions today and whether an audit, customer requirement or regulation is coming. Those are usually what funds the work.

## 8.3 Security ownership
why: The people who decide on security findings are the audience for security results and approvals of related gate changes.
Knowing who decides on security findings tells you who should see Sonar's security results, and who can approve changes to security-related gate conditions.

## 8.4 SCA walkthrough
why: Trying software composition analysis on a real project is the clearest way to judge its value.
Trying SCA on one of the team's own projects is more convincing than a presentation.

## 8.5 Current SCA tooling
why: The tools checking dependencies today show where there is overlap to consolidate and where there are gaps.
Ask which tools check dependencies today. Overlap is a consolidation opportunity; a gap means vulnerable dependencies may go unnoticed.

## 8.6 Use of SCA tooling
why: A tool whose findings are not acted on gives little protection, so how its results are used matters as much as having it.
An SCA tool whose findings are not acted on gives little protection. Consider bringing dependency risk into the same quality gate and pull request flow as code issues.

