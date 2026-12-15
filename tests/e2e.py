"""Exercise the real Pi TUI in an isolated tmux with a loopback-only model."""

import http.server, json, os, shlex, subprocess, tempfile, threading, time, uuid
from pathlib import Path

requests = []
tool_command = None
release = threading.Event()


class Model(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        requests.append(str(data["messages"][-1]["content"]))
        if "DELAY_RESPONSE" in requests[-1]:
            release.wait(15)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        chunks = [({"role": "assistant", "content": "MOCK_OK"}, None), ({}, "stop")]
        if tool_command and data["messages"][-1]["role"] == "user":
            call = {
                "index": 0,
                "id": "call_" + uuid.uuid4().hex,
                "type": "function",
                "function": {
                    "name": "live_tasks",
                    "arguments": json.dumps({"command": tool_command}),
                },
            }
            chunks = [
                ({"role": "assistant", "tool_calls": [call]}, None),
                ({}, "tool_calls"),
            ]
        for delta, end in chunks:
            body = {
                "id": "chatcmpl-test",
                "object": "chat.completion.chunk",
                "model": "fake",
                "created": int(time.time()),
                "choices": [{"index": 0, "delta": delta, "finish_reason": end}],
            }
            self.wfile.write(("data: " + json.dumps(body) + "\n\n").encode())
        self.wfile.write(b"data: [DONE]\n\n")


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model)
threading.Thread(target=server.serve_forever, daemon=True).start()
sock = "pi-e2e-" + uuid.uuid4().hex[:10]


def tm(*args, check=True):
    return subprocess.run(
        ["tmux", "-L", sock, "-f", "/dev/null", *args],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=check,
        timeout=5,
    ).stdout


def screen():
    return tm("capture-pane", "-p", check=False)


def until(fn, seconds=9):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if fn():
            return
        time.sleep(0.12)
    raise AssertionError((screen()[-1700:], requests[-3:]))


def send(cmd):
    tm("send-keys", "-l", cmd)
    time.sleep(0.16)
    tm("send-keys", "Enter")
    time.sleep(0.38)


def start(resume=""):
    command = f"PI_CODING_AGENT_DIR={root} pi --offline --no-approve --no-context-files --no-mcp --no-skills --provider localtest --model fake --session-dir {root}/sessions {resume}"
    tm("new-session", "-d", "-x", "125", "-y", "32", "-c", str(root), command)
    until(lambda: "fake" in screen())


def quit_pi():
    tm("send-keys", "C-d")
    until(lambda: not tm("list-sessions", check=False))


with tempfile.TemporaryDirectory(prefix="pi-e2e-", dir="/tmp") as temp:
    root = Path(temp).resolve()
    (root / "extensions").mkdir()
    (root / "extensions/live-tasks").symlink_to(Path(__file__).resolve().parents[1])
    (root / "models.json").write_text(
        json.dumps(
            {
                "providers": {
                    "localtest": {
                        "baseUrl": f"http://127.0.0.1:{server.server_port}/v1",
                        "api": "openai-completions",
                        "apiKey": "fake",
                        "models": [
                            {
                                "id": "fake",
                                "name": "fake",
                                "contextWindow": 64000,
                                "maxTokens": 2048,
                            }
                        ],
                    }
                }
            }
        )
    )
    try:
        start()
        send("/tasks about")
        until(lambda: "Pi Live Tasks by @reason211" in screen())
        send("/tasks sponsor")
        until(lambda: "pi-live-tasks/blob/main/FUNDING.md" in screen())
        assert not requests
        send("START_TEST")
        until(lambda: "MOCK_OK" in screen())
        assert len(requests) == 1
        session = next((root / "sessions").rglob("*.jsonl"))
        send(
            '/tasks run echo SCRIPT_READY; echo "${PWD}:arg with space:$$" >> starts; while [ ! -f signal ]; do sleep 0.2; done; touch "$PI_TASK_WAKE"; sleep 90'
        )
        send("/tasks every 10m TEST_LONG")
        until(lambda: "2 task(s)" in screen())
        file = next((root / "live-tasks").glob("*/jobs.json"))

        def jobs():
            return json.loads(file.read_text())

        long, script = jobs()
        assert "cron (every 10 minutes) running" in screen()
        send("/tasks log " + script["id"])
        until(lambda: " SCRIPT_READY\n" in screen())
        send("/tasks every 10m TEST_LONG")
        assert len(jobs()) == 2
        send("/tasks every 0s INVALID")
        until(lambda: "The interval must be between 1 second and 365 days." in screen())
        assert len(jobs()) == 2
        send("/reload")
        until(lambda: "Reloaded" in screen() and "2 task(s)" in screen())
        time.sleep(1.3)
        assert len(requests) == 1 and len(jobs()) == 2
        print(
            "PASS: UI, real script, logs, dedup, invalid interval, reload, zero idle model calls",
            flush=True,
        )

        def starts():
            return (root / "starts").read_text().splitlines()

        def gone(pid):
            try:
                os.kill(pid, 0)
                return False
            except ProcessLookupError:
                return True

        assert len(starts()) == 1
        send("/tasks run --keep sleep 105")
        keep = jobs()[0]
        assert keep["keep"]
        send("/tasks run sleep 100")
        cancel = jobs()[0]
        send("/tasks stop " + cancel["id"])
        send("/tasks run sleep 1")
        until(lambda: len(jobs()) == 3)
        quit_pi()
        until(lambda: gone(script["pid"]) and gone(int(starts()[0].split(":")[-1])))
        assert len(jobs()) == 3 and sum(bool(j.get("paused")) for j in jobs()) == 2
        os.kill(keep["pid"], 0)
        start()
        send("/tasks")
        assert "task(s)" not in screen() and "No tasks in this session." in screen()
        quit_pi()
        original = "--session " + shlex.quote(str(session))
        start(original)
        until(lambda: "3 task(s)" in screen())
        time.sleep(1.2)
        assert len(jobs()) == 3
        kept, timer, restarted = jobs()
        assert (
            kept["pid"] == keep["pid"]
            and timer["next"] > long["next"]
            and restarted["pid"] != script["pid"]
            and restarted["text"] == script["text"]
            and restarted["id"] == script["id"]
        )
        assert len(starts()) == 2 and all(
            s.startswith(str(root) + ":arg with space:") for s in starts()
        )
        send("/tasks stop " + keep["id"])
        until(lambda: gone(keep["pid"]))
        send("/new")
        until(lambda: gone(restarted["pid"]) and all(j.get("paused") for j in jobs()))
        quit_pi()
        start(original)
        until(lambda: "2 task(s)" in screen())
        time.sleep(1.2)
        assert len(starts()) == 3
        long, script = jobs()
        assert len(requests) == 1
        print(
            "PASS: original args + cwd, explicit keep, switch, timer restored, no stopped/completed tasks revived",
            flush=True,
        )
        print("PASS: quit, session isolation, resume; actual status:", flush=True)
        print(
            "\n".join(
                x for x in screen().splitlines() if "running" in x or "task(s)" in x
            ),
            flush=True,
        )
        send("/tasks cron */10 * * * * | FIVE_TEST")
        five = jobs()[0]
        assert five["schedule"] == "*/10 * * * *" and five["next"] % 600000 == 0
        send("/tasks stop " + five["id"])
        send("DELAY_RESPONSE")
        until(lambda: len(requests) == 2)
        (root / "signal").touch()
        until(lambda: '1 queued' in screen())
        for _ in range(2):
            (file.parent / (script['id'] + '.wake')).touch()
            time.sleep(1.2)
            assert len(requests) == 2 and '1 queued' in screen()
        release.set()
        until(lambda: len(requests) == 3)
        assert script["id"] in requests[-1], requests[-1]
        time.sleep(1.3)
        assert len(requests) == 3
        print(
            "PASS: five-field schedule, no interruption during busy turn, single deferred wake",
            flush=True,
        )
        send("/tasks stop " + script["id"])
        send("/tasks stop " + long["id"])
        until(lambda: "task(s)" not in screen())
        assert (
            subprocess.run(
                ["tmux", "-L", script["socket"], "has-session"], capture_output=True
            ).returncode
            != 0
        )
        send("/tasks every 2s EVERY_TEST")
        jid = jobs()[0]["id"]
        until(lambda: len(requests) == 4)
        assert "EVERY_TEST" in requests[-1]
        send("/tasks stop " + jid)
        send("/tasks cron */3 * * * * * | CRON_TEST")
        jid = jobs()[0]["id"]
        until(lambda: len(requests) == 5)
        assert "CRON_TEST" in requests[-1]
        send("/tasks stop " + jid)
        send("/tasks run sleep 1")
        until(lambda: not jobs())
        time.sleep(3.2)
        assert len(requests) == 5 and "task(s)" not in screen()
        print(
            "PASS: signal, interval + 6-field cron, stop, automatic removal, no extra calls",
            flush=True,
        )
        quit_pi()
        start(original)
        send("/tasks")
        assert not jobs() and len(starts()) == 3
        send("/tasks run sleep 98")
        crash = jobs()[0]
        assert crash["owner"] != os.getpid()
        os.kill(crash["owner"], 9)
        until(lambda: gone(crash["pid"]), 8)
        start(original)
        until(lambda: "1 task(s)" in screen())
        assert jobs()[0]["pid"] != crash["pid"]
        send("/tasks stop " + crash["id"])
        assert not jobs()
        quit_pi()
        print("PASS: forced exit watchdog and recovery, final cleanup", flush=True)
        start(original)

        def invoke(command, expected):
            global tool_command
            tool_command = command
            before = len(requests)
            send("TOOL_TEST")
            until(lambda: len(requests) >= before + 2)
            assert expected in requests[before + 1], requests[before + 1]
            time.sleep(0.3)

        invoke("run echo UNATTENDED; sleep 45", "Started")
        sid = jobs()[0]["id"]
        invoke("log " + sid, "UNATTENDED")
        invoke("every 10m CHECK_TIMER", "Started")
        invoke("stop " + jobs()[0]["id"], "Stopped")
        invoke("stop " + sid, "Stopped")
        assert not jobs()
        quit_pi()
        print("PASS: 5 real tool calls without approval input", flush=True)
        start(original)
        source = root / "reply.txt"
        source.write_text("A")
        (root / "watch.sh").write_text("""last=$(cat reply.txt) || exit 1
while sleep 0.25; do
    if ! value=$(cat reply.txt 2>/dev/null); then
        result=retry
    elif [ "$value" = "$last" ]; then
        result=unchanged
    else
        touch "$PI_TASK_WAKE" || exit 2
        last=$value
        result=changed
    fi
    echo "$result" | tee -a rounds
 done
""")
        invoke("run sh watch.sh", "Started")
        tool_command = None
        watcher = jobs()[0]
        base = len(requests)

        def rounds():
            return (root / "rounds").read_text().splitlines()

        def check(stage, expected):
            time.sleep(1.4)
            assert len(requests) == base + expected, (stage, requests[base:])
            assert all(watcher["id"] in r and "Background notification" in r for r in requests[base:])
            assert jobs()[0]["pid"] == watcher["pid"]
            print(
                stage,
                "rounds=",
                len(rounds()),
                "wakes=",
                len(requests) - base,
                flush=True,
            )

        check("initial A", 0)
        source.write_text("B")
        until(lambda: len(requests) == base + 1)
        check("A -> B", 1)
        source.write_text("B")
        check("same B rewritten", 1)
        source.unlink()
        check("read error", 1)
        assert "retry" in rounds()
        source.write_text("B")
        check("B restored", 1)
        source.write_text("C")
        until(lambda: len(requests) == base + 2)
        check("B -> C", 2)
        assert rounds().count("changed") == 2
        send("/tasks stop " + watcher["id"])
        until(lambda: gone(watcher["pid"]))
        count = len(rounds())
        source.write_text("D")
        time.sleep(1.5)
        assert not jobs() and len(rounds()) == count and len(requests) == base + 2
        print(
            "PASS: conditional watcher, retries, deduplication, stopped without extra wake",
            flush=True,
        )
        release.clear()
        base = len(requests)
        send('/tasks every 3s BUSY_TIMER')
        timer = jobs()[0]
        send('DELAY_RESPONSE')
        until(lambda: '1 queued' in screen())
        first_next = jobs()[0]['next']
        until(lambda: jobs()[0]['next'] > first_next)
        assert len(requests) == base + 1 and '1 queued' in screen()
        release.set()
        until(lambda: len(requests) == base + 2 and '1 queued' not in screen())
        assert 'BUSY_TIMER' in requests[-1]
        until(lambda: len(requests) == base + 3)
        assert 'BUSY_TIMER' in requests[-1] and time.time()*1000 >= first_next+3000
        send('/tasks stop '+timer['id'])
        assert not jobs()
        print('PASS: queued during busy turn, two deadlines coalesced, next interval delivered',flush=True)
        quit_pi()
    finally:
        tm("kill-server", check=False)
        for f in root.glob("live-tasks/*/jobs.json"):
            for j in json.loads(f.read_text()):
                if j.get("socket", "").startswith("pitask-"):
                    subprocess.run(
                        ["tmux", "-L", j["socket"], "kill-server"], capture_output=True
                    )
        server.shutdown()
