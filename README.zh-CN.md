# Pi Live Tasks

作者 [@reason211](https://github.com/reason211) · [English](README.md) · **简体中文** · [☕ 请我喝杯咖啡](FUNDING.md)

Pi Live Tasks 在 Pi 输入框下方显示后台脚本和定时提醒。脚本可以在本地反复检查，只在结果变化时唤醒当前会话。插件界面和报错使用英文，提醒内容可以用中文。Pi 会自动安装 [Agent Wakeup](https://github.com/reason211/agent-wakeup) 负责定时和提醒去重，以及 [Agent Task Runtime](https://github.com/reason211/agent-task-runtime) 负责后台脚本和日志。其他工具也可以单独使用这 2 个库。

```text
● [09:00:12] sh watch.sh running
● [09:00:00] cron (every 10 minutes) running
2 task(s) · /tasks
```

## 安装

需要 Pi 交互终端。运行脚本还需要 `/bin/sh` 和可从 PATH 调用的 `tmux`。已测试 macOS、Pi 1.10.0、Node.js 26 和 tmux 3.6a。Pi 提供扩展接口和 TypeBox，不需要另装定时库。

```sh
pi install npm:pi-live-tasks
```

如果希望跟随 GitHub 主分支，可以改用 `pi install git:github.com/reason211/pi-live-tasks`。选择 1 种安装方式即可。已发布版本见 [npm 包页面](https://www.npmjs.com/package/pi-live-tasks)。

在已打开的 Pi 会话里输入 `/reload`。如果已经手动加载过这个扩展，请只保留 1 份。

**权限提醒：** `live_tasks` 工具执行命令时不会再弹窗确认，请只在可信会话中使用。脚本以你的账号权限运行，可能继承环境变量，没有沙箱隔离。 命令和提醒明文保存在本机 Pi 用户目录的 `live-tasks/` 下，状态栏、日志及模型上下文也可能显示内容。不要传入密钥，不要让不可信内容决定执行什么命令。

## 用法

| 输入 | 作用 |
| --- | --- |
| `/tasks` | 查看当前会话的任务编号、命令和下次提醒时间 |
| `/tasks run sh watch.sh` | 在独立的 tmux 会话中启动脚本 |
| `/tasks every 10m 总结最近的改动` | 每 10 分钟唤醒当前会话。间隔单位为 `s`、`m`、`h`、`d` |
| `/tasks cron 0 9 * * MON-FRI \| 检查构建结果` | 本地时间工作日 09:00 提醒 |
| `/tasks about` | 查看作者、项目地址和许可 |
| `/tasks sponsor` | 显示自愿赞助链接，不会自动打开浏览器 |
| `/tasks log <id>` | 查看运行中脚本最近的终端输出 |
| `/tasks stop <id>` | 停止并取消自动恢复 |
| `/tasks run --keep sh watch.sh` | 明确要求退出后仍运行，仅限已保存的会话 |

定时提醒会触发模型调用，可能产生费用。支持常用 5 段定时表达式，或在前面加秒成为 6 段。支持数字、`*`、列表、范围、步长、英文月份和星期缩写；不支持 `L`、`W`、`#`、`?` 等特殊语法。按本机时间计算，夏令时可能跳过或重复时刻。

## 仅在内容变化时唤醒

在工作目录保存 `watch.sh`，用 `/tasks run sh watch.sh` 启动。示例检查本地 `status.txt` 文件；读取失败时等待下轮，内容没变化时不调用模型。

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

只有脚本创建 `$PI_TASK_WAKE` 指向的信号文件时才会唤醒模型，打印日志或退出都不会触发唤醒。通知只带任务编号，不包含文件内容。

## 会话正在忙时怎么办？

插件约每 1 秒检查 1 次。定时提醒到期或脚本发出信号后，插件会在下次检查时把通知交给 Pi 原生跟进队列，不打断当前回复。任务栏和 `/tasks` 会显示 `queued`，直到 Pi 开始处理这条通知。每个任务最多保留 1 条待处理通知，排队期间重复到期或重复发信号不会堆积。同次检查发现的不同任务会合并成 1 条消息，各自保留编号。

排队时定时计划继续计时。停止任务能阻止后续触发，但无法撤回已交给 Pi 的通知。重启后不会恢复排队中的消息。

## 退出、恢复和停止

- 退出或切换会话时，普通脚本停止，定时提醒暂停。回到已保存的原会话时，按原命令从头启动，间隔重新计时，不补发离线期间错过的提醒。脚本应允许安全重跑。空会话未保存时无法恢复。
- `/reload` 保留运行中的任务。每个会话最多 20 项，状态栏默认展示前 5 项。`--keep` 不保证重启电脑后存活，脚本自行脱离终端的子进程不受管理。
- 只管理通过本扩展创建的任务。卸载前请在各原会话中停止仍在运行的任务，尤其是 `--keep` 任务。

## 这 3 个包应该选哪个？

| 需要解决的问题 | 推荐安装 | 运行条件 |
| --- | --- | --- |
| 在 Pi 输入框下显示任务，定时唤醒并在恢复会话后重启任务 | [pi-live-tasks](https://www.npmjs.com/package/pi-live-tasks) | Pi 交互终端，运行脚本另需 tmux |
| 在自己的程序里监听变化或计算下次执行时间，不接入 Pi | [agent-wakeup](https://www.npmjs.com/package/agent-wakeup) | Node.js 20 或更新版本，不需要 tmux |
| 启动后台命令、读取日志、停止独立终端任务 | [agent-task-runtime](https://www.npmjs.com/package/agent-task-runtime) | Node.js 20 或更新版本、tmux 和 `/bin/sh` |

### 能不能监控文件，但不为每轮检查支付模型费用？

可以。使用上面的本地脚本，而不是固定频率的模型提醒。示例用 `cksum` 在本机比较内容，变化时才发送信号。唤醒后产生的模型调用仍可能收费。[端到端测试](https://github.com/reason211/pi-live-tasks/blob/main/tests/e2e.py) 使用本地模拟模型验证内容不变、读取失败、重复通知和内容变化的行为。

### 能替代系统定时任务吗？

不能。定时提醒依赖打开的 Pi 会话。`--keep` 可以让脚本在退出后继续运行，但不能让已经关闭的 Pi 会话回复。需要跨电脑重启执行时，请使用操作系统的任务调度器。

## 测试

确保终端可以直接调用 Pi、Node.js、Python 3 和 tmux，在仓库根目录执行 `npm install --legacy-peer-deps`，再执行 `npm test`。测试使用隔离会话和本机模拟模型，不调用付费模型。端到端测试会启动真实进程，还会强制结束测试专用的 Pi 进程，检查异常退出后的清理与恢复。

新版采用 [Apache 2.0 许可](LICENSE)，署名见 [NOTICE](NOTICE)。0.2.0 版仍按 [MIT](LICENSE-MIT) 授权。欢迎在文档里使用[项目徽章](README.md#credit-and-license)，也欢迎[请我喝杯咖啡](FUNDING.md)，两者都完全自愿。
