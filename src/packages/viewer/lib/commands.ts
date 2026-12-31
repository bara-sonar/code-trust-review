// The commands for what was chosen on the opening screen. Pure. The token is never part of one: the script asks for
// it at a hidden prompt, or reads it from the SONAR_TOKEN a secret store sets.

export type Choices = { product: "server" | "cloud"; region: "eu" | "us"; address: string; org: string; os: "unix" | "windows" };
/** shell: POSIX shell, to be pasted or saved as it is. */
export type Block = { id: string; title: string; code: string; shell?: true };
export type Method = { id: "quick" | "verify" | "unattended"; title: string; notes: string[]; blocks: Block[] };
export type Guide = { problem: string } | { tokenPage: string; methods: Method[] };

const RELEASE = "https://github.com/bara-sonar/code-trust-review/releases/latest/download";
const DATA = "code-trust-review-data.json";
const TLS = "[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12";

export const detectOs = (userAgent: string): Choices["os"] => (/windows/i.test(userAgent) ? "windows" : "unix");

// Only characters that no shell reads as more than text: the value goes into a command a person pastes.
const ADDRESS = /^(https?:\/\/)?(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9_][A-Za-z0-9_.-]*)(:\d{1,5})?(\/[A-Za-z0-9_.~%/-]*)?$/;
const ORG = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;

/** The value as a word of a POSIX shell. */
const word = (value: string) => (/^[A-Za-z0-9_.:/-]+$/.test(value) ? value : `'${value}'`);

/** Where the scripts should look: as arguments, as environment variables, and the page to create a token on. */
type Target = { sh: string; ps: string; shEnv: string[]; psEnv: string[]; tokenPage: string };

function server(typed: string): Target | string {
  const address = typed.trim().replace(/\/+$/, "");
  if (!address) return "Enter the address of your SonarQube to see the command.";
  if (!ADDRESS.test(address)) {
    return "Enter only the address of the SonarQube home page, for example sonarqube.example.com or https://ci.example.com/sonarqube.";
  }
  return { sh: word(address), ps: `-Url '${address}'`, shEnv: [`export SONAR_URL=${word(address)}`], psEnv: [`$env:SONAR_URL = '${address}'`],
    tokenPage: `${address.includes("://") ? "" : "https://"}${address}/account/security` };
}

function cloud(typed: string, region: Choices["region"]): Target | string {
  const org = typed.trim();
  if (!org) return "Enter your organization key to see the command.";
  if (!ORG.test(org)) return "That is not an organization key: it holds letters, digits, dots, dashes and underscores.";
  const us = region === "us";
  return { sh: `--cloud ${org}${us ? " --region us" : ""}`, ps: `-Org '${org}'${us ? " -Region us" : ""}`,
    shEnv: [`export SONAR_ORG=${org}`, `export SONAR_REGION=${region}`], psEnv: [`$env:SONAR_ORG = '${org}'`, `$env:SONAR_REGION = '${region}'`],
    tokenPage: `https://${us ? "sonarqube.us" : "sonarcloud.io"}/account/security` };
}

const block = (id: string, title: string, lines: string[], shell?: true): Block => ({ id, title, code: lines.join("\n"), shell });

function quick({ os }: Choices, target: Target): Method {
  const windows = os === "windows";
  const code = windows
    ? `$f = "$env:TEMP\\collect.ps1"; ${TLS}; Invoke-WebRequest -UseBasicParsing ${RELEASE}/collect.ps1 -OutFile $f; ` +
      `if ($?) { powershell -ExecutionPolicy Bypass -File $f ${target.ps} }`
    : `curl -fsSL ${RELEASE}/collect.sh | bash -s -- ${target.sh}`;
  return { id: "quick", title: "Quick", blocks: [block("quick", windows ? "Paste into PowerShell" : "Paste into a terminal", [code], windows ? undefined : true)],
    notes: ["Run it on a computer that can open your SonarQube, in a folder you can write to. Paste your token at the hidden prompt: nothing shows.",
      `It writes ${DATA} in that folder.`,
      ...(windows ? ["It saves the script to a file and runs that file, instead of piping it into PowerShell: some EDR tools flag code run straight from the network, and you can read a file."] : [])] };
}

function verify({ os }: Choices, target: Target): Method {
  const blocks = os === "windows"
    ? [
      block("download", "1. Download the script and its checksum, and verify", [`$r = '${RELEASE}'`, TLS,
        `Invoke-WebRequest -UseBasicParsing "$r/collect.ps1" -OutFile collect.ps1`, `Invoke-WebRequest -UseBasicParsing "$r/SHA256SUMS" -OutFile SHA256SUMS`,
        `(Get-FileHash collect.ps1).Hash -eq ((Select-String -Path SHA256SUMS -Pattern ' collect\\.ps1$').Line -split ' ')[0]`]),
      block("read", "2. It must print True. Read the script", ["notepad collect.ps1"]),
      block("run", "3. Run it", [`powershell -ExecutionPolicy Bypass -File .\\collect.ps1 ${target.ps}`]),
    ]
    : [
      block("download", "1. Download the script and its checksum, and verify", [`curl -fsSLO ${RELEASE}/collect.sh`, `curl -fsSLO ${RELEASE}/SHA256SUMS`,
        "shasum -a 256 -c SHA256SUMS --ignore-missing"], true),
      block("read", "2. It must say collect.sh: OK. Read the script", ["less collect.sh"], true),
      block("run", "3. Run it (no chmod needed)", [`bash collect.sh ${target.sh}`], true),
    ];
  return { id: "verify", title: "Download, verify, run", blocks,
    notes: ["For when you, or your security team, want to read the script first. It is one plain text file and only sends GET requests to your SonarQube."] };
}

/** The lines every pipeline runs: download, verify, collect. A failing line stops the job. */
const job = (target: Target) => ["set -e", `r=${RELEASE}`, `curl -fsSLO "$r/collect.sh"`, `curl -fsSLO "$r/SHA256SUMS"`,
  "sha256sum -c SHA256SUMS --ignore-missing", `bash collect.sh ${target.sh}`];
const indented = (lines: string[], by: number) => lines.map((l) => " ".repeat(by) + l);

function pipelines(target: Target): Block[] {
  return [
    block("github", "GitHub Actions (a private repository; secret SONAR_REVIEW_TOKEN)", [
      "name: Code Trust Review", "on: workflow_dispatch", "permissions: {}", "jobs:", "  collect:",
      "    runs-on: ubuntu-latest # or your self-hosted runner, if SonarQube is internal", "    steps:", "      - env:",
      "          SONAR_TOKEN: ${{ secrets.SONAR_REVIEW_TOKEN }}", "        run: |", ...indented(job(target), 10),
      "      - uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1", "        with:",
      "          name: code-trust-review-data", `          path: ${DATA}`, "          retention-days: 3", "          if-no-files-found: error"]),
    block("gitlab", "GitLab CI (masked, protected CI/CD variable SONAR_TOKEN)", [
      "# SONAR_TOKEN reaches the job from the project's CI/CD variables", "code-trust-review:", "  image: buildpack-deps:bookworm-curl", "  rules:", "    - when: manual", "  script:", "    - |",
      ...indented(job(target), 6), "  artifacts:", "    paths:", `      - ${DATA}`, "    expire_in: 3 days"]),
    block("azure", "Azure DevOps (secret variable SONAR_REVIEW_TOKEN)", [
      "trigger: none", "pool:", "  vmImage: ubuntu-latest # or your own agent pool", "steps:", "  - bash: |",
      ...indented(job(target), 6), "    env:", "      SONAR_TOKEN: $(SONAR_REVIEW_TOKEN)", `  - publish: ${DATA}`,
      "    artifact: code-trust-review-data"]),
    block("jenkins", "Jenkins (secret text credential sonar-review-token)", [
      "pipeline {", "  agent any // a Linux agent that can open your SonarQube", "  stages {", "    stage('Collect') {", "      steps {",
      "        withCredentials([string(credentialsId: 'sonar-review-token', variable: 'SONAR_TOKEN')]) {", "          sh '''",
      ...indented(job(target), 12), "          '''", "        }", "      }", "    }", "  }",
      `  post { success { archiveArtifacts artifacts: '${DATA}' } }`, "}"]),
  ];
}

function unattended({ os }: Choices, target: Target): Method {
  const windows = os === "windows";
  const host = windows
    ? block("host", "Jump host or scheduled task (PowerShell, collect.ps1 in the current folder)", [...target.psEnv,
      "$env:SONAR_TOKEN = Get-Secret -Name sonar-review-token -AsPlainText # or your own secret store",
      "# $env:HTTPS_PROXY = 'http://proxy.example.com:3128'", "# $env:NO_PROXY = 'sonarqube.example.com'",
      "powershell -ExecutionPolicy Bypass -File .\\collect.ps1"])
    : block("host", "Jump host or cron (collect.sh in the current folder)", [...target.shEnv,
      'export SONAR_TOKEN="$(cat /run/secrets/sonar-review-token)" # or your secret store\'s command',
      "# export HTTPS_PROXY=http://proxy.example.com:3128", "# export NO_PROXY=sonarqube.example.com",
      "# export SONAR_CA_FILE=/etc/ssl/certs/company-ca.pem", "bash collect.sh"], true);
  return { id: "unattended", title: "Unattended, CI, air-gapped", blocks: [host, ...pipelines(target)],
    notes: ["Nothing is asked when SONAR_TOKEN and the address (or organization) are set. The pipelines keep the data file as an artifact: download it and open it here.",
      "The data file is confidential. Anyone who can read the pipeline can download the artifact, so use a private project and a short retention.",
      "The pipeline examples run on Linux agents and take the latest release. To stay on a version you reviewed, replace releases/latest/download with releases/download/<tag>.",
      windows ? "Private certificate authority: import it into the Windows store (certutil -user -addstore Root your-ca.pem)."
        : "Private certificate authority: set SONAR_CA_FILE to the PEM file.",
      "Air-gapped: copy " + (windows ? "collect.ps1" : "collect.sh") + ", SHA256SUMS and code-trust-review.html from the release to the closed network, verify, run the script there, and open the data file there or carry it out as your data handling rules allow."] };
}

export function guide(choices: Choices): Guide {
  const target = choices.product === "server" ? server(choices.address) : cloud(choices.org, choices.region);
  if (typeof target === "string") return { problem: target };
  return { tokenPage: target.tokenPage, methods: [quick(choices, target), verify(choices, target), unattended(choices, target)] };
}
