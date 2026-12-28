"""Small collected-data dicts for the tests. Every call returns a fresh one (Review mutates gates)."""

COLLECTED_AT = "2025-06-30T12:00:00+0000"


def data(**over):
    d = {"cloud": False, "url": "https://sonar.example.test", "org": None, "collectedAt": COLLECTED_AT}
    d.update(over)
    return d


def gate(name, default=False, built_in=False, **over):
    g = {"name": name, "isDefault": default, "isBuiltIn": built_in,
         "conditions": [{"metric": "new_coverage", "op": "LT", "error": "80"}]}
    if not default:
        g["projects"] = []
    g.update(over)
    return g


def project(key, last="2025-06-29T12:00:00+0000"):
    return {"key": key, "lastAnalysisDate": last}


def sampled(key="p1", **over):
    s = {"key": key, "name": key, "branches": [], "prs": [], "analyses": [], "gateStatus": None,
         "settings": {}, "permUsers": 0, "permGroups": 1, "ncd": {"type": "PREVIOUS_VERSION"}, "durations": []}
    s.update(over)
    return s
