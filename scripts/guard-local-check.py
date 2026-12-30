"""Run one heavy local check at a time on Linux/WSL."""

import argparse
import fcntl
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def available_memory_mib():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    raise RuntimeError("MemAvailable is missing from /proc/meminfo")


def stop_group(process):
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sig)
        except ProcessLookupError:
            break
        if sig == signal.SIGTERM:
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
    process.wait()


def report(message):
    print(f"[local-check] {message}", file=sys.stderr, flush=True)


def run_check(args):
    available = available_memory_mib()
    if available <= args.min_available_mib:
        report(f"Skipped: {available} MiB available, need more than {args.min_available_mib} MiB.")
        return 75

    cpus = sorted(os.sched_getaffinity(0))[:args.cpus]
    os.sched_setaffinity(0, cpus)
    report(f"Starting with {available} MiB available and {len(cpus)} CPUs. Timeout: {args.timeout}s.")
    started = time.monotonic()
    next_report = started + 15
    with subprocess.Popen(args.command, start_new_session=True) as process:
        finished = False
        try:
            while True:
                now = time.monotonic()
                elapsed = now - started
                if elapsed >= args.timeout:
                    report(f"Stopping after {args.timeout}s.")
                    return 124
                available = available_memory_mib()
                if available <= args.min_available_mib:
                    report(f"Stopping: {available} MiB available, reserve is {args.min_available_mib} MiB.")
                    return 75
                if now >= next_report:
                    report(f"{elapsed:.0f}s elapsed, {available} MiB available.")
                    next_report = now + 15
                try:
                    code = process.wait(timeout=min(1, args.timeout - elapsed))
                    finished = True
                    return code if code >= 0 else 128 - code
                except subprocess.TimeoutExpired:
                    continue
        finally:
            if not finished:
                stop_group(process)


def interrupt(signum, _frame):
    raise InterruptedError(signum)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--min-available-mib", type=int, default=2048)
    parser.add_argument("--cpus", type=int, default=4)
    parser.add_argument("--timeout", type=int, default=900, help="maximum duration in seconds")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.command[:1] == ["--"]:
        args.command.pop(0)
    if not args.command or min(args.min_available_mib, args.cpus, args.timeout) < 1:
        parser.error("a command and positive resource limits are required")

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, interrupt)
    lock_path = Path(f"/tmp/universe-local-check-{os.getuid()}.lock")
    try:
        with os.fdopen(os.open(lock_path, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600), "w") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                report("Another guarded check is running; wait for it to finish.")
                return 75
            return run_check(args)
    except InterruptedError as error:
        return 128 + error.args[0]
    except (OSError, RuntimeError) as error:
        report(str(error))
        return 1


if __name__ == "__main__":
    sys.exit(main())
