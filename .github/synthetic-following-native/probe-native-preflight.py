#!/usr/bin/env python3
"""KoKo #116 native, synthetic preflight only: no Next, Chromium, fixture migration or real data."""
import json
import os
from pathlib import Path
from http.client import HTTPException
import re
import stat
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def require(ok):
    if not ok:
        raise ValueError("invalid private fixture contract")


def unique_object(pairs):
    result = {}
    for name, value in pairs:
        require(name not in result)
        result[name] = value
    return result


LOCAL_HTTP = {
    "API_URL": (54321, ""),
    "REST_URL": (54321, "/rest/v1"),
    "FUNCTIONS_URL": (54321, "/functions/v1"),
    "MCP_URL": (54321, "/mcp"),
    "STORAGE_S3_URL": (54321, "/storage/v1/s3"),
}
AUTO_HTTP = {"STUDIO_URL", "MAILPIT_URL"}
OPAQUE = {"PUBLISHABLE_KEY", "SECRET_KEY", "ANON_KEY", "SERVICE_ROLE_KEY",
          "S3_PROTOCOL_ACCESS_KEY_ID", "S3_PROTOCOL_ACCESS_KEY_SECRET", "S3_PROTOCOL_REGION"}
REQUIRED = {"API_URL", "DB_URL", "ANON_KEY"}


def attested_tcp(marker, expected_net, expected_pidns, nonce):
    require(len(marker) <= 65536 and re.fullmatch(r"[0-9a-f]{32}", nonce) is not None)
    obj = json.loads(marker, object_pairs_hook=unique_object)
    require(isinstance(obj, dict) and set(obj) == {"namespace", "pid_namespace", "pid", "nonce", "listeners"})
    require(obj["nonce"] == nonce and obj["namespace"] == expected_net and obj["pid_namespace"] == expected_pidns)
    require(type(obj["pid"]) is int and obj["pid"] > 0 and isinstance(obj["listeners"], list))
    tcp = set()
    for item in obj["listeners"]:
        require(isinstance(item, list) and len(item) == 3)
        proto, address, port = item
        # The receipt already verified this network namespace contains only lo and no routes
        # to other interfaces. A wildcard listener here is confined to loopback.
        require(proto in ("tcp", "udp") and
                address in ("127.0.0.1", "::1", "[::1]", "*", "0.0.0.0", "::", "[::]"))
        require(type(port) is int and 1 <= port <= 65535)
        if proto == "tcp":
            tcp.add(port)
    require({54321, 54322} <= tcp)
    return tcp


def decode_private(blob, tcp):
    require(1 <= len(blob) <= 65536)
    obj = json.loads(blob, object_pairs_hook=unique_object)
    require(isinstance(obj, dict) and REQUIRED <= set(obj) <= (set(LOCAL_HTTP) | AUTO_HTTP | OPAQUE | {"DB_URL"}))
    require(all(isinstance(v, str) and 1 <= len(v) <= 4096 and
                all(33 <= ord(c) <= 126 for c in v) for v in obj.values()))
    for name, (port, path) in LOCAL_HTTP.items():
        if name not in obj:
            continue
        a = urlsplit(obj[name])
        require(a.scheme == "http" and a.hostname in ("127.0.0.1", "localhost") and a.port == port)
        require(not (a.username or a.password or a.fragment or a.query) and a.path in (path, path + "/"))
    auto_ports = set()
    for name in AUTO_HTTP.intersection(obj):
        a = urlsplit(obj[name])
        require(a.scheme == "http" and a.hostname in ("127.0.0.1", "localhost", "::1"))
        require(a.port is not None and 1 <= a.port <= 65535 and a.port not in {54321, 54322} | auto_ports)
        require(a.path in ("", "/") and not (a.username or a.password or a.fragment or a.query))
        # Optional advertised URLs are never queried. Only admit a port witnessed by the
        # same child namespace, regardless of presentation of its locally bound socket.
        require(a.port in tcp)
        auto_ports.add(a.port)
    db = urlsplit(obj["DB_URL"])
    require(db.scheme in ("postgres", "postgresql") and db.hostname in ("127.0.0.1", "localhost"))
    require(db.port == 54322 and db.username == "postgres" and db.path == "/postgres")
    require(not (db.query or db.fragment) and db.password is not None)
    password = unquote(db.password, errors="strict")
    require(1 <= len(password) <= 256 and all(33 <= ord(c) <= 126 for c in password))
    key = obj["ANON_KEY"]
    require(re.fullmatch(r"[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+", key) is not None)
    return password, key


def private_file(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and (st.st_mode & 0o077) == 0)
        return f.read(65537)


def probe(env_path, parent_namespace, marker_path, nonce):
    require(os.geteuid() != 0 and parent_namespace.isdigit())
    net, pidns = (os.stat(f"/proc/self/ns/{kind}").st_ino for kind in ("net", "pid"))
    require(str(net) != parent_namespace)
    tcp = attested_tcp(private_file(marker_path), net, pidns, nonce)
    password, anon = decode_private(private_file(env_path), tcp)
    db_env = {
        "PATH": "/usr/bin:/bin", "HOME": str(env_path.parent / "localhome"),
        "PGHOST": "127.0.0.1", "PGPORT": "54322", "PGDATABASE": "postgres", "PGUSER": "postgres",
        "PGPASSWORD": password, "PGSSLMODE": "disable", "PGCONNECT_TIMEOUT": "4",
        "PGOPTIONS": "-c statement_timeout=5000 -c lock_timeout=1000",
    }
    query = """BEGIN READ ONLY;
SELECT current_user = 'postgres' AND inet_server_addr() = '127.0.0.1'::inet
  AND current_setting('transaction_read_only') = 'on'
  AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
  AND to_regclass('public.events') IS NULL AND to_regclass('auth.users') IS NOT NULL
  AND (SELECT count(*) FROM auth.users) = 0;
ROLLBACK;
"""
    response = subprocess.run(
        ["/usr/bin/psql", "-XwqAt", "-v", "ON_ERROR_STOP=1"],
        input=query, text=True, env=db_env, capture_output=True, timeout=10, check=True,
    )
    require(response.stdout.splitlines() == ["t"])
    print("PHASE PREFLIGHT_POSTGRES_17_EMPTY_READBACK", flush=True)
    # No write, no Auth user setup; this exact preflight checks row-store and local route readiness only.
    agent = build_opener(ProxyHandler({}), RejectRedirect())
    for endpoint, label in (("/auth/v1/health", "AUTH_HEALTH"), ("/rest/v1/", "REST_ROOT")):
        req = Request("http://127.0.0.1:54321" + endpoint,
                      headers={"apikey": anon, "Authorization": "Bearer " + anon})
        require_local_health(agent, req)
        print("PHASE PREFLIGHT_" + label + "_200", flush=True)


def require_local_health(agent, req):
    try:
        with agent.open(req, timeout=5) as reply:
            require(reply.status == 200 and reply.geturl() == req.full_url)
    except (HTTPException, URLError, OSError, ValueError):
        raise ValueError("isolated HTTP readiness failed") from None


def selftest():
    good = {"API_URL": "http://127.0.0.1:54321", "DB_URL": "postgresql://postgres:x%21@127.0.0.1:54322/postgres",
            "ANON_KEY": "abc.def.ghi"}
    pack = lambda obj: json.dumps(obj).encode()
    nonce = "b" * 32
    marker = {"namespace": 21, "pid_namespace": 22, "pid": 4, "nonce": nonce,
              "listeners": [["tcp", "127.0.0.1", 54321], ["tcp", "127.0.0.1", 54322],
                            ["tcp", "0.0.0.0", 25781], ["tcp", "[::1]", 28881], ["udp", "127.0.0.1", 29991]]}
    tcp = attested_tcp(pack(marker), 21, 22, nonce)
    for mutation in ({**marker, "namespace": 20}, {**marker, "pid_namespace": 20},
                     {**marker, "nonce": "c" * 32}, {**marker, "listeners": marker["listeners"][1:]},
                     {**marker, "listeners": marker["listeners"] + [["tcp", "192.0.2.42", 30000]]}):
        try:
            attested_tcp(pack(mutation), 21, 22, nonce)
        except ValueError:
            pass
        else:
            raise AssertionError("invalid scope marker admitted")
    require(decode_private(pack(good), tcp) == ("x!", "abc.def.ghi"))
    require(decode_private(pack({**good, "API_URL": "http://localhost:54321/"}), tcp) == ("x!", "abc.def.ghi"))
    all_local = {name: f"http://127.0.0.1:{port}{path}"
                 for name, (port, path) in LOCAL_HTTP.items()}
    all_local.update({"PUBLISHABLE_KEY": "sb_publishable_local",
                      "STORAGE_S3_URL": "http://localhost:54321/storage/v1/s3",
                      "S3_PROTOCOL_REGION": "local",
                      "STUDIO_URL": "http://127.0.0.1:25781",
                      "MAILPIT_URL": "http://[::1]:28881/"})
    require(decode_private(pack({**good, **all_local}), tcp) == ("x!", "abc.def.ghi"))
    class Malformed:
        def open(self, *_a, **_kw):
            raise HTTPException("DO_NOT_EMIT_RAW_PROTOCOL_CONTENT")
    try:
        require_local_health(Malformed(), Request("http://127.0.0.1:54321/rest/v1/"))
    except ValueError as error:
        require(str(error) == "isolated HTTP readiness failed" and error.__suppress_context__)
    else:
        raise AssertionError("HTTP protocol failure admitted")
    cases = [
        b"[]", b"null", b"x" * 65537, b'{"API_URL":"a","API_URL":"b"}',
        *[pack({**good, "API_URL": bad}) for bad in [
            "https://localhost:54321", "http://external.example.invalid:54321", "http://127.0.0.1:54322",
            "http://user:pass@127.0.0.1:54321", "http://127.0.0.1:54321/a", "http://127.0.0.1:54321?x=y",
        ]],
        *[pack({**good, "DB_URL": bad}) for bad in [
            "postgresql://postgres:x@other.invalid:54322/postgres", "postgresql://postgres:x@127.0.0.1:54322/postgres?sslmode=disable",
            "postgresql://outside:x@localhost:54322/postgres", "postgresql://postgres:x@127.0.0.1:54321/postgres",
            "postgresql://postgres:%00@127.0.0.1:54322/postgres", "postgresql://postgres:x@127.0.0.1:54322/non_fixture",
        ]],
        pack({**good, "ANON_KEY": "not-a-local-jwt"}), pack({**good, "META": "x"}), pack({"env": good}),
        pack({**good, "STUDIO_URL": "https://host.invalid:54323/"}),
        pack({**good, "REST_URL": "http://127.0.0.1:54321/private"}),
        pack({**good, "MAILPIT_URL": "http://127.0.0.1:54322/"}),
        pack({**good, "API_URL": "http://127.0.0.1:\n54321"}),
        pack({**good, "INBUCKET_URL": "http://127.0.0.1:54324/"}),
        pack({**good, "STUDIO_URL": "http://127.0.0.1:54323/"}),
        pack({**good, "STUDIO_URL": "http://127.0.0.1:29991/"}),
        pack({**good, "MAILPIT_URL": "http://127.0.0.1:28882/"}),
        pack({**good, "MAILPIT_URL": "http://[::1]:28881/admin"}),
        pack({**good, "STUDIO_URL": "http://localhost:25781/", "MAILPIT_URL": "http://localhost:25781/"}),
    ]
    for case in cases:
        try:
            decode_private(case, tcp)
        except (ValueError, KeyError, UnicodeError):
            pass
        else:
            raise AssertionError("invalid fixture state admitted")
    print("PASS synthetic preflight: 3 JSON permitted, " + str(len(cases)) +
          " JSON rejected, 5 invalid markers rejected, sanitized HTTP failure", flush=True)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--self-test"]:
            selftest()
        else:
            require(len(sys.argv) == 6 and sys.argv[1] == "--stock-private-json")
            probe(Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), sys.argv[5])
    except (ValueError, KeyError, UnicodeError, OSError, HTTPError, URLError, subprocess.SubprocessError, RecursionError):
        print("BLOCKED: native JSON, SQL readback, or localhost service contract")
        raise SystemExit(42) from None
