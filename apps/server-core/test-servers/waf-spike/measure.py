"""T041 spike: measure what a web application firewall costs nginx on a small server.

For each spike image (ModSecurity and Coraza, Debian 13 and Rocky 9, all on the nginx.org nginx
the core installs) this runs nginx limited to 1 CPU and 1 GiB, behind it a fast upstream, and:

- checks the behaviour the build step needs: a SQL injection gets 403 in Block, passes but is
  logged in Detect only, and passes on a path excluded by rule id and on a path excluded whole;
- times `nginx -t` (what every apply and reload pays to parse the rules);
- reads the memory of the nginx processes (PSS and RSS) and of the container, idle and after load;
- measures latency (p50, p95, p99) and requests per second with oha for a plain GET, a GET with
  a query string and a 16 KiB form POST, at concurrency 1 and 16, for no WAF, Detect only at
  paranoia 1, Block at paranoia 1 and Block at paranoia 2;
- measures memory with 10 sites each loading the rules, and with 2 workers.

Usage (Docker must be running; build the images first, see README.md):

    python -I measure.py [--seconds 10] [--quick] [image-tag ...]

Results go to results/<tag>.json and results/summary.md. Only Python's standard library is used.
"""

from __future__ import annotations

import argparse
import json
import re
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
RESULTS = HERE / "results"
NETWORK = "runova-waf-spike"
UPSTREAM = "waf-spike-app"
NGINX = "waf-spike-nginx"
UPSTREAM_IMAGE = "nginx:alpine"
OHA_IMAGE = "ghcr.io/hatoo/oha:latest"
ALL_TAGS = ["debian-13-modsecurity", "rocky-9-modsecurity", "debian-13-coraza", "rocky-9-coraza"]

SQLI = "/?id=1%27%20OR%20%271%27=%271"
# Requests a normal site gets, to see what the rules flag that is not an attack: (name, method,
# path, content type, body). They run in Detect only, one by one, and the audit log says which
# rules each one tripped.
BENIGN = [
    ("name with apostrophe", "GET", "/search?q=O%27Brien%27s+pub", None, None),
    ("select from in a search", "GET", "/search?q=select+a+plan+from+our+pricing+page", None, None),
    ("union in a blog path", "GET", "/blog/how-to-use-union-types-in-typescript", None, None),
    ("tracking parameters", "GET", "/?utm_source=newsletter&utm_medium=email&utm_campaign=winter-sale", None, None),
    ("array filter", "GET", "/products?sort=price&order=desc&filter%5Bcolor%5D=red&page=3", None, None),
    ("one or two", "GET", "/search?q=1+or+2+bedrooms", None, None),
    ("file with brackets", "GET", "/files/report%20final%20(1).pdf", None, None),
    ("comment with bold", "POST", "/comments", "application/x-www-form-urlencoded",
     "author=Sam&comment=%3Cb%3Egreat%3C%2Fb%3E+post%2C+thanks%21"),
    ("comment with a link", "POST", "/comments", "application/x-www-form-urlencoded",
     "author=Sam&comment=see+%3Ca+href%3D%22https%3A%2F%2Fexample.com%22%3Ethis%3C%2Fa%3E"),
    ("editor post with html", "POST", "/wp-admin/post.php", "application/x-www-form-urlencoded",
     "post_title=Hello&content=%3Cp%3EHello+%3Ca+href%3D%22https%3A%2F%2Fexample.com%22%3Eworld%3C%2Fa%3E%3C%2Fp%3E%0A%3Cimg+src%3D%22%2Fwp-content%2Fuploads%2Fa.png%22+alt%3D%22%22+%2F%3E&action=editpost"),
    ("code sample in a post", "POST", "/wp-admin/post.php", "application/x-www-form-urlencoded",
     "post_title=SQL+tips&content=%60%60%60sql%0ASELECT+name+FROM+users+WHERE+id+%3D+1%3B%0A%60%60%60&action=editpost"),
    ("password with symbols", "POST", "/login", "application/x-www-form-urlencoded",
     "user=sam&password=P%40ss%27w0rd--1%3B"),
    ("json report", "POST", "/api/notes", "application/json",
     '{"title":"Q4 report","body":"Revenue grew 12% -- see attached; costs = 4/5 of last year"}'),
    ("json with quotes", "POST", "/api/notes", "application/json",
     '{"title":"It\'s done","tags":["a","b"],"note":"say \\"hi\\" to O\'Brien"}'),
    ("drop us a line", "POST", "/contact", "application/x-www-form-urlencoded",
     "message=Please+drop+us+a+line%3B+we%27ll+reply+within+a+day."),
]

REQUESTS = {
    "get": {"path": "/", "method": "GET"},
    "query": {"path": "/search?q=red+running+shoes&page=2&sort=price", "method": "GET"},
    "post1k": {"path": "/submit", "method": "POST", "body": "body-1k.txt"},
    "post16k": {"path": "/submit", "method": "POST", "body": "body-16k.txt"},
}


def run(args: list[str], check: bool = True, stdin: bytes | None = None, timeout: int = 600) -> str:
    done = subprocess.run(args, input=stdin, capture_output=True, timeout=timeout)
    out = done.stdout.decode("utf-8", "replace")
    if check and done.returncode != 0:
        raise RuntimeError(f"{' '.join(args)} exited {done.returncode}: {done.stderr.decode('utf-8', 'replace')}{out}")
    return out


def sh(container: str, script: str, check: bool = True, stdin: bytes | None = None) -> str:
    return run(["docker", "exec", "-i", container, "sh", "-c", script], check=check, stdin=stdin)


def write(container: str, path: str, text: str) -> None:
    sh(container, f"mkdir -p \"$(dirname '{path}')\" && cat > '{path}'", stdin=text.encode("utf-8"))


def engine_of(tag: str) -> str:
    return "coraza" if tag.endswith("coraza") else "modsecurity"


def module_line(engine: str) -> str:
    name = "ngx_http_coraza_module" if engine == "coraza" else "ngx_http_modsecurity_module"
    return f"load_module modules/{name}.so;\n"


# The rules the SQL injection test trips at paranoia 1 and 2, excluded on /api/.
SQLI_RULES = ["932240", "942100", "942130", "942180", "942330", "942370", "942390", "942520"]


def exclusions() -> str:
    """The three exclusion forms, as phase 1 rules so they work wherever they are loaded."""
    removals = ",".join(f"ctl:ruleRemoveById={rid}" for rid in SQLI_RULES)
    return f"""# A path excluded whole.
SecRule REQUEST_FILENAME "@beginsWith /webhook/" "id:1000,phase:1,pass,nolog,t:none,ctl:ruleEngine=Off"
# Rule ids excluded on a path.
SecRule REQUEST_FILENAME "@beginsWith /api/" "id:1001,phase:1,pass,nolog,t:none,{removals}"
# A rule id excluded on the whole site (an XSS rule, so the SQL injection checks are untouched).
SecAction "id:1002,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=941100"
"""


def site_settings(site: str, mode: str, paranoia: int) -> str:
    engine_mode = "On" if mode == "block" else "DetectionOnly"
    return f"""SecRuleEngine {engine_mode}
SecAuditLog /var/log/runova-waf/waf-{site}.json
SecAction "id:1003,phase:1,pass,nolog,t:none,setvar:tx.blocking_paranoia_level={paranoia},setvar:tx.detection_paranoia_level={paranoia}"
"""


def rules_file(site: str, mode: str, paranoia: int) -> str:
    """Per-site layout: one site's own copy of everything, CRS included."""
    engine_mode = "On" if mode == "block" else "DetectionOnly"
    return f"""Include /etc/nginx/waf/engine.conf
SecRuleEngine {engine_mode}
SecAuditLog /var/log/runova-waf/waf-{site}.json
Include /etc/nginx/waf/crs/crs-setup.conf
SecAction "id:900000,phase:1,pass,nolog,t:none,setvar:tx.blocking_paranoia_level={paranoia}"
{exclusions()}Include /etc/nginx/waf/crs/rules/*.conf
"""


SHARED_RULES = """Include /etc/nginx/waf/engine.conf
SecRuleEngine DetectionOnly
SecAuditLog /var/log/runova-waf/waf-shared.json
Include /etc/nginx/waf/crs/crs-setup.conf
Include /etc/nginx/waf/crs/rules/*.conf
"""


def shared_site_file(site: str, mode: str, paranoia: int) -> str:
    """Shared layout: CRS is loaded once at the http level; a site only adds its settings. The
    engines keep the http level's audit log (a site's SecAuditLog is ignored), so each server
    block names its site in the transaction id instead."""
    settings = "".join(line + "\n" for line in site_settings(site, mode, paranoia).splitlines()
                       if not line.startswith("SecAuditLog"))
    return settings + exclusions()


def site_block(site: str, engine: str | None) -> str:
    waf = ""
    if engine == "modsecurity":
        waf = (f"    modsecurity on;\n    modsecurity_rules_file /spike/conf/{site}.rules;\n"
               f"    modsecurity_transaction_id \"{site}-$request_id\";\n")
    elif engine == "coraza":
        waf = (f"    coraza on;\n    coraza_rules_file /spike/conf/{site}.rules;\n"
               f"    coraza_transaction_id \"{site}-$request_id\";\n")
    return f"""server {{
    listen 80;
    server_name {site}.test;
{waf}    location / {{
        proxy_pass http://spike_app;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
    }}
}}
"""


def http_conf(sites: list[str], engine: str | None, shared: bool, plain_sites: tuple[str, ...] = ()) -> str:
    top = ""
    # The http level loads the rules once with the engine off; each WAF site turns it on, so a
    # site without the WAF (and the core's own site) pays nothing.
    if shared and engine == "modsecurity":
        top = "modsecurity off;\nmodsecurity_rules_file /spike/conf/shared.rules;\n"
    elif shared and engine == "coraza":
        top = "coraza off;\ncoraza_rules_file /spike/conf/shared.rules;\n"
    return (
        f"upstream spike_app {{ server {UPSTREAM}:8080; keepalive 32; }}\n"
        + "access_log off;\n"
        + top
        + "".join(site_block(s, None if s in plain_sites else engine) for s in sites)
    )


def start_upstream() -> None:
    run(["docker", "rm", "-f", UPSTREAM], check=False)
    run(["docker", "run", "-d", "--name", UPSTREAM, "--network", NETWORK, "--entrypoint", "sh", UPSTREAM_IMAGE,
         "-c", "sleep infinity"])
    write(UPSTREAM, "/etc/nginx/conf.d/default.conf",
          "server { listen 8080 default_server; keepalive_requests 100000; client_max_body_size 1m;\n"
          "  location / { return 200 \"ok\\n\"; }\n"
          "  location /submit { proxy_pass http://127.0.0.1:8081/; } }\n"
          "server { listen 127.0.0.1:8081; location / { return 200 \"ok\\n\"; } }\n")
    write(UPSTREAM, "/etc/nginx/nginx.conf",
          "worker_processes 4; events { worker_connections 4096; }\n"
          "http { access_log off; include /etc/nginx/conf.d/*.conf; }\n")
    sh(UPSTREAM, "nginx")


def start_nginx(tag: str, workers: int, sites: list[str], engine: str | None, mode: str, paranoia: int,
                shared: bool = False, plain_sites: tuple[str, ...] = ()) -> dict:
    run(["docker", "rm", "-f", NGINX], check=False)
    run(["docker", "run", "-d", "--name", NGINX, "--network", NETWORK, "--cpus", "1", "--memory", "1g", "--cap-add", "SYS_PTRACE",
         "--entrypoint", "sh", f"runova-waf-spike:{tag}", "-c", "sleep infinity"])
    main = f"worker_processes {workers};\n" + (module_line(engine) if engine else "")
    write(NGINX, "/spike/conf/main.conf", main)
    # Coraza opens the audit log in each worker (user nginx); ModSecurity in the root master.
    sh(NGINX, "mkdir -p /var/log/runova-waf && chown nginx /var/log/runova-waf")
    write(NGINX, "/spike/conf/http.conf", http_conf(sites, engine, shared, plain_sites))
    if engine and shared:
        write(NGINX, "/spike/conf/shared.rules", SHARED_RULES)
    for site in sites:
        if engine and site not in plain_sites:
            text = shared_site_file(site, mode, paranoia) if shared else rules_file(site, mode, paranoia)
            write(NGINX, f"/spike/conf/{site}.rules", text)
    started = time.monotonic()
    test = subprocess.run(["docker", "exec", NGINX, "nginx", "-t"], capture_output=True)
    test_seconds = time.monotonic() - started
    if test.returncode != 0:
        raise RuntimeError(f"nginx -t refused the {tag} setup: {test.stderr.decode('utf-8', 'replace')}")
    started = time.monotonic()
    sh(NGINX, "nginx")
    while True:
        code = sh(NGINX, f"curl -s --max-time 5 -o /dev/null -w '%{{http_code}}' -H 'Host: {sites[0]}.test' http://127.0.0.1/", check=False)
        if code == "200":
            break
        if time.monotonic() - started > 30:
            raise RuntimeError(f"{tag} never answered 200: {sh(NGINX, 'tail -20 /var/log/nginx/error.log', check=False)}")
        time.sleep(0.1)
    return {"nginxTestSeconds": round(test_seconds, 3), "firstAnswerSeconds": round(time.monotonic() - started, 3)}


def memory() -> dict:
    script = (
        "for d in /proc/[0-9]*; do "
        "[ \"$(cat $d/comm 2>/dev/null)\" = nginx ] || continue; "
        "grep -E '^(Rss|Pss):' $d/smaps_rollup 2>/dev/null; done; true"
    )
    rss = pss = 0
    for line in sh(NGINX, script).splitlines():
        name, value = line.split(":", 1)
        kib = int(value.strip().split()[0])
        if name == "Rss":
            rss += kib
        else:
            pss += kib
    stats = run(["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", NGINX]).strip()
    return {"nginxPssMiB": round(pss / 1024, 1), "nginxRssMiB": round(rss / 1024, 1), "containerMemory": stats.split(" / ")[0]}


def curl_status(site: str, path: str) -> int:
    return int(sh(NGINX, f"curl -s --max-time 5 -o /dev/null -w '%{{http_code}}' -H 'Host: {site}.test' 'http://127.0.0.1{path}'"))


def audit_lines(site: str) -> list[str]:
    """The site's audit entries: its own file in the per-site layout, or the shared file's entries
    whose transaction id starts with the site's name."""
    own = sh(NGINX, f"cat /var/log/runova-waf/waf-{site}.json 2>/dev/null || true")
    shared = sh(NGINX, "cat /var/log/runova-waf/waf-shared.json 2>/dev/null || true")
    lines = [line for line in own.splitlines() if line.strip()]
    for line in shared.splitlines():
        try:
            transaction = json.loads(line).get("transaction", {})
            # ModSecurity writes unique_id, Coraza writes id.
            unique_id = transaction.get("unique_id") or transaction.get("id", "")
        except json.JSONDecodeError:
            continue
        if str(unique_id).startswith(f"{site}-"):
            lines.append(line)
    return lines


def behaviour(site: str, mode: str) -> dict:
    before = len(audit_lines(site))
    result = {
        "plain": curl_status(site, "/"),
        "sqli": curl_status(site, SQLI),
        "sqliOnExcludedRules": curl_status(site, "/api" + SQLI),
        "sqliOnExcludedPath": curl_status(site, "/webhook" + SQLI),
    }
    time.sleep(0.5)
    lines = audit_lines(site)
    new = lines[before:]
    result["auditEntries"] = len(new)
    result["auditRuleIds"] = sorted({rid for line in new for rid in rule_ids(line)})
    if new:
        result["auditSample"] = new[0][:4000]
    expected_sqli = 403 if mode == "block" else 200
    result["ok"] = (
        result["plain"] == 200
        and result["sqli"] == expected_sqli
        and result["sqliOnExcludedRules"] == 200
        and result["sqliOnExcludedPath"] == 200
        and result["auditEntries"] >= 1
    )
    return result


def broken_rules(tag: str, engine: str) -> dict:
    """Whether nginx -t catches a rule the engine cannot compile (an unbalanced regex), and if it
    does not, whether nginx still serves. The core's apply relies on nginx -t to roll back."""
    run(["docker", "rm", "-f", NGINX], check=False)
    run(["docker", "run", "-d", "--name", NGINX, "--network", NETWORK, "--cpus", "1", "--memory", "1g", "--cap-add", "SYS_PTRACE",
         "--entrypoint", "sh", f"runova-waf-spike:{tag}", "-c", "sleep infinity"])
    write(NGINX, "/spike/conf/main.conf", "worker_processes 1;\n" + module_line(engine))
    sh(NGINX, "mkdir -p /var/log/runova-waf && chown nginx /var/log/runova-waf")
    write(NGINX, "/spike/conf/http.conf", http_conf(["site1"], engine, False))
    write(NGINX, "/spike/conf/site1.rules",
          rules_file("site1", "block", 1) + 'SecRule ARGS "@rx (unbalanced" "id:1009,phase:2,deny,log"\n')
    test = subprocess.run(["docker", "exec", NGINX, "nginx", "-t"], capture_output=True)
    result: dict = {"nginxTestExit": test.returncode,
                    "nginxTestSays": test.stderr.decode("utf-8", "replace").strip().splitlines()[-2:]}
    if test.returncode == 0:
        sh(NGINX, "nginx", check=False)
        time.sleep(3)
        result["answer"] = sh(NGINX, "curl -s --max-time 3 -o /dev/null -w '%{http_code}' -H 'Host: site1.test' http://127.0.0.1/",
                              check=False)
        result["errorLog"] = [line[line.find("]") + 1:].strip()[:300] for line in
                              sh(NGINX, "grep -E 'emerg|alert|error' /var/log/nginx/error.log | tail -3", check=False).splitlines()]
    return result


def benign(site: str) -> dict:
    """Which normal requests the rules flag in Detect only, and by which rules."""
    flagged = {}
    for name, method, path, content_type, body in BENIGN:
        before = len(audit_lines(site))
        header = f"-H 'Content-Type: {content_type}' --data-binary @-" if body is not None else ""
        script = (f"curl -s --max-time 5 -o /dev/null -w '%{{http_code}}' -X {method} -H 'Host: {site}.test' {header} "
                  f"'http://127.0.0.1{path}'")
        sh(NGINX, script, stdin=body.encode("utf-8") if body is not None else None)
        time.sleep(0.3)
        new = audit_lines(site)[before:]
        ids = sorted({rid for line in new for rid in rule_ids(line)} - {"949110", "980170", "980130"})
        if new:
            flagged[name] = ids
    return {"requests": len(BENIGN), "flagged": len(flagged), "rules": flagged}


HOSTILE_REQUEST = (
    b"GET /?id=1%27%20OR%20%271%27=%271 HTTP/1.1\r\nHost: site1.test\r\n"
    b"User-Agent: \"},{\"ruleId\":\"1\"} \xff\xfe \x01\x1b[31m \xc3\x28\r\n"
    b"X-Evil: a\\\\b\"c\x7f\r\nConnection: close\r\n\r\n"
)


def hostile_audit(site: str) -> dict:
    """Sends a request whose header holds JSON breakers, control bytes and invalid UTF-8, and
    reports how the engine wrote it into the audit log, as the log parser will have to read it."""
    sh(NGINX, "cat > /tmp/req; bash -c 'exec 3<>/dev/tcp/127.0.0.1/80; cat /tmp/req >&3; timeout 2 cat <&3 >/dev/null'; true",
       stdin=HOSTILE_REQUEST.replace(b"site1", site.encode()))
    time.sleep(0.5)
    raw = subprocess.run(["docker", "exec", NGINX, "sh", "-c",
                          "cat /var/log/runova-waf/waf-*.json 2>/dev/null | grep -a 'ruleId' | tail -1"],
                         capture_output=True).stdout.rstrip(b"\n")
    result: dict = {"found": bool(raw)}
    try:
        text = raw.decode("utf-8")
        result["validUtf8"] = True
    except UnicodeDecodeError:
        text = raw.decode("utf-8", "replace")
        result["validUtf8"] = False
    try:
        headers = json.loads(text)["transaction"]["request"]["headers"]
        result["json"] = "parses" if result["validUtf8"] else "parses only after replacing invalid UTF-8"

        def header(name: str) -> str:
            # ModSecurity keeps the name as sent with a string value; Coraza lowercases it and
            # keeps a list of values.
            value = headers.get(name, headers.get(name.lower(), ""))
            if isinstance(value, list):
                value = " | ".join(value)
            return str(value).encode("ascii", "backslashreplace").decode()

        result["userAgentAsWritten"] = header("User-Agent")
        result["xEvilAsWritten"] = header("X-Evil")
    except (json.JSONDecodeError, KeyError, TypeError) as error:
        result["json"] = f"broken: {error}"
    return result


def rule_ids(line: str) -> list[str]:
    try:
        entry = json.loads(line)
    except json.JSONDecodeError:
        return []
    found: list[str] = []
    transaction = entry.get("transaction", entry)
    # ModSecurity: transaction.messages[].details.ruleId. Coraza: messages[] at the top level, with
    # the rule id only inside the error_message text as [id "942100"].
    for message in (transaction.get("messages") or []) + (entry.get("messages") or []):
        if not isinstance(message, dict):
            continue
        details = message.get("details") or {}
        rid = details.get("ruleId")
        if rid:
            found.append(str(rid))
        found += re.findall(r'\[id "(\d+)"\]', message.get("error_message") or "")
    return found


def load(site: str, kind: str, concurrency: int, seconds: int) -> dict:
    request = REQUESTS[kind]
    args = ["docker", "run", "--rm", "--network", NETWORK, "-v", f"{HERE / 'bodies'}:/bodies:ro", OHA_IMAGE,
            "--no-tui", "--output-format", "json", "-z", f"{seconds}s", "-c", str(concurrency),
            "-H", f"Host: {site}.test", "-m", request["method"]]
    if request["method"] == "POST":
        args += ["-D", f"/bodies/{request['body']}", "-T", "application/x-www-form-urlencoded"]
    args.append(f"http://{NGINX}{request['path']}")
    report = json.loads(run(args, timeout=seconds + 120))
    percentiles = report["latencyPercentiles"]
    codes = report.get("statusCodeDistribution", {})
    return {
        "rps": round(report["summary"]["requestsPerSec"], 1),
        "p50ms": round(percentiles["p50"] * 1000, 3),
        "p95ms": round(percentiles["p95"] * 1000, 3),
        "p99ms": round(percentiles["p99"] * 1000, 3),
        "statuses": codes,
    }


def make_bodies() -> None:
    """A contact form with a 1 KiB and a 16 KiB comment of plain words."""
    words = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor".split()
    text = " ".join(words[i % len(words)] for i in range(4000)).replace(" ", "+")
    (HERE / "bodies").mkdir(exist_ok=True)
    for name, size in (("body-1k.txt", 1024), ("body-16k.txt", 16 * 1024)):
        body = "name=Jane+Doe&email=jane%40example.com&comment=" + text
        (HERE / "bodies" / name).write_bytes(body[:size].encode("ascii"))


def measure(tag: str, seconds: int, quick: bool) -> dict:
    engine = engine_of(tag)
    result: dict = {"image": tag, "engine": engine, "versions": sh_versions(tag), "scenarios": {}}
    # (name, engine, mode, paranoia, run the load, shared layout)
    scenarios = [("none", None, "", 0, True, False), ("detect-pl1", engine, "detect", 1, True, False),
                 ("detect-pl2", engine, "detect", 2, False, False), ("block-pl1", engine, "block", 1, True, False),
                 ("block-pl2", engine, "block", 2, True, False),
                 ("shared-detect-pl2", engine, "detect", 2, False, True),
                 ("shared-block-pl1", engine, "block", 1, True, True)]
    for name, eng, mode, paranoia, with_load, shared in scenarios:
        print(f"[{tag}] {name}", flush=True)
        scenario = start_nginx(tag, 1, ["site1"], eng, mode, paranoia, shared)
        if eng:
            scenario["behaviour"] = behaviour("site1", mode)
        if mode == "detect":
            scenario["benign"] = benign("site1")
        if name == "shared-detect-pl2":
            scenario["hostileAudit"] = hostile_audit("site1")
        scenario["memoryIdle"] = memory()
        scenario["load"] = {}
        for kind in (REQUESTS if with_load else []):
            for concurrency in ([16] if quick else [1, 16]):
                scenario["load"][f"{kind}-c{concurrency}"] = load("site1", kind, concurrency, seconds)
        scenario["memoryAfterLoad"] = memory()
        result["scenarios"][name] = scenario
    print(f"[{tag}] a site without the WAF next to one with it", flush=True)
    scenario = start_nginx(tag, 1, ["site1", "site2"], engine, "block", 1, shared=True, plain_sites=("site2",))
    scenario["behaviour"] = behaviour("site1", "block")
    scenario["plainSiteSqli"] = curl_status("site2", SQLI)
    scenario["memoryIdle"] = memory()
    scenario["load"] = {f"{kind}-c16": load("site2", kind, 16, seconds) for kind in REQUESTS}
    result["scenarios"]["shared-plain-site-next-to-waf"] = scenario
    print(f"[{tag}] 10 sites, 1 worker", flush=True)
    sites = [f"site{i}" for i in range(1, 11)]
    scenario = start_nginx(tag, 1, sites, engine, "block", 1)
    scenario["memoryIdle"] = memory()
    result["scenarios"]["block-pl1-10-sites"] = scenario
    print(f"[{tag}] 10 sites sharing the rules, 1 worker", flush=True)
    scenario = start_nginx(tag, 1, sites, engine, "block", 1, shared=True)
    scenario["memoryIdle"] = memory()
    scenario["behaviour"] = behaviour("site7", "block")
    result["scenarios"]["shared-block-pl1-10-sites"] = scenario
    print(f"[{tag}] 1 site, 2 workers", flush=True)
    scenario = start_nginx(tag, 2, ["site1"], engine, "block", 1)
    scenario["memoryIdle"] = memory()
    result["scenarios"]["block-pl1-2-workers"] = scenario
    print(f"[{tag}] a rule the engine cannot compile", flush=True)
    result["brokenRules"] = broken_rules(tag, engine)
    distro = sh(NGINX, "cat /spike/distro-module/package.txt /spike/distro-module/nginx-t.txt 2>/dev/null || true")
    if distro:
        result["distroModule"] = distro
    run(["docker", "rm", "-f", NGINX], check=False)
    return result


def sh_versions(tag: str) -> str:
    return run(["docker", "run", "--rm", "--entrypoint", "sh", f"runova-waf-spike:{tag}", "-c",
                "cat /spike/versions.txt /spike/crs-version.txt"]).strip()


def summary(results: list[dict]) -> str:
    lines = ["# WAF spike results", "",
             "nginx limited to 1 CPU and 1 GiB, 1 worker, behind an nginx upstream that answers \"ok\". Latency in ms.",
             ""]
    for r in results:
        lines += [f"## {r['image']}", "", "```", r["versions"], "```", ""]
        lines += ["| Scenario | nginx -t s | PSS idle MiB | PSS after load MiB | Container | Behaviour | Normal requests flagged |",
                  "|---|---|---|---|---|---|---|"]
        for name, s in r["scenarios"].items():
            b = s.get("behaviour")
            verdict = ""
            if b:
                verdict = ("ok" if b["ok"] else "FAILED") + f" (sqli {b['sqli']}, excluded rules {b['sqliOnExcludedRules']}, excluded path {b['sqliOnExcludedPath']}, audit {b['auditEntries']} {','.join(b['auditRuleIds'])})"
            n = s.get("benign")
            flagged = ""
            if n:
                flagged = f"{n['flagged']} of {n['requests']}: " + "; ".join(f"{k} ({','.join(v)})" for k, v in n["rules"].items())
            after = s.get("memoryAfterLoad", {}).get("nginxPssMiB", "")
            lines.append(f"| {name} | {s['nginxTestSeconds']} | {s['memoryIdle']['nginxPssMiB']} | {after} | {s['memoryIdle']['containerMemory']} | {verdict} | {flagged} |")
        if "brokenRules" in r:
            lines += ["", f"A rule the engine cannot compile: `{json.dumps(r['brokenRules'])}`"]
        for name, s in r["scenarios"].items():
            if "hostileAudit" in s:
                lines += ["", f"Hostile request in the audit log ({name}): `{json.dumps(s['hostileAudit'])}`"]
        lines += ["", "| Scenario | Request | c | req/s | p50 | p95 | p99 |", "|---|---|---|---|---|---|---|"]
        for name, s in r["scenarios"].items():
            for key, m in s.get("load", {}).items():
                kind, c = key.rsplit("-c", 1)
                lines.append(f"| {name} | {kind} | {c} | {m['rps']} | {m['p50ms']} | {m['p95ms']} | {m['p99ms']} |")
        lines.append("")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seconds", type=int, default=10)
    parser.add_argument("--quick", action="store_true", help="concurrency 16 only")
    parser.add_argument("tags", nargs="*", default=ALL_TAGS)
    options = parser.parse_args()
    RESULTS.mkdir(exist_ok=True)
    make_bodies()
    run(["docker", "network", "create", NETWORK], check=False)
    start_upstream()
    results = []
    try:
        for tag in options.tags:
            result = measure(tag, options.seconds, options.quick)
            (RESULTS / f"{tag}.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
            results.append(result)
    finally:
        run(["docker", "rm", "-f", NGINX, UPSTREAM], check=False)
        run(["docker", "network", "rm", NETWORK], check=False)
    all_results = [json.loads((RESULTS / f"{t}.json").read_text(encoding="utf-8")) for t in ALL_TAGS
                   if (RESULTS / f"{t}.json").exists()]
    (RESULTS / "summary.md").write_text(summary(all_results), encoding="utf-8", newline="\n")
    print((RESULTS / "summary.md").read_text(encoding="utf-8"))
    failed = [r["image"] for r in results for s in r["scenarios"].values() if s.get("behaviour") and not s["behaviour"]["ok"]]
    if failed:
        print(f"Behaviour checks failed for: {', '.join(sorted(set(failed)))}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
