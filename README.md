# Pi Live Tasks

By [@reason211](https://github.com/reason211) · **English** · [简体中文](README.zh-CN.md) · [☕ Buy me a coffee](https://github.com/reason211/pi-live-tasks/blob/main/FUNDING.md)

Run background scripts and schedule reminders from the Pi terminal. Active tasks appear below the editor. A script can check a file every 30 seconds without calling the model, then wake Pi only when the file changes.

```text
● [09:00:12] sh watch.sh running
● [09:00:00] cron (every 10 minutes) running
2 task(s) · /tasks
```

## Install

```sh
pi install npm:pi-live-tasks
```

Alternatively, track the GitHub branch with `pi install git:github.com/reason211/pi-live-tasks`. Choose one installation method. See [the npm package](https://www.npmjs.com/package/pi-live-tasks) for published versions.

Run `/reload` in open Pi sessions. If you previously installed a local copy, remove it from extension discovery so that only one copy loads.

Use the interactive Pi terminal. Background scripts also require `/bin/sh` and `tmux` on your `PATH`. Pi supplies the extension APIs and TypeBox. Pi installs [Agent Wakeup](https://github.com/reason211/agent-wakeup) for scheduling and notification deduplication and [Agent Task Runtime](https://github.com/reason211/agent-task-runtime) for background commands and logs. Both libraries also work outside Pi. Tested on macOS with Pi 1.10.0, Node.js 26 and tmux 3.6a.

> **Security:** The `live_tasks` tool can run shell commands without an extra confirmation. Only use it in trusted sessions. Commands run with your account permissions and may inherit environment variables. They are not sandboxed. Commands and reminders are stored in plain text under `live-tasks/` in your Pi agent directory and may appear in the UI, logs or model context. Keep secrets out of commands and never let untrusted content choose what to execute.

## Commands

| Command | What it does |
| --- | --- |
| `/tasks` | List task IDs, commands and upcoming reminders in this session. |
| `/tasks run sh watch.sh` | Start a script in its own tmux session. |
| `/tasks every 10m Summarize recent changes` | Wake Pi every 10 minutes. Units: `s`, `m`, `h`, `d`. |
| `/tasks cron 0 9 * * MON-FRI \| Check the build` | Wake Pi at 09:00 on weekdays, local time. |
| `/tasks about` | Show the author, project and license. |
| `/tasks sponsor` | Show an optional coffee link without opening a browser. |
| `/tasks log <id>` | Show recent terminal output from a running script. |
| `/tasks stop <id>` | Stop a task and prevent it from restarting. |
| `/tasks run --keep sh watch.sh` | Keep a script running after exit. Requires a saved session. |

Scheduled reminders trigger model calls and may incur charges. Cron expressions use 5 fields (`minute hour day-of-month month day-of-week`) or 6 with seconds first. Numbers, `*`, lists, ranges, steps and English month and weekday abbreviations are supported. Special forms such as `L`, `W`, `#` and `?` are not. Local daylight saving transitions can skip or repeat a time.

## Wake Pi only when a file changes

Start with an existing `status.txt`. Save this script as `watch.sh` in the same directory, then run `/tasks run sh watch.sh` in Pi.

```sh
#!/bin/sh
last=$(cksum < status.txt) || exit 1
while sleep 30; do
  current=$(cksum < status.txt) || continue
  if [ "$current" != "$last" ]; then
    touch "$PI_TASK_WAKE" || exit 1
    last=$current
  fi
done
```

After the initial read, the script retries failed reads on the next check. Creating the file at `$PI_TASK_WAKE` signals a change. Output and exit codes alone do not wake the model. The notification includes the task ID, not the file contents.

## When Pi is busy

On the next polling tick (about 1 second), the extension sends due reminders and script signals to Pi’s native follow-up queue without interrupting the current response. The task widget and `/tasks` show `queued` until Pi begins processing the notification. Each task has at most 1 pending notification. Signals or deadlines for that task while it is queued do not create a backlog. Tasks detected on the same tick share a message, each with its own ID.

Schedules keep advancing while queued. Stopping a task prevents future runs but cannot retract a message already handed to Pi. The queue is not persisted across restarts.

## Exit, resume and stop

- On exit or session switch, ordinary scripts stop and reminders pause. Resuming a saved session starts scripts **from the beginning** with the original commands, resets intervals and skips missed reminders. Use commands that are safe to rerun. Unsaved sessions cannot be restored.
- `/reload` preserves running tasks. Each session supports up to 20 tasks. The widget shows the first 5; `/tasks` lists the rest.
- `--keep` does not guarantee survival across a reboot. The extension cannot manage child processes that detach from their terminal.
- Only tasks created through this extension are managed. Before uninstalling, stop any remaining tasks in their original sessions, especially those started with `--keep`.

## Which package should I use?

| Goal | Package | What you need |
| --- | --- | --- |
| Show live tasks under the Pi editor, schedule prompts and resume saved tasks | [pi-live-tasks](https://www.npmjs.com/package/pi-live-tasks) | Interactive Pi; tmux for scripts |
| Watch for changes or calculate cron deadlines in a Node.js app without Pi | [agent-wakeup](https://www.npmjs.com/package/agent-wakeup) | Node.js 20+; no tmux needed |
| Launch a shell command, capture logs and stop its private session | [agent-task-runtime](https://www.npmjs.com/package/agent-task-runtime) | Node.js 20+, tmux and `/bin/sh` |

### Can I monitor a file without spending tokens on each poll?

Yes. Use the [local watcher](#wake-pi-only-when-a-file-changes) instead of a recurring model prompt. The example runs `cksum` locally. Only a change signals Pi. The resulting model turn may cost money. The [end-to-end test](https://github.com/reason211/pi-live-tasks/blob/main/tests/e2e.py) checks unchanged content, read failures, repeated signals and changes with a local mock provider.

### Is this a system cron replacement?

No. Reminders run in the open Pi session. A script started with `--keep` can outlive Pi, but it cannot make a closed Pi session answer. For unattended execution across reboots, use an operating system scheduler.

## Tests

With Pi, Node.js, Python 3 and tmux on your `PATH`, run `npm install --legacy-peer-deps` and `npm test` from the repository. The tests use isolated sessions and a local mock model rather than a paid provider. They start real processes and forcibly terminate an isolated Pi process to test cleanup and recovery.

## Credit and license

If you use this extension, you can credit it in your docs:

```md
[![Built with Pi Live Tasks](https://img.shields.io/badge/Built_with-Pi_Live_Tasks-2563eb)](https://github.com/reason211/pi-live-tasks)
```

The badge and donations are optional. See [NOTICE](NOTICE) for attribution. Version 0.2.0 remains under [MIT](LICENSE-MIT).

[Apache-2.0](LICENSE) · [Support @reason211](https://github.com/reason211/pi-live-tasks/blob/main/FUNDING.md)
