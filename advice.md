# Advice text for the Platform Assessment dashboard

Edit freely. Each `## <ref>` section is shown under its question whenever the answer scores
below full marks (No or Partial; for reverse-scored questions, Yes or Partial).
Supported formatting: paragraphs, `-` bullets, **bold**, `code` and [links](https://docs.sonarsource.com).
After editing, re-run `python review.py --customer "<name>" --offline` to rebuild the dashboard.

# 1. Preliminary Questions

## 1.1 Version
Plan an upgrade to the current LTA or latest release. Releases outside the active window get no
security fixes and miss new rules, languages and AI features.

- Agree a target version and date, and test the upgrade on a staging copy first.
- From a pre-2025 version, upgrade through each intermediate LTA.

## 1.2 Adoption by developers
Adoption is narrower than the engineering organisation. Identify which teams are missing and why
(onboarding friction, no CI template, unsupported language) and agree a rollout plan with a named sponsor.

## 1.3 Project coverage
A large share of repositories is not analysed. Use DevOps platform import or a shared CI template
so that new repositories are analysed by default, and prioritise business-critical services first.

## 1.4 CI automation
Analysis is not consistently triggered from CI. Manual or ad-hoc scans go stale and cannot gate changes.

- Add the scan step to the shared pipeline template so every push to a monitored branch is analysed.
- Use a dedicated CI token rather than personal tokens.

## 1.5 DevOps platform integration
Configure the DevOps platform integration (Administration > Configuration > DevOps Platform Integrations)
and bind projects to their repositories. Binding is what enables pull request decoration, automatic
branch detection and permission sync.

## 1.6 Pull request analysis
Pull requests are not analysed, or results are not visible where developers review code.

- Enable PR analysis in CI and bind the project so the Quality Gate status and issues appear in the PR.
- Community Build cannot analyse pull requests: it needs Developer Edition or above.

## 1.7 Gate enforcement
A failing Quality Gate does not stop anything today, so it is advisory only.

- Fail the pipeline with `sonar.qualitygate.wait=true`, or
- make the Sonar check a required status on protected branches so a red gate blocks the merge.

Start with New Code conditions only, so teams are not blocked by legacy debt.

## 1.8 Notifications
Make sure a failed gate reaches the author and the owning team directly (PR decoration, a team
channel through webhooks, or personal notifications) rather than a shared mailbox nobody reads.

## 1.9 Gate and profile ownership
Quality Gates and Quality Profiles need a clear owner. Restrict the Administer Quality Gates and
Administer Quality Profiles permissions to one small named group, and publish who that is and how
teams request a change.

## 1.10 IDE usage
Few developers use SonarQube for IDE in Connected Mode, so issues are found late in CI.
Promote the extension, share the connection settings, and include it in developer onboarding.

## 1.11 Reporting audience
Reporting is only used by developers. Introduce the relevant views to engineering leadership,
QA and security: portfolios, PDF reports, and security reports.

## 1.12 Other tools
Capture the other security and analysis tools in use. Overlapping tools are a consolidation
opportunity, and gaps (SCA, secrets, IaC) are worth closing.

## 1.13 Primary language
Confirm the primary language is fully supported in the customer's edition and that its Quality
Profile is the one receiving the most attention.

# 2. Administration

## 2.1 Forced authentication
Turn on **Force user authentication** (Administration > Configuration > Security). With it off,
anyone who can reach the server can browse projects and source code without signing in.

## 2.2 Global permissions through groups
Global permissions are granted to individual users. Move them to groups, so access follows team
membership and leavers lose access automatically. Document the reason for each group's permissions.

## 2.3 Sensitive permissions
Tighten who holds the powerful permissions.

- **Administer System**: a handful of platform owners only.
- **Administer Quality Gates / Profiles**: the governance group only, never `sonar-users` or Anyone.
- **Execute Analysis**: CI service accounts, not every user. Remove it from `sonar-users` once pipelines use a dedicated token.

## 2.4 Permission templates
Define permission templates, with project key patterns, so new projects get the right team
permissions automatically instead of being configured one at a time.

## 2.5 User and group sync
Users and groups are managed by hand. Enable automatic provisioning from GitHub (or GitLab / SCIM)
so users, groups and project permissions mirror the DevOps platform and stay current without admin effort.

## 2.6 Project key convention
Project keys are inconsistent. Agree a convention such as `<org>_<repo>` (what DevOps import
generates), apply it to new projects, and rename outliers when convenient. A predictable key is
what makes permission templates and portfolio pattern matching work.

## 2.7 Third-party plugins
List every third-party plugin with its purpose. Plugins are unsupported by Sonar, can block upgrades,
and are not available on SonarQube Cloud.

## 2.8 Plugin ownership
Nobody could say who installed the plugins or why. Assign an owner to each one, or remove it.

## 2.9 Plugin value
Remove plugins that do not add clear value. Check each one against built-in capabilities first:
many needs (branch analysis, extra languages, auth) are covered natively in current editions.

# 3. Quality Gates

## 3.1 Default gate
The default gate is a custom gate that does not keep the Sonar way conditions. Make Sonar way the
default, or a gate that extends it, so every new project starts with Clean as You Code standards.

## 3.2 Custom gates extend Sonar way
Rebuild custom gates as copies of Sonar way with extra conditions added, rather than from scratch,
so the New Code conditions are never lost.

## 3.3 New Code conditions
Gates in use rely on overall-code conditions. Move the gate to New Code conditions: teams can always
keep new code clean, while overall conditions fail for legacy reasons and get ignored.

## 3.4 Meaningful conditions
Remove placeholder conditions that can never fail (0% coverage, 0% hotspots reviewed, 100% duplication)
and make security at least as strict as reliability. A condition that never fails gives false assurance.

## 3.5 Gates too strict
Most projects fail their gate, so a red gate has become normal. Look at which conditions fail most
often, relax or remove overall-code conditions, and aim for a gate that a team doing the right thing passes.

## 3.6 Too many custom gates
Consolidate to a small deliberate set, for example one standard gate and one stricter gate for
critical applications. Every extra gate is another definition to keep consistent.

## 3.7 Unused gates
Delete the gates no project uses. They add confusion and tend to be picked up by mistake.

## 3.8 Control of gate definitions
Limit who can edit gates to the owning group and agree a lightweight review for changes, so
standards are not weakened quietly to get a release out.

## 3.9 Levels of gates
If more than one gate is needed, define them as documented levels with a clear rule for which
projects use which, rather than ad-hoc gates per team.

# 4. Quality Profiles

## 4.1 Copied profiles
Profiles were copied from Sonar way rather than extended, so they stopped receiving new rules at the
moment they were copied.

- Replace each copy with a profile that **extends** Sonar way, then re-apply the deliberate changes.
- Review the missing rules: they are usually unintentional.
- Put a profile review on the calendar after each upgrade.

## 4.2 Number of profiles
Remove unused profiles and consolidate near-duplicates. Aim for one profile per language, plus
exceptions only where there is a documented reason.

## 4.3 Profile hierarchy
Where several profiles exist for a language, organise them as a parent profile with children that
inherit from it, so a rule change is made once and flows down.

# 5. Projects

## 5.1 Stale projects
Many projects have not been analysed in over four weeks. For each one decide: still active (fix the
pipeline), or retired (delete it to free licence LOC and remove noise from reporting).

## 5.2 Recency of analysis
The most recent analysis is old, which suggests analysis is not part of everyday delivery. See 1.4.

## 5.3 Large projects and performance
Analysis of the largest projects is slow. Review exclusions (generated code, vendored libraries,
test data), scanner memory and CI caching, and consider splitting a monorepo into separate projects.

## 5.4 New Code definition
The New Code definition does not match how the team ships.

- **Previous version** only works if the version changes at each release.
- Otherwise use **Reference branch** for feature-branch workflows, or **Number of days** matched to the sprint (for example 30).
- A very large New Code period makes the gate behave like an overall-code gate.

## 5.5 Branch analysis
Only the main branch is analysed. Analyse long-lived and release branches too (commercial editions),
so issues are found before merging.

## 5.6 Analysis frequency and versioning
Analysis is irregular or the project version never changes. Analyse on every push, and pass the real
release version with `sonar.projectVersion` so the Activity tab and New Code definition are meaningful.

## 5.7 Project permissions
Project permissions are granted to individual users. Grant them to groups that match team ownership,
ideally through a permission template or DevOps platform sync.

## 5.8 Project-level gate overrides
Some projects use their own gate instead of the default. Check each override is justified and
documented; unexplained overrides are usually a way around a failing gate.

# 6. Reporting

## 6.1 Portfolios and Applications
Portfolios or Applications are not used, or have no clear owner. Set up portfolios that mirror the
organisation (business unit, product, team) and name who maintains them and who reads them.

## 6.2 Portfolio selection
Portfolios are populated by hand, so they drift out of date. Switch to regular-expression or tag
selection so new projects join the right portfolio automatically. This depends on a consistent
project key convention (2.6).

## 6.3 Other reporting
There is no reporting beyond the Sonar UI. If stakeholders need data elsewhere, use the Web API or
webhooks to feed existing dashboards rather than manual exports.

## 6.4 Use of reports
Reports exist but do not drive decisions. Agree a regular review (for example monthly) with a
named audience and two or three metrics that matter to them.

# 7. AI usage

## 7.1 AI in the process
No AI assistants are in use yet. Note it and revisit: this usually changes within months.

## 7.2 Which AI
The AI tools in use are not known centrally. Suggest an inventory, since AI-generated code needs
the same verification as human code.

## 7.3 How AI is used
How AI is used is not understood. Clarify whether it is autocomplete, agentic coding, review or
remediation: each one changes where Sonar should sit in the workflow.

## 7.4 AI initiatives
There is no funded AI initiative. Share how Sonar verifies AI-generated code so that it is part of
the plan when one starts.

## 7.5 Awareness of Sonar AI features
The team is not aware of SonarQube's AI features. Review AI Code Assurance, AI CodeFix, the
SonarQube MCP Server and the agent features.

## 7.6 Walkthrough
No walkthrough planned. A short session focused on the team's AI use case is a good next step.

# 8. Advanced Security

## 8.1 Awareness of SCA
The team is not aware of SonarQube's SCA features. They cover: vulnerable dependencies,
licence risk and SBOMs, in the same workflow as code analysis.

## 8.2 Open source security initiatives
There is no initiative to bring open source security into the dev workflow. Ask what drives
dependency risk decisions today and whether an audit or regulation is coming.

## 8.3 Security ownership
The team responsible for security decisions is not identified. Find the owner and bring them into
the next conversation.

## 8.4 SCA walkthrough
No SCA walkthrough planned. Try it on one of the team's own projects.

## 8.5 Current SCA tooling
No SCA tool is in use, so vulnerable dependencies go unnoticed. Consider adding SCA to the analysis workflow.

## 8.6 Use of SCA tooling
An SCA tool exists but its findings are not acted on in the dev workflow. Discuss consolidating
it into the Quality Gate so dependency risk blocks a merge the same way code issues do.
