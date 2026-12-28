"""Tiny SonarQube Web API client (stdlib only) that records every endpoint it touches."""
import json
import ssl
import urllib.error
import urllib.parse
import urllib.request

# Endpoints that need ?organization= on SonarQube Cloud.
ORG_PREFIXES = (
    "api/projects/search", "api/components/search", "api/qualitygates/", "api/qualityprofiles/search",
    "api/permissions/", "api/user_groups/", "api/rules/search", "api/organizations/search_members",
    "api/webhooks/list", "api/navigation/organization", "api/project_tags/", "api/billing/",
)


# Read endpoints documented for SonarQube Cloud at https://api-docs.sonarsource.com (v1 and v2), checked 2026-12.
# Cloud's own api/webservices/list does not flag internal endpoints, so this list is the reference there.
CLOUD_DOCUMENTED_V1 = set("""authentication/validate ce/activity ce/activity_status ce/component ce/task components/search components/show components/tree duplications/show favorites/search hotspots/search hotspots/show issues/authors issues/changelog issues/search issues/tags languages/list measures/component measures/component_tree measures/search_history metrics/domains metrics/search metrics/types notifications/list permissions/search_templates project_analyses/search project_badges/measure project_badges/quality_gate project_branches/list project_links/search project_pull_requests/list project_tags/search projects/search qualitygates/get_by_project qualitygates/list qualitygates/project_status qualitygates/search qualitygates/show qualityprofiles/changelog qualityprofiles/inheritance qualityprofiles/projects qualityprofiles/search rules/repositories rules/search rules/show rules/tags settings/list_definitions settings/values sources/raw sources/scm sources/show user_groups/search user_groups/users user_tokens/search users/groups webhooks/deliveries webhooks/list webservices/list""".split())
CLOUD_DOCUMENTED_V2 = {"@users/users", "@users/groups", "@users/roles", "@organizations/organizations",
                       "@projects/projects", "@github-configurations"}


class Client:
    def __init__(self, url, token, org=None, ca_file=None, timeout=60, api_url=None):
        self.url = url.rstrip("/")
        parts = urllib.parse.urlsplit(self.url)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"URL must start with http:// or https://, got {url!r}")
        # SonarQube Cloud's newer API lives on api.<host>
        self.api_url = (api_url or f"{parts.scheme}://api.{parts.netloc}{parts.path}").rstrip("/")
        self.token = token
        self.org = org
        self.timeout = timeout
        self.ctx = ssl.create_default_context()
        if ca_file:  # trust a private CA or self-signed server certificate, without switching verification off
            self.ctx.load_verify_locations(ca_file)
        self.calls = {}      # path -> {"ok": n, "fail": {status: n}, "refs": set()}
        self.catalog = {}    # path -> True if flagged internal by api/webservices/list

    def _record(self, path, status, refs):
        c = self.calls.setdefault(path, {"ok": 0, "fail": {}, "refs": set()})
        if status == 200:
            c["ok"] += 1
        else:
            c["fail"][str(status)] = c["fail"].get(str(status), 0) + 1
        c["refs"].update(r for r in refs.split(",") if r)

    def get(self, path, refs="", **params):
        """GET and decode JSON. Returns None on any error (the error is recorded, never raised)."""
        params = {k: v for k, v in params.items() if v is not None}
        if self.org and path.startswith(ORG_PREFIXES) and "organization" not in params:
            params["organization"] = self.org
        if path.startswith("@"):
            full = f"{self.api_url}/{path[1:]}"
        else:
            full = f"{self.url}/{path}"
        if params:
            full += "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(full, headers={"Accept": "application/json"})
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout, context=self.ctx) as r:
                body = r.read().decode("utf-8", "replace")
            self._record(path, 200, refs)
            try:
                return json.loads(body)
            except ValueError:
                return {"_text": body}
        except urllib.error.HTTPError as e:
            self._record(path, e.code, refs)
        except Exception as e:  # network, TLS, timeout
            self._record(path, type(e).__name__, refs)
        return None

    def paged(self, path, key, refs="", ps=500, cap=20000, **params):
        """Collect all pages of a classic (p/ps) endpoint. Returns None when the first page fails."""
        out, p = [], 1
        while len(out) < cap:
            d = self.get(path, refs, p=p, ps=ps, **params)
            if not d or key not in d:
                if p == 1:
                    return None
                break
            out += d[key]
            paging = d.get("paging") or d
            total = paging.get("total", len(out))
            if len(out) >= total or not d[key]:
                break
            p += 1
        return out

    def paged_v2(self, path, key, refs="", **params):
        """Collect all pages of a v2 (pageIndex/pageSize) endpoint. Returns None when the first page fails."""
        out, p = [], 1
        while True:
            d = self.get(path, refs, pageIndex=p, pageSize=100 if path.startswith("@") else 500, **params)
            if not d or key not in d:
                if p == 1:
                    return None
                break
            out += d[key]
            if len(out) >= d.get("page", {}).get("total", 0) or not d[key]:
                break
            p += 1
        return out

    def load_catalog(self):
        if self.org:
            return
        d = self.get("api/webservices/list", include_internals="true")
        for ws in (d or {}).get("webServices", []):
            for a in ws.get("actions", []):
                self.catalog[f"{ws['path']}/{a['key']}"] = bool(a.get("internal"))

    def classify(self, path):
        if path.startswith("api/v2/"):
            return "v2"
        if path.startswith("@"):
            return "public (v2)" if path in CLOUD_DOCUMENTED_V2 else "undocumented"
        if self.org:
            return "public" if path[4:] in CLOUD_DOCUMENTED_V1 else "undocumented"
        if path in self.catalog:
            return "internal" if self.catalog[path] else "public"
        return "unlisted"

    def usage(self):
        rows = []
        for path, c in sorted(self.calls.items()):
            rows.append({"path": path, "kind": self.classify(path), "ok": c["ok"], "fail": c["fail"],
                         "refs": sorted(c["refs"], key=lambda r: [int(x) if x.isdigit() else 0 for x in r.split(".")])})
        return rows
