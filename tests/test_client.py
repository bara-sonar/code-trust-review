import json
import os
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from assess.client import Client


class FakeSonar:
    """A real HTTP server on 127.0.0.1. routes: path -> (status, body) or a function of the query."""

    def __init__(self):
        self.routes, self.requests = {}, []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                url = urllib.parse.urlsplit(self.path)
                query = dict(urllib.parse.parse_qsl(url.query))
                path = url.path.lstrip("/")
                fake.requests.append((path, query, dict(self.headers)))
                route = fake.routes.get(path, (404, {}))
                status, body = route(query) if callable(route) else route
                raw = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class ServerCase(unittest.TestCase):
    def setUp(self):
        os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1"
        self.fake = FakeSonar()
        self.addCleanup(self.fake.close)

    def client(self, **kw):
        return Client(self.fake.url, "tok123", **kw)


class PagedFailure(ServerCase):
    def test_failed_first_page_is_unknown_not_empty(self):
        self.fake.routes["api/qualitygates/search"] = (500, {})
        self.assertIsNone(self.client().paged("api/qualitygates/search", "results"))


class Construction(ServerCase):
    def test_url_without_a_scheme_is_refused(self):
        for url in ("sonar.example.com", "ftp://sonar.example.com", "localhost:9000"):
            with self.assertRaises(ValueError, msg=url):
                Client(url, "t")

    def test_at_paths_go_to_the_api_url(self):
        self.fake.routes["users/users"] = (200, {"users": [1]})
        client = Client("https://sonar.example.test", "t", api_url=self.fake.url)
        self.assertEqual(client.get("@users/users"), {"users": [1]})

    def test_a_ca_file_is_loaded(self):
        with self.assertRaises(OSError):
            self.client(ca_file="no-such-file.pem")


class Requests(ServerCase):
    def test_the_token_is_sent_as_a_bearer_header(self):
        self.client().get("api/system/status")
        self.assertEqual(self.fake.requests[0][2]["Authorization"], "Bearer tok123")

    def test_organization_is_added_only_to_org_scoped_paths(self):
        cloud = self.client(org="acme")
        cloud.get("api/qualitygates/list")
        cloud.get("api/settings/values", keys="a", component=None)
        self.client().get("api/qualitygates/list")
        self.assertEqual([query for _path, query, _headers in self.fake.requests],
                         [{"organization": "acme"}, {"keys": "a"}, {}])

    def test_paged_follows_every_page(self):
        self.fake.routes["api/projects/search"] = lambda q: (
            200, {"components": [int(q["p"])], "paging": {"total": 3}})
        self.assertEqual(self.client().paged("api/projects/search", "components", ps=1), [1, 2, 3])

    def test_a_later_failed_page_keeps_what_was_read(self):
        self.fake.routes["api/projects/search"] = lambda q: (
            (200, {"components": [1], "paging": {"total": 2}}) if q["p"] == "1" else (500, {}))
        self.assertEqual(self.client().paged("api/projects/search", "components"), [1])

    def test_errors_return_none_and_are_recorded(self):
        self.fake.routes["api/system/info"] = (403, {})
        client = self.client()
        self.assertIsNone(client.get("api/system/info", "2.1,1.10"))
        self.assertEqual(client.usage(), [{"path": "api/system/info", "kind": "unlisted", "ok": 0,
                                           "fail": {"403": 1}, "refs": ["1.10", "2.1"]}])


class Classification(ServerCase):
    def test_server_uses_the_instance_catalog(self):
        self.fake.routes["api/webservices/list"] = (200, {"webServices": [
            {"path": "api/system", "actions": [{"key": "status", "internal": False}, {"key": "info", "internal": True}]}]})
        client = self.client()
        client.load_catalog()
        self.assertEqual([client.classify(p) for p in ("api/system/status", "api/system/info", "api/nope/x", "api/v2/x")],
                         ["public", "internal", "unlisted", "v2"])

    def test_cloud_uses_the_documented_list(self):
        client = self.client(org="acme")
        self.assertEqual([client.classify(p) for p in ("api/qualitygates/list", "api/navigation/component",
                                                       "@users/users", "@sca/feature-enabled")],
                         ["public", "undocumented", "public (v2)", "undocumented"])


class PagedV2Failure(ServerCase):
    def test_failed_first_page_is_unknown_not_empty(self):
        self.fake.routes["api/v2/x"] = (403, {})
        self.assertIsNone(self.client().paged_v2("api/v2/x", "items"))


# END

if __name__ == "__main__":
    unittest.main()
