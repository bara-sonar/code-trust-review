"""Tiny SonarQube Web API client (stdlib only) that records every endpoint it touches."""
import json
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request

# Endpoints that need ?organization= on SonarQube Cloud.
ORG_PREFIXES = (
    "api/projects/search", "api/components/search", "api/qualitygates/", "api/qualityprofiles/search",
    "api/permissions/", "api/user_groups/", "api/rules/search", "api/organizations/search_members",
    "api/webhooks/list", "api/issues/search", "api/navigation/organization", "api/project_tags/", "api/billing/",
)


# Read endpoints documented for SonarQube Cloud at https://api-docs.sonarsource.com (v1 and v2), checked 2026-12.
# Cloud's own api/webservices/list does not flag internal endpoints, so this list is the reference there.
CLOUD_DOCUMENTED_V1 = set("""authentication/validate ce/activity ce/activity_status ce/component ce/task components/search components/show components/tree duplications/show favorites/search hotspots/search hotspots/show issues/authors issues/changelog issues/search issues/tags languages/list measures/component measures/component_tree measures/search_history metrics/domains metrics/search metrics/types notifications/list permissions/search_templates project_analyses/search project_badges/measure project_badges/quality_gate project_branches/list project_links/search project_pull_requests/list project_tags/search projects/search qualitygates/get_by_project qualitygates/list qualitygates/project_status qualitygates/search qualitygates/show qualityprofiles/changelog qualityprofiles/inheritance qualityprofiles/projects qualityprofiles/search rules/repositories rules/search rules/show rules/tags settings/list_definitions settings/values sources/raw sources/scm sources/show user_groups/search user_groups/users user_tokens/search users/groups webhooks/deliveries webhooks/list webservices/list""".split())
CLOUD_DOCUMENTED_V2 = {"@users/users", "@users/groups", "@users/roles", "@organizations/organizations",
                       "@projects/projects", "@github-configurations"}


class Cancelled(Exception):
    """The run was stopped; no further requests are made."""


class SameOriginRedirects(urllib.request.HTTPRedirectHandler):
    """urllib repeats the Authorization header on redirects, so never follow one to another origin."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old, new = urllib.parse.urlsplit(req.full_url), urllib.parse.urlsplit(newurl)
        if (old.scheme, old.netloc) != (new.scheme, new.netloc):
            return None  # surfaces as an HTTPError carrying the 3xx status
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def parse_address(text):
    """(scheme or None, address) for what a person typed: a bare host or host:port, or a full URL, with any context path.
    Raises ValueError with a plain message."""
    text = text.strip().rstrip("/")
    explicit = "://" in text
    try:
        parts = urllib.parse.urlsplit(text if explicit else "//" + text)
        parts.port  # raises for a port that is not a number
    except ValueError:
        parts = None
    if not parts or (explicit and parts.scheme not in ("http", "https")) or not parts.hostname or re.search(r"\s", text):
        raise ValueError("Enter the server address, for example sonarqube.example.com (http:// or https:// is optional).")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("Enter only the address of the SonarQube home page: no user name, password, ? or #.")
    return (parts.scheme if explicit else None), text


def connect(address, token, org=None, ca_file=None, timeout=60):
    """(client, answer of api/authentication/validate; None on failure, see client.error).

    An explicit scheme is used as given. Without one, https is tried first and, only when no connection can be made,
    http on the same host. A certificate that is not trusted never leads to http, and SonarQube Cloud is https only.
    """
    scheme, address = parse_address(address)
    client = Client(address if scheme else "https://" + address, token, org=org, ca_file=ca_file, timeout=timeout)
    answer = client.get("api/authentication/validate")
    if scheme or org or answer is not None or not _no_connection(client.error):
        return client, answer
    plain = "http://" + address
    # Ask without the token first: an http port that only redirects must not receive it unencrypted.
    probe = Client(plain, None, ca_file=ca_file, timeout=timeout)
    refused = probe.get("api/authentication/validate") is None and (
        _no_connection(probe.error) or 300 <= getattr(probe.error, "code", 0) < 400)
    client = probe if refused else Client(plain, token, ca_file=ca_file, timeout=timeout)
    client.tried_https = True
    return client, None if refused else client.get("api/authentication/validate")


def _no_connection(error):
    """urllib wraps failures to connect or to complete the TLS handshake in a plain URLError."""
    return (isinstance(error, urllib.error.URLError) and not isinstance(error, urllib.error.HTTPError)
            and not isinstance(error.reason, ssl.SSLCertVerificationError))


def unreachable(client):
    """The message when neither https nor http answered, else None."""
    if not (client.tried_https and _no_connection(client.error)):
        return None
    where = client.url.split("://", 1)[1]
    return f"Could not reach {where} over https or http. Check the address, and that this computer can open it (VPN, proxy)."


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
        self.opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=self.ctx), SameOriginRedirects())
        self.error = None        # the exception behind the latest failed call
        self.tried_https = False  # set by connect() when it fell back to http
        self.cancelled = False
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
        if self.cancelled:
            raise Cancelled()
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
            with self.opener.open(req, timeout=self.timeout) as r:
                body = r.read().decode("utf-8", "replace")
            self._record(path, 200, refs)
            try:
                return json.loads(body)
            except ValueError:
                return {"_text": body}
        except urllib.error.HTTPError as e:
            self.error = e
            e.close()  # status and headers stay readable
            self._record(path, e.code, refs)
        except Exception as e:  # network, TLS, timeout
            self.error = e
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
